// Simulation engine: brokers, topics, partitions, replica placement, broker failure and leader
// election. Pure data, no DOM or React.
//
// Unlike the Cosmos DB engine, nothing is changed in place: every operation takes a cluster and
// returns { ok, cluster, ... } with a new cluster, or { ok: false, error }. Unchanged parts are
// shared between the old and new cluster, so keeping every earlier state is cheap.
//
// cluster = {
//   brokers:   [{ id, up }],
//   topics:    [{ name, replicationFactor, minIsr, partitions: [Partition] }],
//   producers: [...]  see producers.js
//   groups:    [...]  see consumers.js
//   nextProducer, nextConsumer: counters for client names
//   clock: simulated seconds since the cluster started; timed runs (traffic.js) move it on
// }
// Partition = { id, replicas: [brokerId], leader: brokerId | null, isr: [brokerId], log: Log }
// replicas[0] is the preferred leader. A partition with no leader is offline.
// Log = { records: [{ key, producer }], length }: see appendRecords.

export const MIN_BROKERS = 1
export const MAX_BROKERS = 9
export const MAX_TOPICS = 8
export const MAX_PARTITIONS = 24
/** Documented: a partition's folder is `<topic>-<partition>`, and folder names cap at 255 characters. */
export const MAX_TOPIC_NAME = 249
const LEGAL_NAME = /^[a-zA-Z0-9._-]+$/

/** Broker ids start at 1, like node.id=1 in the Kafka quickstart. */
export function createCluster({ brokers }) {
  if (!Number.isInteger(brokers) || brokers < MIN_BROKERS || brokers > MAX_BROKERS) {
    return { ok: false, error: `Pick between ${MIN_BROKERS} and ${MAX_BROKERS} brokers.` }
  }
  const cluster = {
    brokers: Array.from({ length: brokers }, (_, i) => ({ id: i + 1, up: true })),
    topics: [],
    producers: [],
    groups: [],
    nextProducer: 1,
    nextConsumer: 1,
    clock: 0,
  }
  return { ok: true, cluster }
}

/** Returns an error message, or null when the name is allowed. `taken` lists names in use. */
export function validateName(name, taken, what = 'topic') {
  if (!name) return `Give the ${what} a name.`
  if (name === '.' || name === '..') return `A ${what} cannot be named "." or "..".`
  if (name.length > MAX_TOPIC_NAME) return `Names can be at most ${MAX_TOPIC_NAME} characters.`
  if (!LEGAL_NAME.test(name)) return 'Names may only use ASCII letters, digits, ".", "_" and "-".'
  if (taken.includes(name)) return `A ${what} named "${name}" already exists.`
  return null
}

export const validateTopicName = (cluster, name) => validateName(name, cluster.topics.map((t) => t.name))

/**
 * Places `replicationFactor` replicas of each partition on distinct brokers, the rack-unaware way
 * classic Kafka does it (AdminUtils.assignReplicasToBrokers):
 *   - the first replica of partition p goes to broker (p + startIndex) mod n, so leaders rotate;
 *   - each later replica is shifted from the first by 1 + (shift + j) mod (n - 1), so it never
 *     lands on the first replica's broker;
 *   - after every n partitions the shift grows by one, so followers spread out too.
 * Kafka picks startIndex and shift at random; they are fixed here so results are repeatable.
 * Returns one array of broker ids per partition; the first id is the preferred leader.
 */
export function assignReplicas(brokerIds, partitions, replicationFactor, { startIndex = 0, shift = 0 } = {}) {
  const n = brokerIds.length
  const assignment = []
  let nextShift = shift
  for (let p = 0; p < partitions; p++) {
    if (p > 0 && p % n === 0) nextShift++
    const first = (p + startIndex) % n
    const replicas = [brokerIds[first]]
    for (let j = 0; j < replicationFactor - 1; j++) {
      const offset = 1 + ((nextShift + j) % (n - 1))
      replicas.push(brokerIds[(first + offset) % n])
    }
    assignment.push(replicas)
  }
  return assignment
}

export function createTopic(cluster, { name, partitions, replicationFactor, minIsr = 1 }) {
  const nameError = validateTopicName(cluster, name)
  if (nameError) return { ok: false, error: nameError }
  if (cluster.topics.length >= MAX_TOPICS) return { ok: false, error: `This simulator holds at most ${MAX_TOPICS} topics.` }
  if (!Number.isInteger(partitions) || partitions < 1 || partitions > MAX_PARTITIONS) {
    return { ok: false, error: `Partitions must be a whole number from 1 to ${MAX_PARTITIONS}.` }
  }
  if (!Number.isInteger(replicationFactor) || replicationFactor < 1) {
    return { ok: false, error: 'Replication factor must be a whole number of at least 1.' }
  }
  // Replicas only go to brokers that are running.
  const live = cluster.brokers.filter((b) => b.up).map((b) => b.id)
  if (replicationFactor > live.length) {
    // Kafka rejects this with InvalidReplicationFactorException: two replicas of one partition
    // on the same broker would not protect against losing that broker.
    return { ok: false, error: `Replication factor: ${replicationFactor} larger than available brokers: ${live.length}.` }
  }
  if (!Number.isInteger(minIsr) || minIsr < 1 || minIsr > replicationFactor) {
    return { ok: false, error: `min.insync.replicas must be from 1 to the replication factor (${replicationFactor}).` }
  }

  const topic = {
    name,
    replicationFactor,
    minIsr,
    partitions: assignReplicas(live, partitions, replicationFactor).map((replicas, id) => ({
      id, replicas, leader: replicas[0], isr: [...replicas], log: EMPTY_LOG,
    })),
  }
  return { ok: true, cluster: { ...cluster, topics: [...cluster.topics, topic] }, topic }
}

// ---------------------------------------------------------------------------
// Partition logs
// ---------------------------------------------------------------------------

// A log only ever grows, so every saved state of a partition can share one records array and keep
// its own length: a state sees records[0 .. length - 1] and nothing after. Appending to the newest
// state pushes onto the shared array, which no older state can see; appending to an older state
// (a branch) copies its part first. So no saved state ever changes, and long runs stay cheap.
export const EMPTY_LOG = Object.freeze({ records: Object.freeze([]), length: 0 })

/** A new log with `added` records on the end. */
export function appendRecords(log, added) {
  if (!added.length) return log
  let records = log.records
  if (records.length !== log.length || Object.isFrozen(records)) records = records.slice(0, log.length)
  for (const r of added) records.push(r)
  return { records, length: records.length }
}

/** Records [from, to) of a partition's log. */
export const readLog = (log, from, to = log.length) => log.records.slice(Math.max(0, from), Math.min(to, log.length))

// ---------------------------------------------------------------------------
// Broker failure, recovery and leader election
// ---------------------------------------------------------------------------

/** Applies fn to every partition; fn returns the partition (unchanged) or a new one. */
function mapPartitions(cluster, fn) {
  const changes = []
  const topics = cluster.topics.map((topic) => {
    let changed = false
    const partitions = topic.partitions.map((p) => {
      const next = fn(topic, p)
      if (next !== p) {
        changed = true
        changes.push(describeChange(topic, p, next))
      }
      return next
    })
    return changed ? { ...topic, partitions } : topic
  })
  return { topics, changes }
}

function describeChange(topic, before, after) {
  return {
    topic: topic.name,
    partition: before.id,
    leaderBefore: before.leader,
    leaderAfter: after.leader,
    isrBefore: before.isr,
    isrAfter: after.isr,
    minIsr: topic.minIsr,
  }
}

const setBroker = (cluster, id, up) => cluster.brokers.map((b) => (b.id === id ? { ...b, up } : b))

/**
 * A broker stops. Its replicas drop out of every ISR. Where it led a partition, the controller
 * picks the first replica (in assignment order) that is still in sync. With no in-sync replica
 * left the partition goes offline: unclean leader election is off by default, so an out-of-sync
 * replica is never made leader. The ISR then keeps its last member, which is the only replica
 * allowed to lead again when it returns.
 */
export function stopBroker(cluster, id) {
  const broker = cluster.brokers.find((b) => b.id === id)
  if (!broker) return { ok: false, error: `There is no broker ${id}.` }
  if (!broker.up) return { ok: false, error: `Broker ${id} is already stopped.` }

  const { topics, changes } = mapPartitions(cluster, (topic, p) => {
    if (!p.isr.includes(id)) return p // not in sync, so neither leading nor counted
    const isr = p.isr.filter((b) => b !== id)
    if (isr.length === 0) return { ...p, leader: null, isr: p.isr } // last in-sync replica gone: offline
    const leader = p.leader === id ? p.replicas.find((b) => isr.includes(b)) : p.leader
    return { ...p, isr, leader }
  })
  return { ok: true, cluster: { ...cluster, brokers: setBroker(cluster, id, false), topics }, broker: id, changes }
}

/**
 * A broker starts again. Where a partition has a leader, its replica copies what it missed and
 * rejoins the ISR. Where a partition is offline and this broker was its last in-sync replica,
 * it becomes the leader again. An offline partition whose last in-sync replica is still down
 * stays offline: this replica may be missing messages, so it cannot lead.
 */
export function startBroker(cluster, id) {
  const broker = cluster.brokers.find((b) => b.id === id)
  if (!broker) return { ok: false, error: `There is no broker ${id}.` }
  if (broker.up) return { ok: false, error: `Broker ${id} is already running.` }

  const { topics, changes } = mapPartitions(cluster, (topic, p) => {
    if (!p.replicas.includes(id)) return p
    if (p.leader === null) return p.isr.includes(id) ? { ...p, leader: id } : p
    if (p.isr.includes(id)) return p
    return { ...p, isr: p.replicas.filter((b) => b === id || p.isr.includes(b)) }
  })
  return { ok: true, cluster: { ...cluster, brokers: setBroker(cluster, id, true), topics }, broker: id, changes }
}

/**
 * Moves leadership back to each partition's preferred leader (its first replica) where that
 * replica is running and in sync. Kafka does this on its own (auto.leader.rebalance.enable);
 * here it runs when you ask.
 */
export function electPreferredLeaders(cluster) {
  const { topics, changes } = mapPartitions(cluster, (topic, p) => {
    const preferred = p.replicas[0]
    if (p.leader === preferred || !p.isr.includes(preferred)) return p
    return { ...p, leader: preferred }
  })
  return { ok: true, cluster: { ...cluster, topics }, changes }
}

// ---------------------------------------------------------------------------
// Read-only views
// ---------------------------------------------------------------------------

export const findTopic = (cluster, name) => cluster.topics.find((t) => t.name === name)
export const partitionName = (topic, id) => `${topic}-${id}`

/** offline (no leader), under-min-isr (acks=all writes refused), under-replicated, or healthy. */
export function partitionState(topic, p) {
  if (p.leader === null) return 'offline'
  if (p.isr.length < topic.minIsr) return 'under-min-isr'
  if (p.isr.length < p.replicas.length) return 'under-replicated'
  return 'healthy'
}

/** Every replica a broker hosts: [{ topic, partition, leader, inSync, offline }], in topic then partition order. */
export function replicasOn(cluster, brokerId) {
  const out = []
  for (const topic of cluster.topics) {
    for (const p of topic.partitions) {
      if (!p.replicas.includes(brokerId)) continue
      out.push({
        topic: topic.name,
        partition: p.id,
        leader: p.leader === brokerId,
        inSync: p.isr.includes(brokerId) && p.leader !== null,
        offline: p.leader === null,
      })
    }
  }
  return out
}

/** Replica and leader counts per broker, to show how evenly the load is spread. */
export function brokerLoad(cluster) {
  return cluster.brokers.map((b) => {
    const replicas = replicasOn(cluster, b.id)
    return { id: b.id, up: b.up, replicas: replicas.length, leaders: replicas.filter((r) => r.leader).length }
  })
}

/** Counts for the overview: partitions by state, and messages stored. */
export function clusterStats(cluster) {
  const stats = { partitions: 0, offline: 0, underReplicated: 0, messages: 0 }
  for (const topic of cluster.topics) {
    for (const p of topic.partitions) {
      stats.partitions++
      stats.messages += p.log.length
      const state = partitionState(topic, p)
      if (state === 'offline') stats.offline++
      else if (state !== 'healthy') stats.underReplicated++
    }
  }
  return stats
}
