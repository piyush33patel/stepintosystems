// Timed runs: let simulated time pass with producers sending at their rates and consumers working
// through batches at theirs, so lag can grow and shrink.
//
// Each consumer loops like a real one: poll (which commits the previous batch, then returns up to
// max.poll.records), process the batch at `rate` records per second, poll again. A batch of 500 at
// 10 records/s keeps the consumer away from poll for 50 s. If that time passes
// max.poll.interval.ms, the consumer is removed from the group without committing the batch, and
// joins again when it finally polls. Crashed consumers are removed once session.timeout.ms passes.

import { findTopic } from './cluster.js'
import { SESSION_TIMEOUT_MS, expireSessions, kickConsumer, pollConsumer, rejoinConsumer } from './consumers.js'
import { batchKeys, sendBatch } from './producers.js'

export const RUN_DURATIONS = [10, 60, 600]
export const MAX_RUN_SECONDS = 3600
const UNKEYED_BATCH = 16 // records an unkeyed producer batch holds before moving to the next partition
const SAMPLES = 20

/** A group's lag: for each partition, log end minus committed offset (or where it would start). */
export function groupLag(cluster, group) {
  const topic = findTopic(cluster, group.topic)
  let lag = 0
  for (const p of topic.partitions) {
    const from = group.committed[p.id] ?? group.position[p.id] ?? (group.offsetReset === 'earliest' ? 0 : p.log.length)
    lag += p.log.length - from
  }
  return lag
}

/** Rates going into a topic and the most each of its groups can read, for the Run tab. */
export function trafficSummary(cluster, topicName) {
  const topic = findTopic(cluster, topicName)
  const producers = cluster.producers.filter((p) => p.topic === topicName && p.up)
  const groups = cluster.groups.filter((g) => g.topic === topicName).map((g) => {
    const active = g.consumers.filter((c) => c.status === 'active')
    const working = active.filter((c) => g.assignment[c.id]?.length)
    return {
      id: g.id,
      capacity: working.reduce((sum, c) => sum + c.rate, 0),
      consumers: active.length,
      idle: active.length - working.length,
      crashed: g.consumers.length - active.length,
      lag: groupLag(cluster, g),
      maxPollIntervalMs: g.maxPollIntervalMs,
      slowest: working.reduce((worst, c) => Math.max(worst, c.maxPollRecords / c.rate), 0), // seconds for a full batch
    }
  })
  return { inRate: producers.reduce((sum, p) => sum + p.rate, 0), producers: producers.length, partitions: topic.partitions.length, groups }
}

export function runFor(cluster, seconds) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_RUN_SECONDS) {
    return { ok: false, error: `Run for 1 to ${MAX_RUN_SECONDS} seconds.` }
  }
  const sending = cluster.producers.some((p) => p.up && p.rate > 0)
  const reading = cluster.groups.some((g) => g.consumers.some((c) => c.status === 'active'))
  if (!sending && !reading) return { ok: false, error: 'Nothing would happen: add a running producer or a consumer first.' }

  const dt = seconds <= 60 ? 0.1 : seconds / 600
  const steps = Math.round(seconds / dt)
  const start = cluster.clock
  let c = cluster
  const carry = {}
  const producers = {} // id -> { topic, rate, written, failed: { reason: count } }
  const written = {} // 'topic/partition' -> records written during the run
  const work = {} // `${group}/${consumer}` -> per-consumer run state and totals
  const kicked = {} // groupId -> [consumer] removed for a slow batch, still finishing it
  const events = [] // rebalances that happened during the run
  const series = Object.fromEntries(c.groups.map((g) => [g.id, []]))
  const lagBefore = Object.fromEntries(c.groups.map((g) => [g.id, groupLag(c, g)]))
  const logBefore = Object.fromEntries(c.topics.map((t) => [t.name, t.partitions.reduce((s, p) => s + p.log.length, 0)]))
  const sampleEvery = Math.max(1, Math.round(steps / SAMPLES))
  const sample = (t) => { for (const g of c.groups) series[g.id]?.push({ t, lag: groupLag(c, g) }) }
  sample(0)

  const findGroup = (id) => c.groups.find((g) => g.id === id)
  const record = (t, kind, groupId, r) => events.push({ t, kind, group: groupId, rebalance: r.rebalance })

  for (let i = 1; i <= steps; i++) {
    const now = start + i * dt
    const t = Math.round((now - start) * 10) / 10

    // 1. Producers send what their rate allows in this slice of time.
    for (const id of c.producers.map((p) => p.id)) {
      let producer = c.producers.find((p) => p.id === id)
      if (!producer.up || producer.rate === 0) continue
      const stats = (producers[id] ??= { topic: producer.topic, rate: producer.rate, written: 0, failed: {} })
      carry[id] = (carry[id] ?? 0) + producer.rate * dt
      let n = Math.floor(carry[id] + 1e-9)
      carry[id] -= n
      while (n > 0) {
        const k = producer.keyMode === 'none' ? Math.min(n, UNKEYED_BATCH) : n
        const r = sendBatch(c, producer, batchKeys(producer, { count: k, keyMode: producer.keyMode, key: producer.key }))
        c = r.cluster
        producer = r.producer
        for (const o of r.outcomes) {
          if (o.status === 'written') {
            stats.written++
            written[`${producer.topic}/${o.partition}`] = (written[`${producer.topic}/${o.partition}`] ?? 0) + 1
          }
          else stats.failed[o.status] = (stats.failed[o.status] ?? 0) + 1
        }
        n -= k
      }
    }

    // 2. Crashed consumers whose session has timed out are removed.
    for (const g of c.groups) {
      if (g.consumers.some((m) => m.status === 'crashed' && now - m.crashedAt >= SESSION_TIMEOUT_MS / 1000)) {
        const r = expireSessions(c, g.id)
        c = r.cluster
        record(t, 'session-timeout', g.id, r)
      }
    }

    // 3. Consumers process their batch and poll again, as far as their rate allows.
    for (const groupId of c.groups.map((g) => g.id)) {
      const members = [...findGroup(groupId).consumers.filter((m) => m.status === 'active'), ...(kicked[groupId] ?? [])]
      for (const member of members) {
        const key = `${groupId}/${member.id}`
        const w = (work[key] ??= { group: groupId, consumer: member.id, rate: member.rate, maxPollRecords: member.maxPollRecords, remaining: 0, startedAt: now, kicked: false, processed: 0, polls: 0, batches: 0, fetched: 0, busy: 0, timeouts: 0 })
        let capacity = member.rate * dt
        for (let guard = 0; capacity > 1e-9 && guard < 1000; guard++) {
          if (w.remaining > 1e-9) {
            const used = Math.min(capacity, w.remaining)
            w.remaining -= used
            capacity -= used
            w.processed += used
            w.busy += used / member.rate
            if (w.remaining > 1e-9) {
              // Still on this batch. Too long since the last poll? The client leaves the group.
              if (!w.kicked && now - w.startedAt > findGroup(groupId).maxPollIntervalMs / 1000) {
                const r = kickConsumer(c, groupId, member.id)
                c = r.cluster
                record(t, 'poll-timeout', groupId, r)
                w.kicked = true
                w.timeouts++
                ;(kicked[groupId] ??= []).push(member)
              }
              break
            }
            w.remaining = 0
            if (w.kicked) {
              // The batch is done and the consumer polls again: it has to join the group anew.
              kicked[groupId] = kicked[groupId].filter((m) => m.id !== member.id)
              const r = rejoinConsumer(c, groupId, member)
              c = r.cluster
              record(t, 'rejoin', groupId, r)
              w.kicked = false
            }
            continue
          }
          const r = pollConsumer(c, groupId, member.id)
          if (!r.ok) break
          c = r.cluster
          w.polls++
          if (r.count === 0) break // nothing new: wait for the next slice
          w.remaining = r.count
          w.fetched += r.count
          w.batches++
          w.startedAt = now - capacity / member.rate
        }
      }
    }

    if (i % sampleEvery === 0 || i === steps) sample(t)
  }

  // Consumers still finishing a batch after being removed join again when the run ends.
  for (const [groupId, members] of Object.entries(kicked)) {
    for (const member of members) {
      const r = rejoinConsumer(c, groupId, member)
      c = r.cluster
      record(seconds, 'rejoin', groupId, r)
    }
  }

  c = { ...c, clock: start + seconds }
  const lagAfter = Object.fromEntries(c.groups.map((g) => [g.id, groupLag(c, g)]))
  const logAfter = Object.fromEntries(c.topics.map((t) => [t.name, t.partitions.reduce((s, p) => s + p.log.length, 0)]))
  return {
    ok: true,
    cluster: c,
    seconds,
    start,
    producers,
    consumers: Object.values(work).map((w) => ({ ...w, processed: Math.round(w.processed), busy: Math.min(1, w.busy / seconds) })),
    events,
    series,
    lagBefore,
    lagAfter,
    written,
    recordsIn: Object.fromEntries(Object.keys(logAfter).map((name) => [name, logAfter[name] - (logBefore[name] ?? 0)])),
  }
}
