// Producers: clients that write records to one topic. A producer is not part of any group, so
// adding, losing or restarting one changes nothing for the topic, its partitions or consumers.
//
// producer = { id: 'producer-1', topic, acks: '0' | '1' | 'all', up, sent, lastBatch,
//              rate, keyMode, key }   rate (records/s), keyMode and key are used by timed runs

import { appendRecords, findTopic } from './cluster.js'
import { partitionForKey } from './murmur2.js'

export const ACKS = ['all', '1', '0']
export const DEFAULT_ACKS = 'all' // the default since Kafka 3.0
export const MAX_PRODUCERS_PER_TOPIC = 4
export const MAX_BATCH = 50 // records per Send
export const MAX_LOG = 20000 // records per partition, to keep the page light
export const KEY_MODES = ['none', 'fixed', 'many']
export const MANY_KEYS = 12
export const DEFAULT_PRODUCER_RATE = 20
export const MAX_PRODUCER_RATE = 200

export function addProducer(cluster, { topic, acks = DEFAULT_ACKS }) {
  if (!findTopic(cluster, topic)) return { ok: false, error: `There is no topic "${topic}".` }
  if (!ACKS.includes(acks)) return { ok: false, error: `acks must be one of ${ACKS.join(', ')}.` }
  if (cluster.producers.filter((p) => p.topic === topic).length >= MAX_PRODUCERS_PER_TOPIC) {
    return { ok: false, error: `This simulator allows ${MAX_PRODUCERS_PER_TOPIC} producers per topic.` }
  }
  const producer = {
    id: `producer-${cluster.nextProducer}`, topic, acks, up: true, sent: 0, lastBatch: -1,
    rate: DEFAULT_PRODUCER_RATE, keyMode: 'many', key: 'user-1',
  }
  return {
    ok: true,
    cluster: { ...cluster, producers: [...cluster.producers, producer], nextProducer: cluster.nextProducer + 1 },
    producer,
  }
}

function updateProducer(cluster, id, change) {
  return cluster.producers.map((p) => (p.id === id ? { ...p, ...change } : p))
}

/** A producer process stops (crash) or starts again. Nothing else in the cluster changes. */
export function setProducerUp(cluster, id, up) {
  const producer = cluster.producers.find((p) => p.id === id)
  if (!producer) return { ok: false, error: `There is no ${id}.` }
  if (producer.up === up) return { ok: false, error: `${id} is already ${up ? 'running' : 'stopped'}.` }
  return { ok: true, cluster: { ...cluster, producers: updateProducer(cluster, id, { up }) }, producer: { ...producer, up } }
}

/** Changes how a producer sends: its rate in timed runs, and the keys it uses. */
export function configureProducer(cluster, id, change) {
  const producer = cluster.producers.find((p) => p.id === id)
  if (!producer) return { ok: false, error: `There is no ${id}.` }
  const next = { ...producer, ...change }
  if (!Number.isInteger(next.rate) || next.rate < 0 || next.rate > MAX_PRODUCER_RATE) {
    return { ok: false, error: `A producer's rate must be from 0 to ${MAX_PRODUCER_RATE} records per second.` }
  }
  if (!KEY_MODES.includes(next.keyMode)) return { ok: false, error: 'Unknown key mode.' }
  return { ok: true, cluster: { ...cluster, producers: updateProducer(cluster, id, next) }, producer: next }
}

/** The keys for one batch: none, one fixed key, or a rotating set (user-1 … user-12). */
export function batchKeys(producer, { count, keyMode, key }) {
  return Array.from({ length: count }, (_, i) => {
    if (keyMode === 'fixed') return key
    if (keyMode === 'many') return `user-${((producer.sent + i) * 5) % MANY_KEYS + 1}`
    return null
  })
}

/**
 * Sends one batch of records with the given keys. Shared by Send and by timed runs.
 * - A keyed record goes to toPositive(murmur2(key)) % partitions, whether or not that partition
 *   is available: the key decides, so it cannot be moved.
 * - Records without a key stick to one partition per batch; each batch moves to the next partition
 *   that has a leader.
 * - A record to a partition with no leader fails. So does an acks=all record when the partition's
 *   ISR is smaller than min.insync.replicas (NOT_ENOUGH_REPLICAS). acks=0 and acks=1 ignore
 *   min.insync.replicas.
 * - A written record goes to the leader and, here instantly, to every in-sync follower.
 */
export function sendBatch(cluster, producer, keys) {
  const topic = findTopic(cluster, producer.topic)
  const n = topic.partitions.length

  // The partition for unkeyed records: the next one after the last batch's that has a leader.
  let stickyPartition = null
  if (keys.includes(null)) {
    for (let step = 1; step <= n; step++) {
      const candidate = (producer.lastBatch + step + n) % n
      if (topic.partitions[candidate].leader !== null) { stickyPartition = candidate; break }
    }
  }

  const added = topic.partitions.map(() => [])
  const outcomes = keys.map((k) => {
    const partition = k === null ? stickyPartition : partitionForKey(k, n)
    if (partition === null) return { key: k, partition: null, status: 'offline' }
    const p = topic.partitions[partition]
    if (p.leader === null) return { key: k, partition, status: 'offline' }
    if (producer.acks === 'all' && p.isr.length < topic.minIsr) return { key: k, partition, status: 'notEnoughReplicas' }
    if (p.log.length + added[partition].length >= MAX_LOG) return { key: k, partition, status: 'full' }
    added[partition].push({ key: k, producer: producer.id })
    return { key: k, partition, status: 'written', offset: p.log.length + added[partition].length - 1 }
  })

  const nextTopic = {
    ...topic,
    partitions: topic.partitions.map((p, i) => (added[i].length ? { ...p, log: appendRecords(p.log, added[i]) } : p)),
  }
  const nextProducer = { ...producer, sent: producer.sent + keys.length, lastBatch: stickyPartition ?? producer.lastBatch }
  return {
    cluster: {
      ...cluster,
      topics: cluster.topics.map((t) => (t === topic ? nextTopic : t)),
      producers: cluster.producers.map((p) => (p.id === producer.id ? nextProducer : p)),
    },
    producer: nextProducer,
    topic: nextTopic,
    outcomes,
  }
}

/** Send: one batch of `count` records, using the producer's key setting unless one is given. */
export function produce(cluster, producerId, { count, keyMode, key } = {}) {
  const producer = cluster.producers.find((p) => p.id === producerId)
  if (!producer) return { ok: false, error: `There is no ${producerId}.` }
  if (!producer.up) return { ok: false, error: `${producerId} is stopped. Restart it to send records.` }
  if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) {
    return { ok: false, error: `Send between 1 and ${MAX_BATCH} records at a time.` }
  }
  const mode = keyMode ?? producer.keyMode
  const k = key ?? producer.key
  if (!KEY_MODES.includes(mode)) return { ok: false, error: 'Unknown key mode.' }
  if (mode === 'fixed' && !k) return { ok: false, error: 'Type a key, or choose "No key".' }
  const result = sendBatch(cluster, producer, batchKeys(producer, { count, keyMode: mode, key: k }))
  return { ok: true, keyMode: mode, ...result }
}
