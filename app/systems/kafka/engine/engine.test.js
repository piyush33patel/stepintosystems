import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { concepts } from '../concepts.js'
import { setups } from '../setups.js'
import * as K from './index.js'

const cluster = (brokers) => {
  const result = K.createCluster({ brokers })
  assert.ok(result.ok, result.error)
  return result.cluster
}
const topic = (c, name, partitions, replicationFactor) => {
  const result = K.createTopic(c, { name, partitions, replicationFactor })
  assert.ok(result.ok, result.error)
  return result
}

describe('creating a cluster', () => {
  test('numbers brokers from 1 and starts with no topics', () => {
    const c = cluster(3)
    assert.deepEqual(c.brokers.map((b) => b.id), [1, 2, 3])
    assert.deepEqual(c.topics, [])
  })

  test('rejects a broker count out of range', () => {
    assert.equal(K.createCluster({ brokers: 0 }).ok, false)
    assert.equal(K.createCluster({ brokers: K.MAX_BROKERS + 1 }).ok, false)
    assert.equal(K.createCluster({ brokers: 2.5 }).ok, false)
  })
})

describe('creating a topic', () => {
  test('gives every partition RF replicas on distinct brokers', () => {
    const { topic: t } = topic(cluster(5), 'orders', 12, 3)
    assert.equal(t.partitions.length, 12)
    for (const p of t.partitions) {
      assert.equal(p.replicas.length, 3)
      assert.equal(new Set(p.replicas).size, 3, `partition ${p.id} has two replicas on one broker`)
    }
  })

  test('the first replica is the leader, and leaders rotate across brokers', () => {
    const { topic: t } = topic(cluster(3), 'orders', 6, 2)
    for (const p of t.partitions) assert.equal(p.leader, p.replicas[0])
    assert.deepEqual(t.partitions.map((p) => p.leader), [1, 2, 3, 1, 2, 3])
  })

  test('spreads replicas and leaders evenly when partitions divide by brokers', () => {
    const { cluster: c } = topic(cluster(3), 'orders', 6, 3)
    for (const b of K.brokerLoad(c)) {
      assert.equal(b.replicas, 6)
      assert.equal(b.leaders, 2)
    }
  })

  test('rejects a replication factor larger than the broker count', () => {
    const result = K.createTopic(cluster(3), { name: 'orders', partitions: 3, replicationFactor: 4 })
    assert.equal(result.ok, false)
    assert.match(result.error, /larger than available brokers: 3/)
  })

  test('RF 1 on one broker works', () => {
    const { topic: t } = topic(cluster(1), 'logs', 4, 1)
    assert.ok(t.partitions.every((p) => p.replicas.length === 1 && p.leader === 1))
  })

  test('leaves the original cluster unchanged', () => {
    const before = cluster(3)
    const { cluster: after } = topic(before, 'orders', 3, 2)
    assert.equal(before.topics.length, 0)
    assert.equal(after.topics.length, 1)
  })

  test('validates topic names', () => {
    const c = topic(cluster(3), 'orders', 1, 1).cluster
    const err = (name) => K.validateTopicName(c, name)
    assert.equal(err('payments.v1_retry-2'), null)
    assert.match(err('orders'), /already exists/)
    assert.match(err(''), /name/)
    assert.match(err('..'), /cannot be named/)
    assert.match(err('has space'), /only use/)
    assert.match(err('x'.repeat(K.MAX_TOPIC_NAME + 1)), /at most 249/)
  })
})

describe('replica assignment', () => {
  test('matches the classic round-robin with start 0 and shift 0', () => {
    // n = 3: first replica rotates 1,2,3; the follower is shifted by 1, then by 2 after n partitions.
    assert.deepEqual(K.assignReplicas([1, 2, 3], 6, 2), [[1, 2], [2, 3], [3, 1], [1, 3], [2, 1], [3, 2]])
  })
})

describe('views', () => {
  test('replicasOn lists what one broker hosts and marks leaders', () => {
    const { cluster: c } = topic(cluster(3), 'orders', 3, 2)
    assert.deepEqual(K.replicasOn(c, 1), [
      { topic: 'orders', partition: 0, leader: true, inSync: true, offline: false },
      { topic: 'orders', partition: 2, leader: false, inSync: true, offline: false },
    ])
  })

  test('explanations describe the created topic', () => {
    const { topic: t } = topic(cluster(3), 'orders', 3, 2)
    const view = K.explainCreateTopic(t)
    assert.equal(view.tables[0].rows.length, 3)
    assert.deepEqual(view.tables[0].rows[0], ['orders-0', 'broker 1', '1, 2'])
  })
})

// A 3-broker cluster with `orders` (3 partitions, RF 3, min ISR 2), one producer and one group.
function setup({ strategy = 'range', offsetReset = 'earliest', acks = 'all', partitions = 3, minIsr = 2 } = {}) {
  let c = cluster(3)
  c = K.createTopic(c, { name: 'orders', partitions, replicationFactor: 3, minIsr }).cluster
  c = K.addProducer(c, { topic: 'orders', acks }).cluster
  c = K.addGroup(c, { id: 'app', topic: 'orders', strategy, offsetReset }).cluster
  return c
}
const ok = (result) => {
  assert.ok(result.ok, result.error)
  return result
}
const part = (c, id) => c.topics[0].partitions[id]
const group = (c) => c.groups[0]

describe('murmur2', () => {
  test("matches Kafka's own test vectors", () => {
    const cases = {
      21: -973932308, foobar: -790332482, 'a-little-bit-long-string': -985981536,
      'a-little-bit-longer-string': -1486304829, 'lkjh234lh9fiuh90y23oiuhsafujhadof229phr9h19h89h8': -58897971, abc: 479470107,
    }
    for (const [key, hash] of Object.entries(cases)) assert.equal(K.murmur2(key), hash, key)
  })

  test('a key always maps to the same partition', () => {
    assert.equal(K.partitionForKey('user-7', 6), K.partitionForKey('user-7', 6))
    assert.equal(K.partitionForKey('foobar', 6), K.toPositive(-790332482) % 6)
  })
})

describe('broker failure', () => {
  test('a stopped leader is replaced by the next in-sync replica', () => {
    const r = ok(K.stopBroker(setup(), 1))
    assert.equal(part(r.cluster, 0).leader, 2) // replicas [1, 2, 3]
    assert.deepEqual(part(r.cluster, 0).isr, [2, 3])
    assert.equal(part(r.cluster, 1).leader, 2) // broker 1 was only a follower here
  })

  test('losing every in-sync replica takes the partition offline, keeping the last one in the ISR', () => {
    let c = setup()
    for (const b of [1, 2, 3]) c = ok(K.stopBroker(c, b)).cluster
    assert.equal(part(c, 0).leader, null)
    assert.deepEqual(part(c, 0).isr, [3])
    assert.equal(K.partitionState(c.topics[0], part(c, 0)), 'offline')
  })

  test('an out-of-sync replica cannot bring an offline partition back; the last in-sync one can', () => {
    let c = setup()
    for (const b of [1, 2, 3]) c = ok(K.stopBroker(c, b)).cluster
    c = ok(K.startBroker(c, 1)).cluster
    assert.equal(part(c, 0).leader, null, 'broker 1 left the ISR before the others, so it may miss records')
    c = ok(K.startBroker(c, 3)).cluster
    assert.equal(part(c, 0).leader, 3)
  })

  test('a returning broker rejoins the ISR but does not take leadership back until a preferred election', () => {
    let c = ok(K.stopBroker(setup(), 1)).cluster
    c = ok(K.startBroker(c, 1)).cluster
    assert.deepEqual(part(c, 0).isr, [1, 2, 3])
    assert.equal(part(c, 0).leader, 2)
    const e = ok(K.electPreferredLeaders(c))
    assert.equal(part(e.cluster, 0).leader, 1)
    assert.equal(e.changes.length, 1)
  })

  test('topics created while a broker is down only use running brokers', () => {
    const c = ok(K.stopBroker(cluster(3), 3)).cluster
    assert.equal(K.createTopic(c, { name: 't', partitions: 2, replicationFactor: 3 }).ok, false)
    const t = ok(K.createTopic(c, { name: 't', partitions: 4, replicationFactor: 2 })).topic
    assert.ok(t.partitions.every((p) => !p.replicas.includes(3)))
  })
})

describe('producing', () => {
  test('records with one key all go to one partition, in order', () => {
    const r = ok(K.produce(setup(), 'producer-1', { count: 5, keyMode: 'fixed', key: 'user-1' }))
    const p = K.partitionForKey('user-1', 3)
    assert.ok(r.outcomes.every((o) => o.partition === p && o.status === 'written'))
    assert.deepEqual(r.outcomes.map((o) => o.offset), [0, 1, 2, 3, 4])
  })

  test('unkeyed batches stick to one partition and rotate, skipping offline partitions', () => {
    // RF 1: partition i lives only on broker i + 1.
    let c = K.createTopic(cluster(3), { name: 'logs', partitions: 3, replicationFactor: 1 }).cluster
    c = K.addProducer(c, { topic: 'logs' }).cluster
    const first = ok(K.produce(c, 'producer-1', { count: 3, keyMode: 'none' }))
    assert.ok(first.outcomes.every((o) => o.partition === 0 && o.status === 'written'))
    c = ok(K.stopBroker(first.cluster, 2)).cluster // partition 1 goes offline
    const second = ok(K.produce(c, 'producer-1', { count: 2, keyMode: 'none' }))
    assert.ok(second.outcomes.every((o) => o.partition === 2 && o.status === 'written'))
  })

  test('acks=all is refused below min.insync.replicas; acks=1 still writes', () => {
    let c = setup()
    c = ok(K.stopBroker(c, 2)).cluster
    c = ok(K.stopBroker(c, 3)).cluster // every ISR is now [1]
    const all = ok(K.produce(c, 'producer-1', { count: 2, keyMode: 'fixed', key: 'k' }))
    assert.ok(all.outcomes.every((o) => o.status === 'notEnoughReplicas'))
    c = ok(K.addProducer(c, { topic: 'orders', acks: '1' })).cluster
    const one = ok(K.produce(c, 'producer-2', { count: 2, keyMode: 'fixed', key: 'k' }))
    assert.ok(one.outcomes.every((o) => o.status === 'written'))
  })

  test('a keyed record for an offline partition fails', () => {
    let c = setup({ minIsr: 1 })
    for (const b of [1, 2, 3]) c = ok(K.stopBroker(c, b)).cluster
    const r = ok(K.produce(c, 'producer-1', { count: 1, keyMode: 'fixed', key: 'k' }))
    assert.equal(r.outcomes[0].status, 'offline')
  })

  test('a stopped producer cannot send, and stopping it changes nothing else', () => {
    const c = setup()
    const r = ok(K.setProducerUp(c, 'producer-1', false))
    assert.equal(r.cluster.topics, c.topics)
    assert.equal(r.cluster.groups, c.groups)
    assert.equal(K.produce(r.cluster, 'producer-1', { count: 1 }).ok, false)
  })
})

describe('assignment strategies', () => {
  const ps = [0, 1, 2, 3, 4, 5, 6]
  test('range gives consecutive blocks, extras to the first members', () => {
    assert.deepEqual(K.assign('range', ['a', 'b', 'c'], ps), { a: [0, 1, 2], b: [3, 4], c: [5, 6] })
  })
  test('round robin deals partitions in turn', () => {
    assert.deepEqual(K.assign('roundrobin', ['a', 'b', 'c'], ps), { a: [0, 3, 6], b: [1, 4], c: [2, 5] })
  })
  test('sticky keeps current owners and moves only what it must', () => {
    const before = { a: [0, 1, 2], b: [3, 4], c: [5, 6] }
    const after = K.assign('cooperative-sticky', ['a', 'c'], ps, before)
    assert.deepEqual(after.c.filter((p) => [5, 6].includes(p)), [5, 6])
    assert.deepEqual(after.a.filter((p) => [0, 1, 2].includes(p)), [0, 1, 2])
    assert.deepEqual([...after.a, ...after.c].sort(), ps)
    assert.ok(Math.abs(after.a.length - after.c.length) <= 1)
  })
})

describe('consumer groups', () => {
  test('each partition has one owner; extra consumers sit idle', () => {
    let c = setup()
    for (let i = 0; i < 4; i++) c = ok(K.addConsumer(c, 'app')).cluster
    const owners = Object.values(group(c).assignment).flat().sort()
    assert.deepEqual(owners, [0, 1, 2])
    assert.deepEqual(group(c).assignment['consumer-4'], [])
  })

  test('auto.offset.reset decides where a new group starts', () => {
    let c = setup({ offsetReset: 'latest' })
    c = ok(K.produce(c, 'producer-1', { count: 4, keyMode: 'fixed', key: 'k' })).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    const p = K.partitionForKey('k', 3)
    assert.equal(group(c).position[p], 4, 'latest starts at the end of the log')
    c = ok(K.addGroup(c, { id: 'audit', topic: 'orders', offsetReset: 'earliest' })).cluster
    c = ok(K.addConsumer(c, 'audit')).cluster
    assert.equal(c.groups[1].position[p], 0, 'earliest starts at the beginning')
  })

  test('poll commits the previous poll, then reads up to max.poll.records', () => {
    let c = setup()
    c = ok(K.produce(c, 'producer-1', { count: 8, keyMode: 'fixed', key: 'k' })).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    c = ok(K.configureConsumer(c, 'app', 'consumer-1', { maxPollRecords: 5 })).cluster
    const p = K.partitionForKey('k', 3)
    c = ok(K.pollConsumer(c, 'app', 'consumer-1')).cluster
    assert.equal(group(c).position[p], 5)
    assert.equal(group(c).committed[p], 0)
    c = ok(K.pollConsumer(c, 'app', 'consumer-1')).cluster
    assert.equal(group(c).position[p], 8)
    assert.equal(group(c).committed[p], 5)
  })

  test('a clean leave commits first, so nothing is read twice', () => {
    let c = setup()
    c = ok(K.produce(c, 'producer-1', { count: 3, keyMode: 'fixed', key: 'k' })).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    const p = K.partitionForKey('k', 3)
    const owner = Object.entries(group(c).assignment).find(([, ps]) => ps.includes(p))[0]
    c = ok(K.pollConsumer(c, 'app', owner)).cluster
    const r = ok(K.leaveConsumer(c, 'app', owner))
    assert.equal(group(r.cluster).committed[p], 3)
    assert.equal(group(r.cluster).position[p], 3)
    assert.deepEqual(r.rebalance.redelivered, [])
  })

  test('a crash strands partitions until the session times out, then uncommitted records are read again', () => {
    let c = setup()
    c = ok(K.produce(c, 'producer-1', { count: 4, keyMode: 'fixed', key: 'k' })).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    const p = K.partitionForKey('k', 3)
    const owner = Object.entries(group(c).assignment).find(([, ps]) => ps.includes(p))[0]
    c = ok(K.pollConsumer(c, 'app', owner)).cluster // read 0-3, committed 0
    const crash = ok(K.crashConsumer(c, 'app', owner))
    assert.ok(crash.stranded.includes(p))
    assert.ok(group(crash.cluster).assignment[owner].includes(p), 'still assigned until the timeout')
    const t = ok(K.expireSessions(crash.cluster, 'app'))
    assert.deepEqual(t.rebalance.redelivered, [{ partition: p, from: owner, count: 4, start: 0 }])
    assert.ok(!group(t.cluster).consumers.some((m) => m.id === owner))
    assert.equal(group(t.cluster).position[p], 0)
  })

  test('cooperative sticky moves only the partitions that must move', () => {
    let c = setup({ strategy: 'cooperative-sticky', partitions: 6 })
    for (let i = 0; i < 3; i++) c = ok(K.addConsumer(c, 'app')).cluster
    const r = ok(K.leaveConsumer(c, 'app', 'consumer-2'))
    assert.ok(r.rebalance.moves.every((m) => m.from === 'consumer-2'))
    assert.equal(r.rebalance.moves.length, 2)
  })

  test('range reshuffles more partitions than sticky on the same change', () => {
    let c = setup({ strategy: 'range', partitions: 6 })
    for (let i = 0; i < 3; i++) c = ok(K.addConsumer(c, 'app')).cluster
    const r = ok(K.leaveConsumer(c, 'app', 'consumer-1'))
    assert.ok(r.rebalance.moves.length > 2)
  })

  test('a join during an undetected crash drops the crashed member', () => {
    let c = setup()
    c = ok(K.addConsumer(c, 'app')).cluster
    c = ok(K.crashConsumer(c, 'app', 'consumer-1')).cluster
    const r = ok(K.addConsumer(c, 'app'))
    assert.deepEqual(r.rebalance.dropped, ['consumer-1'])
    assert.deepEqual(group(r.cluster).assignment['consumer-2'], [0, 1, 2])
  })

  test('lag is log end minus committed', () => {
    let c = setup()
    c = ok(K.produce(c, 'producer-1', { count: 6, keyMode: 'fixed', key: 'k' })).cluster
    c = ok(K.addConsumer(c, 'app')).cluster
    c = ok(K.configureConsumer(c, 'app', 'consumer-1', { maxPollRecords: 5 })).cluster
    c = ok(K.pollGroup(c, 'app')).cluster
    c = ok(K.pollGroup(c, 'app')).cluster
    const row = K.groupOffsets(c, group(c)).find((r) => r.partition === K.partitionForKey('k', 3))
    assert.deepEqual([row.committed, row.position, row.logEnd, row.lag], [5, 6, 6, 1])
  })
})

describe('client explanations', () => {
  test('every operation produces a view with a title and steps', () => {
    let c = setup()
    let r = ok(K.produce(c, 'producer-1', { count: 5, keyMode: 'many' }))
    assert.ok(K.explainProduce(r).steps.length > 0)
    c = r.cluster
    r = ok(K.addConsumer(c, 'app'))
    assert.match(K.explainRebalance(r, r.cluster).title, /joined/)
    c = r.cluster
    r = ok(K.pollGroup(c, 'app'))
    assert.ok(K.explainPoll(r.group, r.polls).tables.length === 1)
    r = ok(K.crashConsumer(r.cluster, 'app', 'consumer-1'))
    assert.ok(K.explainCrashConsumer(r).steps.length === 3)
    r = ok(K.stopBroker(r.cluster, 1))
    assert.ok(K.explainStopBroker(r).tables.length === 1)
  })
})

describe('partition logs', () => {
  test('appending to the newest state shares the array; older states never change', () => {
    const a = K.appendRecords(K.EMPTY_LOG, [{ key: 'x' }])
    const b = K.appendRecords(a, [{ key: 'y' }])
    assert.equal(a.length, 1)
    assert.deepEqual(K.readLog(a, 0), [{ key: 'x' }])
    assert.deepEqual(K.readLog(b, 0).map((r) => r.key), ['x', 'y'])
    const branch = K.appendRecords(a, [{ key: 'z' }]) // appending to an older state copies it
    assert.deepEqual(K.readLog(branch, 0).map((r) => r.key), ['x', 'z'])
    assert.deepEqual(K.readLog(b, 0).map((r) => r.key), ['x', 'y'])
  })
})

describe('batches and rates', () => {
  test('a poll spreads max.poll.records over the partitions with records waiting', () => {
    assert.deepEqual(K.splitBatch({ 0: 10, 1: 10, 2: 1 }, 9), { 0: 4, 1: 4, 2: 1 })
    assert.deepEqual(K.splitBatch({ 0: 2, 1: 0 }, 9), { 0: 2, 1: 0 })
  })

  test('settings are validated', () => {
    let c = ok(K.addConsumer(setup(), 'app')).cluster
    assert.equal(K.configureConsumer(c, 'app', 'consumer-1', { rate: 0 }).ok, false)
    assert.equal(K.configureConsumer(c, 'app', 'consumer-1', { maxPollRecords: 0 }).ok, false)
    assert.equal(K.configureProducer(c, 'producer-1', { rate: K.MAX_PRODUCER_RATE + 1 }).ok, false)
    assert.equal(K.configureGroup(c, 'app', { maxPollIntervalMs: 500 }).ok, false)
    c = ok(K.configureConsumer(c, 'app', 'consumer-1', { rate: 50 })).cluster
    assert.equal(group(c).consumers[0].rate, 50)
  })
})

describe('timed runs', () => {
  // `orders` with 3 partitions, one producer at `inRate` with many keys, one group of `consumers` at `rate` each.
  function traffic({ inRate = 30, consumers = 1, rate = 10, maxPollRecords = 20, intervalMs = 300000 } = {}) {
    let c = setup()
    c = ok(K.configureProducer(c, 'producer-1', { rate: inRate, keyMode: 'many' })).cluster
    c = ok(K.configureGroup(c, 'app', { maxPollIntervalMs: intervalMs })).cluster
    for (let i = 0; i < consumers; i++) {
      c = ok(K.addConsumer(c, 'app')).cluster
      c = ok(K.configureConsumer(c, 'app', `consumer-${i + 1}`, { rate, maxPollRecords })).cluster
    }
    return c
  }

  test('producers send at their rate and the clock moves on', () => {
    const r = ok(K.runFor(traffic({ consumers: 0 }), 10))
    assert.equal(r.recordsIn.orders, 300)
    assert.equal(r.cluster.clock, 10)
    assert.equal(r.lagAfter.app, 300)
  })

  test('lag grows when consumers are slower than producers, and shrinks when they are faster', () => {
    const slow = ok(K.runFor(traffic({ inRate: 30, rate: 10 }), 60))
    assert.ok(slow.lagAfter.app > 1000, `lag ${slow.lagAfter.app}`)
    assert.ok(Math.abs(slow.consumers[0].processed - 600) <= 20, `read ${slow.consumers[0].processed}`)
    let c = slow.cluster
    c = ok(K.configureConsumer(c, 'app', 'consumer-1', { rate: 200 })).cluster
    const fast = ok(K.runFor(c, 60))
    assert.ok(fast.lagAfter.app < slow.lagAfter.app / 4, `lag ${fast.lagAfter.app}`)
  })

  test('more consumers read more, but never more than one per partition', () => {
    const three = ok(K.runFor(traffic({ inRate: 60, consumers: 3, rate: 10 }), 60))
    const five = ok(K.runFor(traffic({ inRate: 60, consumers: 5, rate: 10 }), 60))
    const read = (r) => r.consumers.reduce((s, c) => s + c.processed, 0)
    assert.ok(read(three) > 1500)
    assert.equal(five.consumers.filter((c) => c.batches === 0).length, 2, 'two consumers have no partition')
    assert.ok(Math.abs(read(five) - read(three)) < 60)
  })

  test('a batch that takes longer than max.poll.interval.ms gets the consumer removed, then it rejoins', () => {
    // 100 records at 1/s take 100 s, past a 30 s interval.
    let c = traffic({ inRate: 10, consumers: 2, rate: 1, maxPollRecords: 100, intervalMs: 30000 })
    c = ok(K.produce(c, 'producer-1', { count: 50, keyMode: 'many' })).cluster
    const r = ok(K.runFor(c, 60))
    const kinds = r.events.map((e) => e.kind)
    assert.ok(kinds.includes('poll-timeout'), kinds.join())
    assert.ok(r.events.some((e) => e.rebalance.redelivered.length > 0), 'uncommitted records are read again')
    assert.equal(group(r.cluster).consumers.length, 2, 'removed consumers are back by the end')
    assert.ok(K.explainRun(r).notes.some((n) => /max\.poll\.interval\.ms/.test(n.text)))
  })

  test('a crashed consumer is removed once session.timeout.ms passes during a run', () => {
    let c = traffic({ consumers: 2 })
    c = ok(K.crashConsumer(c, 'app', 'consumer-1')).cluster
    const r = ok(K.runFor(c, 60))
    const e = r.events.find((x) => x.kind === 'session-timeout')
    assert.ok(e && e.t >= 45 && e.t < 46, `timed out at ${e?.t}`)
    assert.equal(group(r.cluster).consumers.length, 1)
  })

  test('the run explanation has a lag chart and a consumer table', () => {
    const view = K.explainRun(ok(K.runFor(traffic(), 10)))
    assert.equal(view.chart.series[0].name, 'app')
    assert.ok(view.chart.series[0].points.length >= 10)
    assert.equal(view.tables[0].rows.length, 1)
  })

  test('nothing to run is refused', () => {
    let c = setup()
    c = ok(K.configureProducer(c, 'producer-1', { rate: 0 })).cluster
    assert.equal(K.runFor(c, 10).ok, false)
  })
})

describe('concept setups', () => {
  const built = (id) => {
    const r = K.runSetup(setups[id].steps)
    assert.ok(r.ok, r.error)
    return r.cluster
  }
  const grp = (c, id) => c.groups.find((g) => g.id === id)

  test('every concept has a setup, and every setup runs', () => {
    assert.deepEqual(Object.keys(setups).sort(), concepts.map((c) => c.id).sort())
    for (const [id, s] of Object.entries(setups)) {
      const r = K.runSetup(s.steps)
      assert.ok(r.ok, `${id}: ${r.error}`)
      assert.ok(s.next, `${id} says what to do next`)
      assert.ok(!s.panel || ['produce', 'consume', 'run', 'brokers'].includes(s.panel), `${id} opens a real tab`)
      assert.ok(!s.stage || ['brokers', 'topics', 'groups'].includes(s.stage), `${id} opens a real stage tab`)
    }
  })

  test('a failing step is reported by number and nothing is returned', () => {
    const r = K.runSetup([['cluster', { brokers: 3 }], ['topic', { name: 'orders', partitions: 3, replicationFactor: 4 }]])
    assert.equal(r.ok, false)
    assert.match(r.error, /^Step 2 \(topic\)/)
  })

  test('settings add no log entry, every other step does', () => {
    const r = K.runSetup(setups.offsets.steps)
    assert.deepEqual(r.entries.map((e) => e.kind), ['cluster', 'topic', 'producer', 'produce', 'group', 'rebalance'])
    assert.equal(r.cluster.groups[0].consumers[0].maxPollRecords, 4, 'the setting is in the final cluster')
    assert.ok(!r.entries.some((e) => /undefined/.test(e.view.title)), 'titles are complete')
  })

  test('acks: with two brokers down, acks=all is refused and acks=1 is written', () => {
    let c = built('acks')
    c = K.stopBroker(c, 1).cluster
    c = K.stopBroker(c, 2).cluster
    assert.ok(K.produce(c, 'producer-1', { count: 3 }).outcomes.every((o) => o.status === 'notEnoughReplicas'))
    assert.ok(K.produce(c, 'producer-2', { count: 3 }).outcomes.every((o) => o.status === 'written'))
  })

  test('consumer group: a fourth consumer is idle and a second group reads all 12 records', () => {
    let c = K.addConsumer(built('consumer-group'), 'billing').cluster
    assert.deepEqual(grp(c, 'billing').assignment['consumer-4'], [])
    c = K.addGroup(c, { id: 'analytics', topic: 'orders', offsetReset: 'earliest' }).cluster
    c = K.addConsumer(c, 'analytics').cluster
    const read = K.pollGroup(c, 'analytics').polls.flatMap((p) => p.fetches).reduce((n, f) => n + f.count, 0)
    assert.equal(read, 12)
  })

  test('offsets: two polls leave committed 4, position 8, lag 6, and a new consumer starts at 4', () => {
    let c = built('offsets')
    c = K.pollConsumer(c, 'billing', 'consumer-1').cluster
    c = K.pollConsumer(c, 'billing', 'consumer-1').cluster
    assert.equal(grp(c, 'billing').committed[0], 4)
    assert.equal(grp(c, 'billing').position[0], 8)
    assert.equal(K.groupLag(c, grp(c, 'billing')), 6)
    c = K.crashConsumer(c, 'billing', 'consumer-1').cluster
    c = K.expireSessions(c, 'billing').cluster
    c = K.addConsumer(c, 'billing').cluster
    assert.equal(grp(c, 'billing').position[0], 4)
  })

  test('consumption rate: a minute at 40/s in and 10/s out builds lag', () => {
    const r = K.runFor(built('consumption-rate'), 60)
    assert.ok(K.groupLag(r.cluster, grp(r.cluster, 'billing')) > 1500)
  })

  test('max.poll.interval: within a minute the slow consumer is removed', () => {
    const r = K.runFor(built('max-poll-interval'), 60)
    assert.ok(r.events.some((e) => e.kind === 'poll-timeout' && e.rebalance.dropped.includes('consumer-1')))
  })

  test('rebalance: range moves 3 partitions, cooperative sticky only the 2 that must move', () => {
    const range = K.leaveConsumer(built('rebalance'), 'billing', 'consumer-1')
    assert.equal(range.rebalance.moves.length, 3)
    const sticky = K.leaveConsumer(range.cluster, 'analytics', 'consumer-4')
    assert.equal(sticky.rebalance.moves.length, 2)
  })

  test('consumer failure: after a poll, a crash and a timeout, consumer-2 reads those records again', () => {
    let c = K.pollConsumer(built('consumer-failure'), 'billing', 'consumer-1').cluster
    c = K.crashConsumer(c, 'billing', 'consumer-1').cluster
    const t = K.expireSessions(c, 'billing')
    assert.ok(t.rebalance.redelivered.length > 0)
  })
})
