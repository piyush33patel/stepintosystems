// Explanations for producers and consumer groups. Same view shape as explain.js.

import { findTopic, partitionName } from './cluster.js'
import { SESSION_TIMEOUT_MS, STRATEGIES } from './consumers.js'
import { murmur2, toPositive } from './murmur2.js'
import { bName, code, list, plural } from './explain.js'

const ACKS_MEANING = {
  all: 'waits until every in-sync replica has the record, so an acknowledged record survives losing the leader',
  1: 'waits only for the leader to write the record, so a record can be lost if the leader fails before followers copy it',
  0: 'does not wait at all: it cannot tell whether a record arrived',
}
const pList = (topic, ids) => (ids.length ? ids.map((id) => partitionName(topic, id)).join(', ') : '-')

// ---------------------------------------------------------------------------
// Producers
// ---------------------------------------------------------------------------

export function explainAddProducer(producer) {
  return {
    title: `${producer.id} connected to ${code(producer.topic)}`,
    steps: [
      `${producer.id} asks any broker for the topic's metadata: how many partitions ${code(producer.topic)} has and which broker leads each one. It sends every record straight to that partition's leader.`,
      `It uses ${code(`acks=${producer.acks}`)}: the producer ${ACKS_MEANING[producer.acks]}.`,
      'A producer belongs to no group, and the topic does not track its producers. Several producers can write to the same topic and even the same partition.',
    ],
  }
}

export function explainProducerState(result) {
  const { producer } = result
  if (producer.up) {
    return {
      title: `${producer.id} restarted`,
      steps: [`${producer.id} fetches fresh metadata, finds the current leaders and can send again. Nothing in the cluster had to change while it was away.`],
    }
  }
  return {
    title: `${producer.id} stopped`,
    steps: [
      `${producer.id} goes away. Brokers do not track producers, so no partition, leader or replica changes, and there is no rebalance.`,
      'Other producers keep writing, and consumers keep reading everything already stored.',
    ],
    notes: [{ level: 'warn', text: 'Records still waiting in a producer\'s memory buffer when it crashes were never sent, so they are lost unless the application sends them again. Acknowledged records are safe on the brokers.' }],
  }
}

function routingSteps(result) {
  const { topic, keyMode, outcomes } = result
  const n = topic.partitions.length
  if (keyMode === 'none') {
    const p = outcomes[0].partition
    return [
      p === null
        ? 'The records have no key, and no partition of the topic has a leader to take them.'
        : `The records have no key, so the partitioner sticks to one partition for the whole batch: ${code(partitionName(topic.name, p))}. The next batch without a key goes to another partition, which spreads load over time.`,
    ]
  }
  if (keyMode === 'fixed') {
    const key = outcomes[0].key
    const hash = murmur2(key)
    return [
      `Every record has the key ${code(key)}. The partitioner computes ${code(`murmur2("${key}")`)} = ${code(hash)}, clears the sign bit (${code(toPositive(hash))}) and takes it modulo ${n}: partition ${outcomes[0].partition}.`,
      'Records with the same key always go to the same partition, so they stay in the order they were sent. That is how Kafka keeps per-key ordering.',
    ]
  }
  const seen = new Map()
  for (const o of outcomes) if (!seen.has(o.key)) seen.set(o.key, o.partition)
  const sample = [...seen].slice(0, 4).map(([k, p]) => `${code(k)} → ${p}`)
  return [
    `The records carry ${plural(seen.size, 'different key')}. Each key is hashed with murmur2 and taken modulo ${n}: ${sample.join(', ')}${seen.size > 4 ? ', …' : ''}.`,
    'Each key always lands on the same partition, so records for one user stay in order. Different keys spread over the partitions, though not perfectly evenly.',
  ]
}

export function explainProduce(result) {
  const { producer, topic, outcomes } = result
  const written = outcomes.filter((o) => o.status === 'written')
  const offline = outcomes.filter((o) => o.status === 'offline')
  const notEnough = outcomes.filter((o) => o.status === 'notEnoughReplicas')
  const full = outcomes.filter((o) => o.status === 'full')

  const steps = routingSteps(result)
  if (written.length) {
    steps.push(`${plural(written.length, 'record')} written to the leaders and copied to their in-sync followers. Each record gets the next offset in its partition; offsets are never reused.`)
  }
  if (written.length) steps.push(`With ${code(`acks=${producer.acks}`)} the producer ${ACKS_MEANING[producer.acks]}.`)

  const notes = []
  if (offline.length) {
    notes.push({ level: 'warn', text: `${plural(offline.length, 'record')} could not be sent: the partition has no leader. The producer retries until ${code('delivery.timeout.ms')} (2 minutes by default) runs out, then reports the send as failed. Its key decides its partition, so it cannot simply go elsewhere.` })
  }
  if (notEnough.length) {
    notes.push({ level: 'warn', text: `${plural(notEnough.length, 'record')} refused with ${code('NOT_ENOUGH_REPLICAS')}: the partition has fewer in-sync replicas than ${code(`min.insync.replicas=${topic.minIsr}`)}, and this producer uses ${code('acks=all')}. Kafka refuses rather than accept a record it cannot copy enough times.` })
  }
  if (full.length) notes.push({ level: 'info', text: `${plural(full.length, 'record')} skipped: the simulator keeps at most 20,000 records per partition.` })

  const byPartition = new Map()
  for (const o of outcomes) {
    const row = byPartition.get(o.partition) ?? { written: [], failed: 0, status: o.status }
    if (o.status === 'written') row.written.push(o.offset)
    else { row.failed++; row.status = o.status }
    byPartition.set(o.partition, row)
  }
  const label = { written: 'written', offline: 'no leader', notEnoughReplicas: 'not enough replicas', full: 'full' }
  const entries = [...byPartition].sort(([a], [b]) => (a ?? -1) - (b ?? -1))
  const table = {
    caption: 'Where the records went',
    columns: ['Partition', 'Leader', 'Offsets', 'Result'],
    rows: entries.map(([pid, row]) => [
      pid === null ? '-' : partitionName(topic.name, pid),
      pid === null ? 'none' : bName(topic.partitions[pid].leader),
      row.written.length ? `${row.written[0]}–${row.written.at(-1)}` : '-',
      row.failed ? `${row.written.length} written, ${row.failed} ${label[row.status]}` : `${row.written.length} written`,
    ]),
    rowClasses: entries.map(([, row]) => (row.failed ? 'row-bad' : 'row-new')),
  }
  const failed = outcomes.length - written.length
  return {
    title: failed
      ? `${producer.id}: ${written.length} of ${outcomes.length} records written`
      : `${producer.id} sent ${plural(outcomes.length, 'record')} to ${code(topic.name)}`,
    steps,
    notes,
    tables: [table],
  }
}

// ---------------------------------------------------------------------------
// Consumer groups
// ---------------------------------------------------------------------------

export function explainAddGroup(group) {
  return {
    title: `Consumer group ${code(group.id)} created on ${code(group.topic)}`,
    steps: [
      `A consumer group is a set of consumers that share the work of reading a topic. Each partition is read by exactly one consumer in the group.`,
      `Another group on the same topic would read every record again, with its own offsets. That is how one topic feeds several applications.`,
      `Strategy ${code(group.strategy)} decides who gets which partition. ${code(`auto.offset.reset=${group.offsetReset}`)}: with no committed offset, a consumer starts at the ${group.offsetReset === 'earliest' ? 'beginning of the log' : 'end of the log, so only new records are read'}.`,
      `${code(`max.poll.interval.ms=${group.maxPollIntervalMs / 1000} s`)}: a consumer that spends longer than this on one batch is removed from the group. Use Run to see it happen.`,
      'The group has no consumers yet. Add one.',
    ],
  }
}

function reasonStep(rebalance) {
  const { reason } = rebalance
  if (reason.kind === 'join') return `${reason.consumer} sent JoinGroup to the group coordinator, a broker that manages this group. A new member means the partitions must be shared out again: a rebalance.`
  if (reason.kind === 'poll-timeout') return `${reason.consumer} spent longer than ${code('max.poll.interval.ms')} on one batch, so its client left the group without committing it.`
  if (reason.kind === 'rejoin') return `${reason.consumer} finished its batch and polled again, so it joined the group as a new member.`
  if (reason.kind === 'leave') return `${reason.consumer} shut down cleanly: it committed its offsets and sent LeaveGroup, so the coordinator started a rebalance straight away.`
  return `No heartbeat from ${list(reason.consumers)} for ${code(`session.timeout.ms`)} (${SESSION_TIMEOUT_MS / 1000} s by default). The coordinator declares ${reason.consumers.length === 1 ? 'it' : 'them'} dead and starts a rebalance.`
}

export function explainRebalance(result, cluster) {
  const { group, rebalance: r } = result
  const topic = findTopic(cluster, group.topic)
  const strategy = STRATEGIES[group.strategy]
  const steps = [reasonStep(r)]
  if (r.dropped.length && r.reason.kind !== 'timeout') {
    steps.push(`${list(r.dropped)} had crashed and cannot rejoin, so ${r.dropped.length === 1 ? 'it is' : 'they are'} dropped from the group in this rebalance too.`)
  }
  steps.push(strategy.eager
    ? `${strategy.label} is an eager strategy: every member gives up all its partitions, commits its offsets, and waits for the new assignment. Nobody in the group reads anything during the rebalance.`
    : 'Cooperative sticky only takes away the partitions that have to move; members keep reading the rest during the rebalance (it takes two short rounds).')
  steps.push(r.moves.length
    ? `${plural(r.moves.length, 'partition')} changed owner: ${list(r.moves.map((m) => `${m.partition} (${m.from ?? 'nobody'} → ${m.to ?? 'nobody'})`))}. Each new owner starts from the group's committed offset.`
    : 'No partition changed owner.')

  const notes = []
  for (const d of r.redelivered) {
    const range = d.count === 1 ? `offset ${d.start}` : `offsets ${d.start}–${d.start + d.count - 1}`
    notes.push({ level: 'warn', text: `${d.from} had read ${range} of ${code(partitionName(group.topic, d.partition))} but crashed before committing them. The new owner starts from the committed offset, ${d.start}, so ${d.count === 1 ? 'that record is' : `those ${d.count} records are`} delivered again. Kafka consumers are at-least-once: processing should cope with duplicates.` })
  }
  for (const s of r.skipped) {
    notes.push({ level: 'warn', text: `${code(partitionName(group.topic, s.partition))} had no committed offset, so the new owner started from ${code(`auto.offset.reset=${group.offsetReset}`)} and skips ${plural(s.count, 'record')} that nobody processed.` })
  }
  if (r.idle.length) notes.push({ level: 'info', text: `${list(r.idle)} got no partition and sit${r.idle.length === 1 ? 's' : ''} idle: a group can use at most as many consumers as the topic has partitions (${topic.partitions.length}). Idle members take over if another one fails.` })
  if (r.unassigned.length) notes.push({ level: 'warn', text: 'The group has no running consumers, so no partition is being read. Records pile up as lag until a consumer joins.' })

  const members = [...new Set([...Object.keys(r.before), ...Object.keys(r.after)])]
  const verb = { join: 'joined', leave: 'left', rejoin: 'rejoined', 'poll-timeout': 'was too slow' }[r.reason.kind]
  const title = r.reason.kind === 'timeout' ? `${list(r.reason.consumers)} timed out` : `${r.reason.consumer} ${verb}`
  return {
    title: `Rebalance in ${code(group.id)}: ${title}`,
    steps,
    notes,
    tables: [{
      caption: `Assignment, generation ${r.generation}`,
      columns: ['Consumer', 'Before', 'After'],
      rows: members.map((c) => [c, pList(group.topic, r.before[c] ?? []), r.after[c] ? pList(group.topic, r.after[c]) : 'left the group']),
      rowClasses: members.map((c) => {
        if (!r.after[c]) return 'row-bad'
        return pList(group.topic, r.before[c] ?? []) === pList(group.topic, r.after[c]) ? undefined : 'row-new'
      }),
    }],
  }
}

export function explainCrashConsumer(result) {
  const { group, consumer, stranded } = result
  return {
    title: `${consumer} crashed`,
    steps: [
      `${consumer} stops without saying goodbye: no offset commit, no LeaveGroup.`,
      `The coordinator only notices when heartbeats stop arriving for ${code('session.timeout.ms')} (${SESSION_TIMEOUT_MS / 1000} s by default). Until then the group still counts ${consumer} as a member.`,
      stranded.length
        ? `Its ${plural(stranded.length, 'partition')} (${pList(group.topic, stranded)}) ${stranded.length === 1 ? 'is' : 'are'} not being read. New records there pile up as lag.`
        : `${consumer} had no partitions, so nothing stops being read.`,
    ],
    notes: [{ level: 'info', text: 'Click "Session timeout" on the group to let the timeout pass and see the rebalance.' }],
  }
}

function fetchRows(topic, polls) {
  const rows = []
  const rowClasses = []
  for (const { consumer, fetches } of polls) {
    for (const f of fetches) {
      rows.push([
        consumer,
        partitionName(topic, f.partition),
        f.offline ? 'offline' : f.count ? `${f.from}–${f.from + f.count - 1}` : 'nothing new',
        f.committedBefore === f.committed ? String(f.committed) : `${f.committedBefore ?? '-'} → ${f.committed}`,
      ])
      rowClasses.push(f.offline ? 'row-bad' : f.count ? 'row-new' : undefined)
    }
  }
  return { caption: 'What each consumer read', columns: ['Consumer', 'Partition', 'Offsets read', 'Committed'], rows, rowClasses }
}

export function explainPoll(group, polls) {
  const fetches = polls.flatMap((p) => p.fetches)
  const read = fetches.reduce((sum, f) => sum + f.count, 0)
  const offline = fetches.filter((f) => f.offline)
  const steps = [
    'With auto-commit on (the default), each poll first commits the offsets of the records the previous poll returned.',
    `Then each consumer fetches new records from its partitions' leaders: at most ${code('max.poll.records')} in total per poll, spread over its partitions. ${plural(read, 'record')} read in total.`,
    'The records just read are not committed until the next poll. If a consumer crashes before then, they will be read again by whoever takes over.',
  ]
  const idle = polls.filter((p) => p.fetches.length === 0).map((p) => p.consumer)
  const notes = []
  if (idle.length) notes.push({ level: 'info', text: `${list(idle)} ${idle.length === 1 ? 'has' : 'have'} no partitions, so ${idle.length === 1 ? 'it reads' : 'they read'} nothing.` })
  if (offline.length) notes.push({ level: 'warn', text: `${pList(group.topic, offline.map((f) => f.partition))} ${offline.length === 1 ? 'has' : 'have'} no leader, so nothing could be fetched there. The consumer keeps its position and carries on when a leader is back.` })
  return {
    title: polls.length === 1 ? `${polls[0].consumer} polled: ${plural(read, 'record')}` : `${code(group.id)} polled: ${plural(read, 'record')}`,
    steps,
    notes,
    tables: fetches.length ? [fetchRows(group.topic, polls)] : [],
  }
}
