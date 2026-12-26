// Consumer groups. The consumers in one group share a topic's partitions: each partition is read
// by exactly one member, and any member beyond the partition count sits idle. Different groups
// read the same topic independently, each with its own offsets.
//
// group = {
//   id, topic, strategy, offsetReset: 'earliest' | 'latest', generation,
//   maxPollIntervalMs: longest a member may spend on one batch before it is removed,
//   consumers:  [Consumer],                                join order
//   assignment: { [consumerId]: [partitionId] },
//   committed:  { [partitionId]: offset | null },         stored by Kafka; null = never committed
//   position:   { [partitionId]: offset },                next record the owner will read
// }
// Consumer = { id, status: 'active' | 'crashed' | 'kicked', rate, maxPollRecords, crashedAt? }
//   rate: records per second the consumer's application can process (used by timed runs)
//   maxPollRecords: the most records one poll returns, across all its partitions (its batch size)
// Offsets count records: offset 3 means "records 0, 1 and 2 are done, read 3 next".

import { findTopic, readLog, validateName } from './cluster.js'

export const STRATEGIES = {
  range: { label: 'Range', eager: true },
  roundrobin: { label: 'Round robin', eager: true },
  'cooperative-sticky': { label: 'Cooperative sticky', eager: false },
}
export const OFFSET_RESETS = ['earliest', 'latest']
export const MAX_GROUPS_PER_TOPIC = 3
export const MAX_CONSUMERS = 8
export const SESSION_TIMEOUT_MS = 45000 // the default since Kafka 3.0
export const DEFAULT_MAX_POLL_RECORDS = 500 // Kafka's default
export const MAX_POLL_RECORDS = 1000
export const DEFAULT_MAX_POLL_INTERVAL_MS = 300000 // Kafka's default: 5 minutes
export const MAX_POLL_INTERVAL_MS = 600000
export const DEFAULT_CONSUMER_RATE = 10
export const MAX_CONSUMER_RATE = 1000

// ---------------------------------------------------------------------------
// Assignment strategies (one topic). Each returns { [consumerId]: [partitionId] }.
// ---------------------------------------------------------------------------

/** Range: consecutive blocks; the first (partitions % consumers) members get one extra. */
function rangeAssign(consumers, partitions) {
  const per = Math.floor(partitions.length / consumers.length)
  const extra = partitions.length % consumers.length
  const out = {}
  let start = 0
  consumers.forEach((c, i) => {
    const size = per + (i < extra ? 1 : 0)
    out[c] = partitions.slice(start, start + size)
    start += size
  })
  return out
}

/** Round robin: partition i goes to member i % consumers. */
function roundRobinAssign(consumers, partitions) {
  const out = Object.fromEntries(consumers.map((c) => [c, []]))
  partitions.forEach((p, i) => out[consumers[i % consumers.length]].push(p))
  return out
}

/**
 * Sticky: as balanced as range, but each member keeps as many of its current partitions as it can,
 * so a rebalance moves only what it must.
 */
function stickyAssign(consumers, partitions, previous) {
  const base = Math.floor(partitions.length / consumers.length)
  const extra = partitions.length % consumers.length
  const kept = Object.fromEntries(consumers.map((c) => [c, (previous[c] ?? []).filter((p) => partitions.includes(p))]))
  // The members that already hold the most get the extra slots, so fewer partitions move.
  const order = [...consumers].sort((a, b) => kept[b].length - kept[a].length)
  const quota = Object.fromEntries(order.map((c, i) => [c, base + (i < extra ? 1 : 0)]))
  const out = {}
  for (const c of consumers) out[c] = kept[c].slice(0, quota[c])
  const owned = new Set(Object.values(out).flat())
  const free = partitions.filter((p) => !owned.has(p))
  for (const p of free) {
    const target = consumers.filter((c) => out[c].length < quota[c]).sort((a, b) => out[a].length - out[b].length)[0]
    out[target].push(p)
  }
  for (const c of consumers) out[c].sort((a, b) => a - b)
  return out
}

export function assign(strategy, consumers, partitions, previous = {}) {
  if (consumers.length === 0) return {}
  if (strategy === 'roundrobin') return roundRobinAssign(consumers, partitions)
  if (strategy === 'cooperative-sticky') return stickyAssign(consumers, partitions, previous)
  return rangeAssign(consumers, partitions)
}

// ---------------------------------------------------------------------------
// Groups and members
// ---------------------------------------------------------------------------

const findGroup = (cluster, id) => cluster.groups.find((g) => g.id === id)
const ownerOf = (assignment) => {
  const owner = {}
  for (const [c, ps] of Object.entries(assignment)) for (const p of ps) owner[p] = c
  return owner
}
const replaceGroup = (cluster, group) => ({ ...cluster, groups: cluster.groups.map((g) => (g.id === group.id ? group : g)) })

export function addGroup(cluster, { id, topic, strategy = 'range', offsetReset = 'latest', maxPollIntervalMs = DEFAULT_MAX_POLL_INTERVAL_MS }) {
  const t = findTopic(cluster, topic)
  if (!t) return { ok: false, error: `There is no topic "${topic}".` }
  const nameError = validateName(id, cluster.groups.map((g) => g.id), 'group')
  if (nameError) return { ok: false, error: nameError }
  if (!STRATEGIES[strategy]) return { ok: false, error: 'Unknown assignment strategy.' }
  if (!OFFSET_RESETS.includes(offsetReset)) return { ok: false, error: 'auto.offset.reset must be earliest or latest.' }
  const intervalError = validateInterval(maxPollIntervalMs)
  if (intervalError) return { ok: false, error: intervalError }
  if (cluster.groups.filter((g) => g.topic === topic).length >= MAX_GROUPS_PER_TOPIC) {
    return { ok: false, error: `This simulator allows ${MAX_GROUPS_PER_TOPIC} groups per topic.` }
  }
  const empty = Object.fromEntries(t.partitions.map((p) => [p.id, null]))
  const group = {
    id, topic, strategy, offsetReset, maxPollIntervalMs, generation: 0,
    consumers: [], assignment: {}, committed: empty, position: { ...empty },
  }
  return { ok: true, cluster: { ...cluster, groups: [...cluster.groups, group] }, group }
}

/**
 * Hands out the partitions again among the active members. Before giving up a partition, a live
 * member commits how far it got, so its new owner carries on from there. A crashed member could
 * not commit, so its partitions restart from the last committed offset: records it read after
 * that commit are delivered again. A partition with no committed offset starts at the beginning
 * (earliest) or the end (latest) of its log.
 */
function rebalance(cluster, group, reason) {
  const topic = findTopic(cluster, group.topic)
  const partitions = topic.partitions.map((p) => p.id)
  // A crashed member cannot rejoin, so any rebalance drops it, even one started by something else.
  const dropped = group.consumers.filter((c) => c.status !== 'active').map((c) => c.id)
  const live = group.consumers.filter((c) => c.status === 'active').map((c) => c.id)
  const eager = STRATEGIES[group.strategy].eager
  const before = ownerOf(group.assignment)
  const assignment = assign(group.strategy, live, partitions, group.assignment)
  const after = ownerOf(assignment)
  const committed = { ...group.committed }
  const position = { ...group.position }
  const moves = []
  const redelivered = []
  const skipped = []

  for (const p of partitions) {
    const from = before[p] ?? null
    const to = after[p] ?? null
    const fromLive = from !== null && live.includes(from)
    const revoked = eager ? from !== null : from !== to
    if (revoked && fromLive && position[p] !== null) committed[p] = position[p]
    if (from === to && position[p] !== null) continue
    if (from !== to) moves.push({ partition: p, from, to, fromCrashed: from !== null && !fromLive })
    if (to === null) continue
    // The new owner starts from the committed offset, or from auto.offset.reset if there is none.
    const logEnd = topic.partitions[p].log.length
    const start = committed[p] ?? (group.offsetReset === 'earliest' ? 0 : logEnd)
    const lastRead = position[p]
    if (from !== null && !fromLive && lastRead !== null) {
      if (lastRead > start) redelivered.push({ partition: p, from, count: lastRead - start, start })
      if (lastRead < start) skipped.push({ partition: p, count: start - lastRead })
    }
    position[p] = start
  }

  const next = {
    ...group,
    consumers: group.consumers.filter((c) => c.status === 'active'),
    assignment, committed, position, generation: group.generation + 1,
  }
  return {
    group: next,
    rebalance: {
      reason,
      dropped,
      generation: next.generation,
      eager,
      before: group.assignment,
      after: assignment,
      moves,
      redelivered,
      skipped,
      idle: live.filter((c) => assignment[c].length === 0),
      unassigned: partitions.filter((p) => after[p] === undefined),
    },
  }
}

export function addConsumer(cluster, groupId) {
  const group = findGroup(cluster, groupId)
  if (!group) return { ok: false, error: `There is no group "${groupId}".` }
  if (group.consumers.length >= MAX_CONSUMERS) return { ok: false, error: `This simulator allows ${MAX_CONSUMERS} consumers per group.` }
  const consumer = {
    id: `consumer-${cluster.nextConsumer}`, status: 'active',
    rate: DEFAULT_CONSUMER_RATE, maxPollRecords: DEFAULT_MAX_POLL_RECORDS,
  }
  const r = joinGroup(cluster, group, consumer, 'join')
  return { ...r, cluster: { ...r.cluster, nextConsumer: cluster.nextConsumer + 1 } }
}

/** A consumer (new, or one that was removed) sends JoinGroup and the group rebalances. */
function joinGroup(cluster, group, consumer, kind) {
  const joined = { ...group, consumers: [...group.consumers, { ...consumer, status: 'active', crashedAt: undefined }] }
  const { group: next, rebalance: r } = rebalance(cluster, joined, { kind, consumer: consumer.id })
  return { ok: true, cluster: replaceGroup(cluster, next), group: next, consumer, rebalance: r }
}

/**
 * A member took longer than max.poll.interval.ms between two polls. Its client leaves the group
 * without committing the batch it is still working on, and the group rebalances.
 */
export function kickConsumer(cluster, groupId, consumerId) {
  const group = findGroup(cluster, groupId)
  const consumer = group?.consumers.find((c) => c.id === consumerId)
  if (!consumer || consumer.status !== 'active') return { ok: false, error: `${consumerId} is not an active member of "${groupId}".` }
  const marked = { ...group, consumers: group.consumers.map((c) => (c.id === consumerId ? { ...c, status: 'kicked' } : c)) }
  const { group: next, rebalance: r } = rebalance(cluster, marked, { kind: 'poll-timeout', consumer: consumerId })
  return { ok: true, cluster: replaceGroup(cluster, next), group: next, consumer, rebalance: r }
}

/** A removed member finished its batch and polls again: it joins as a new member. */
export function rejoinConsumer(cluster, groupId, consumer) {
  const group = findGroup(cluster, groupId)
  if (!group) return { ok: false, error: `There is no group "${groupId}".` }
  return joinGroup(cluster, group, consumer, 'rejoin')
}

function validateInterval(ms) {
  if (!Number.isInteger(ms) || ms < 1000 || ms > MAX_POLL_INTERVAL_MS) {
    return `max.poll.interval.ms must be from 1 to ${MAX_POLL_INTERVAL_MS / 1000} seconds here.`
  }
  return null
}

/** Changes how fast a consumer processes records (records/s) and how many one poll returns. */
export function configureConsumer(cluster, groupId, consumerId, change) {
  const group = findGroup(cluster, groupId)
  const consumer = group?.consumers.find((c) => c.id === consumerId)
  if (!consumer) return { ok: false, error: `There is no ${consumerId} in "${groupId}".` }
  const next = { ...consumer, ...change }
  if (!Number.isInteger(next.rate) || next.rate < 1 || next.rate > MAX_CONSUMER_RATE) {
    return { ok: false, error: `A consumer's rate must be from 1 to ${MAX_CONSUMER_RATE} records per second.` }
  }
  if (!Number.isInteger(next.maxPollRecords) || next.maxPollRecords < 1 || next.maxPollRecords > MAX_POLL_RECORDS) {
    return { ok: false, error: `max.poll.records must be from 1 to ${MAX_POLL_RECORDS} here.` }
  }
  const nextGroup = { ...group, consumers: group.consumers.map((c) => (c.id === consumerId ? next : c)) }
  return { ok: true, cluster: replaceGroup(cluster, nextGroup), group: nextGroup, consumer: next }
}

/** Changes a group's max.poll.interval.ms. */
export function configureGroup(cluster, groupId, { maxPollIntervalMs }) {
  const group = findGroup(cluster, groupId)
  if (!group) return { ok: false, error: `There is no group "${groupId}".` }
  const error = validateInterval(maxPollIntervalMs)
  if (error) return { ok: false, error }
  const next = { ...group, maxPollIntervalMs }
  return { ok: true, cluster: replaceGroup(cluster, next), group: next }
}

/** A consumer shuts down cleanly: it commits its offsets, tells the group it is leaving, and the group rebalances at once. */
export function leaveConsumer(cluster, groupId, consumerId) {
  const group = findGroup(cluster, groupId)
  const consumer = group?.consumers.find((c) => c.id === consumerId)
  if (!consumer) return { ok: false, error: `There is no ${consumerId} in "${groupId}".` }
  if (consumer.status !== 'active') return { ok: false, error: `${consumerId} has crashed; it cannot leave cleanly.` }
  const committed = { ...group.committed }
  for (const p of group.assignment[consumerId] ?? []) if (group.position[p] !== null) committed[p] = group.position[p]
  const left = { ...group, committed, consumers: group.consumers.filter((c) => c.id !== consumerId) }
  const { group: next, rebalance: r } = rebalance(cluster, left, { kind: 'leave', consumer: consumerId })
  return { ok: true, cluster: replaceGroup(cluster, next), group: next, rebalance: r }
}

/**
 * A consumer crashes. It sends no LeaveGroup, so the group does not know yet: its partitions stay
 * assigned to it and nobody reads them until its session times out.
 */
export function crashConsumer(cluster, groupId, consumerId) {
  const group = findGroup(cluster, groupId)
  const consumer = group?.consumers.find((c) => c.id === consumerId)
  if (!consumer) return { ok: false, error: `There is no ${consumerId} in "${groupId}".` }
  if (consumer.status !== 'active') return { ok: false, error: `${consumerId} has already crashed.` }
  const next = { ...group, consumers: group.consumers.map((c) => (c.id === consumerId ? { ...c, status: 'crashed', crashedAt: cluster.clock } : c)) }
  return { ok: true, cluster: replaceGroup(cluster, next), group: next, consumer: consumerId, stranded: group.assignment[consumerId] ?? [] }
}

/** session.timeout.ms passes with no heartbeat from the crashed members: they are removed and the group rebalances. */
export function expireSessions(cluster, groupId) {
  const group = findGroup(cluster, groupId)
  if (!group) return { ok: false, error: `There is no group "${groupId}".` }
  const crashed = group.consumers.filter((c) => c.status === 'crashed').map((c) => c.id)
  if (!crashed.length) return { ok: false, error: 'No consumer in this group has crashed.' }
  const { group: next, rebalance: r } = rebalance(cluster, group, { kind: 'timeout', consumers: crashed })
  return { ok: true, cluster: replaceGroup(cluster, next), group: next, rebalance: r }
}

/**
 * Splits up to `max` records over partitions with records waiting, as evenly as possible.
 * waiting: { [partitionId]: count }. Returns { [partitionId]: count }.
 */
export function splitBatch(waiting, max) {
  const take = Object.fromEntries(Object.keys(waiting).map((p) => [p, 0]))
  let left = max
  let open = Object.keys(waiting).filter((p) => waiting[p] > 0)
  while (left > 0 && open.length) {
    const share = Math.max(1, Math.floor(left / open.length))
    for (const p of open) {
      const n = Math.min(share, waiting[p] - take[p], left)
      take[p] += n
      left -= n
      if (left === 0) break
    }
    open = open.filter((p) => take[p] < waiting[p])
  }
  return take
}

/**
 * One poll by one consumer. With auto-commit on (the default), poll first commits the offsets of
 * the records the previous poll returned, then fetches new records from its partitions' leaders:
 * at most max.poll.records in total, spread over its partitions. So the records a poll returns stay
 * uncommitted until the next poll: if the consumer crashes before then, they will be read again.
 */
export function pollConsumer(cluster, groupId, consumerId) {
  const group = findGroup(cluster, groupId)
  const consumer = group?.consumers.find((c) => c.id === consumerId)
  if (!consumer) return { ok: false, error: `There is no ${consumerId} in "${groupId}".` }
  if (consumer.status !== 'active') return { ok: false, error: `${consumerId} has crashed and cannot poll.` }
  const topic = findTopic(cluster, group.topic)
  const committed = { ...group.committed }
  const position = { ...group.position }
  const assigned = group.assignment[consumerId] ?? []
  const online = assigned.filter((pid) => topic.partitions[pid].leader !== null)
  const take = splitBatch(Object.fromEntries(online.map((pid) => [pid, topic.partitions[pid].log.length - position[pid]])), consumer.maxPollRecords)
  const fetches = []
  for (const pid of assigned) {
    const p = topic.partitions[pid]
    const committedBefore = committed[pid]
    committed[pid] = position[pid]
    if (p.leader === null) {
      fetches.push({ partition: pid, offline: true, from: position[pid], count: 0, committedBefore, committed: committed[pid] })
      continue
    }
    const count = take[pid]
    fetches.push({
      partition: pid, from: position[pid], count, leader: p.leader,
      keys: readLog(p.log, position[pid], position[pid] + count).map((r) => r.key),
      committedBefore, committed: committed[pid], logEnd: p.log.length,
    })
    position[pid] += count
  }
  const next = { ...group, committed, position }
  const count = fetches.reduce((sum, f) => sum + f.count, 0)
  return { ok: true, cluster: replaceGroup(cluster, next), group: next, consumer: consumerId, fetches, count }
}

/** Every active member polls once, in join order. */
export function pollGroup(cluster, groupId) {
  const group = findGroup(cluster, groupId)
  if (!group) return { ok: false, error: `There is no group "${groupId}".` }
  const active = group.consumers.filter((c) => c.status === 'active')
  if (!active.length) return { ok: false, error: 'This group has no running consumer to poll.' }
  let current = cluster
  const polls = []
  for (const c of active) {
    const r = pollConsumer(current, groupId, c.id)
    current = r.cluster
    polls.push({ consumer: c.id, fetches: r.fetches })
  }
  return { ok: true, cluster: current, group: findGroup(current, groupId), polls }
}

/** Per partition: owner, committed, position, log end and lag (log end minus committed). */
export function groupOffsets(cluster, group) {
  const topic = findTopic(cluster, group.topic)
  const owner = ownerOf(group.assignment)
  return topic.partitions.map((p) => {
    const committed = group.committed[p.id]
    return {
      partition: p.id,
      owner: owner[p.id] ?? null,
      committed,
      position: group.position[p.id],
      logEnd: p.log.length,
      lag: committed === null ? null : p.log.length - committed,
    }
  })
}
