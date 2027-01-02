import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { concepts } from '../concepts.js'
import { setups } from '../setups.js'
import * as R from './index.js'

const KB = 1024
const ok = (result) => {
  assert.ok(result.ok, result.error)
  return result
}
const start = (masters = 1, replicas = 0, config = {}) => ok(R.createServer({ masters, replicas, ...config })).state

/** Runs command lines one after the other: { state, last, out } with what redis-cli prints for each. */
function cli(state, ...lines) {
  const out = []
  let last = null
  for (const line of lines) {
    last = ok(R.execute(state, line))
    state = last.state
    out.push(R.replyLines(last.reply).join('\n'))
  }
  return { state, last, out }
}
const reply = (state, line) => cli(state, line).out[0]
const pass = (state, seconds) => ok(R.runFor(state, seconds, { requests: false })).state
const crash = (state, id) => ok(R.crashNode(state, id)).state
const restart = (state, id) => ok(R.restartNode(state, id)).state
const configure = (state, change) => ok(R.configure(state, change, R.makeRoom)).state
const node = (state, id) => R.findNode(state, id)

/** A view has the shape the UI renders, and no holes in its text. */
function checkView(view, about) {
  const text = JSON.stringify(view)
  assert.ok(view.title, `${about}: has a title`)
  assert.ok(Array.isArray(view.steps), `${about}: has steps`)
  assert.doesNotMatch(text, /undefined|NaN|\[object|null,?"?\]?\}? (key|node)/, `${about}: ${text}`)
  for (const t of view.tables ?? []) for (const row of t.rows) assert.equal(row.length, t.columns.length, `${about}: ${t.caption}`)
}

describe('hash slots', () => {
  test('match the values in the cluster specification', () => {
    assert.equal(R.crc16('123456789'), 0x31c3)
    assert.equal(R.SLOTS, 16384)
  })

  test('only the text in the first {...} counts, and an empty tag does not', () => {
    assert.equal(R.keySlot('{user1000}.following'), R.keySlot('{user1000}.followers'))
    assert.equal(R.hashTag('foo{}{bar}'), null)
    assert.equal(R.hashTag('foo{{bar}}zap'), '{bar')
    assert.equal(R.hashTag('foo{bar}{zap}'), 'bar')
  })

  test('are shared out as evenly as possible, every slot once', () => {
    for (const n of R.CLUSTER_MASTERS) {
      const slots = R.allocateSlots(n)
      const counts = Array.from({ length: n }, (_, i) => slots.filter((s) => s === i + 1).length)
      assert.equal(slots.length, R.SLOTS)
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, counts.join())
    }
  })
})

describe('creating servers', () => {
  test('one master is a plain server, three or more are a cluster, two are refused', () => {
    assert.equal(start(1, 2).mode, 'single')
    assert.equal(start(3, 1).nodes.length, 6)
    assert.match(R.createServer({ masters: 2, replicas: 0 }).error, /at least three/)
    assert.equal(R.createServer({ masters: 7, replicas: 0 }).ok, false)
    assert.equal(R.createServer({ masters: 3, replicas: 3 }).ok, false)
    assert.equal(R.createServer({ masters: 1, replicas: 0, maxmemory: -1 }).ok, false)
  })

  test('masters come first, and each replica belongs to another shard\'s neighbour', () => {
    const s = start(3, 1)
    assert.deepEqual(s.shards.map((x) => x.master), [1, 2, 3])
    assert.deepEqual(R.replicasOf(s, 2).map((n) => n.id), [5])
  })
})

describe('commands', () => {
  test('strings and counters', () => {
    const { out } = cli(start(), 'SET a 1', 'GET a', 'INCR a', 'INCRBY a 5', 'DECR a', 'APPEND a x', 'INCR a', 'GET none', 'STRLEN a', 'DEL a none', 'EXISTS a')
    assert.deepEqual(out, ['OK', '"1"', '(integer) 2', '(integer) 7', '(integer) 6', '(integer) 2', '(error) ERR value is not an integer or out of range', '(nil)', '(integer) 2', '(integer) 1', '(integer) 0'])
  })

  test('INCR is exact up to 64 bits, and then refuses', () => {
    const { out } = cli(start(), 'SET n 9223372036854775806', 'INCR n', 'INCR n')
    assert.equal(out[1], '(integer) 9223372036854775807')
    assert.match(out[2], /overflow/)
  })

  test('SET options NX and XX', () => {
    const { out } = cli(start(), 'SET a 1 XX', 'SET a 1 NX', 'SET a 2 NX', 'GET a')
    assert.deepEqual(out, ['(nil)', 'OK', '(nil)', '"1"'])
  })

  test('hashes, lists, sets and sorted sets', () => {
    const { out } = cli(start(),
      'HSET h a 1 b 2', 'HSET h a 3', 'HGET h a', 'HLEN h',
      'RPUSH l a b c', 'LPUSH l z', 'LRANGE l 0 -1', 'LPOP l',
      'SADD s1 a b', 'SADD s2 b c', 'SINTER s1 s2', 'SISMEMBER s1 c',
      'ZADD z 120 ada 95 bob', 'ZRANGE z 0 -1', 'ZRANGE z 0 -1 REV WITHSCORES', 'ZRANK z ada', 'ZSCORE z bob')
    assert.deepEqual(out, [
      '(integer) 2', '(integer) 0', '"3"', '(integer) 2',
      '(integer) 3', '(integer) 4', '1) "z"\n2) "a"\n3) "b"\n4) "c"', '"z"',
      '(integer) 2', '(integer) 2', '1) "b"', '(integer) 0',
      '(integer) 2', '1) "bob"\n2) "ada"', '1) "ada"\n2) "120"\n3) "bob"\n4) "95"', '(integer) 1', '"95"',
    ])
  })

  test('the last element takes the key with it', () => {
    const { out } = cli(start(), 'SADD s a', 'SREM s a', 'EXISTS s', 'RPUSH l a', 'LPOP l', 'TYPE l')
    assert.equal(out[2], '(integer) 0')
    assert.equal(out[5], 'none')
  })

  test('the wrong type is refused, except by SET', () => {
    const { out } = cli(start(), 'LPUSH l a', 'GET l', 'INCR l', 'SET l x', 'GET l')
    assert.match(out[1], /WRONGTYPE/)
    assert.match(out[2], /WRONGTYPE/)
    assert.equal(out[4], '"x"')
  })

  test('bad input is explained, not run', () => {
    assert.match(R.execute(start(), 'SET "a').error, /quote/)
    assert.match(R.execute(start(), 'FLY a').error, /does not know FLY/)
    assert.equal(R.execute(start(), '  ').ok, false)
    assert.match(reply(start(), 'GET'), /wrong number of arguments/)
  })

  test('memory used follows the keys, and returns to zero', () => {
    const a = cli(start(), 'SET foo bar', 'HSET h f v', 'EXPIRE foo 100').state
    const sum = [...node(a, 1).data.values()].reduce((n, e) => n + e.size, 0)
    assert.equal(node(a, 1).used, sum)
    assert.equal(reply(start(), 'SET foo bar'), 'OK')
    assert.equal(cli(start(), 'SET foo bar', 'MEMORY USAGE foo').out[1], '(integer) 56')
    assert.equal(node(cli(a, 'DEL foo h').state, 1).used, 0)
  })

  test('no operation changes the state it was given', () => {
    const freeze = (s) => { Object.freeze(s); s.nodes.forEach(Object.freeze); s.shards.forEach(Object.freeze); return s }
    let s = freeze(cli(start(3, 1), 'SET user:1 Ada', 'RPUSH l a').state)
    const before = R.totals(s)
    for (const op of [
      () => R.execute(s, 'RPUSH l b'), () => R.execute(s, 'DEL user:1'), () => R.crashNode(s, 2), () => R.saveNow(s), () => R.addShard(s),
      () => R.runFor(s, 60), () => R.fill(s, { prefix: 'k:', count: 10, valueSize: 1, ttl: 0 }), () => R.setLink(s, 5, false),
    ]) ok(op())
    assert.deepEqual(R.totals(s), before)
    assert.equal(reply(s, 'LRANGE l 0 -1'), '1) "a"')
  })
})

describe('expiry', () => {
  test('TTL counts down, and the key is gone on time', () => {
    const s = cli(start(), 'SET a 1 EX 10').state
    assert.equal(reply(s, 'TTL a'), '(integer) 10')
    assert.equal(reply(pass(s, 9), 'GET a'), '"1"')
    assert.equal(reply(pass(s, 10), 'GET a'), '(nil)')
    assert.deepEqual(cli(start(), 'TTL none', 'SET a 1', 'TTL a').out, ['(integer) -2', 'OK', '(integer) -1'])
  })

  test('SET drops the TTL, KEEPTTL and INCR keep it', () => {
    const { out } = cli(start(), 'SET a 1 EX 10', 'INCR a', 'TTL a', 'SET a 5 KEEPTTL', 'TTL a', 'SET a 5', 'TTL a')
    assert.deepEqual([out[2], out[4], out[6]], ['(integer) 10', '(integer) 10', '(integer) -1'])
  })

  test('the background check leaves only a small part behind', () => {
    let s = ok(R.fill(start(), { prefix: 'a:', count: 2000, valueSize: 10, ttl: 5 })).state
    s = ok(R.fill(s, { prefix: 'b:', count: 2000, valueSize: 10, ttl: 500 })).state
    const r = ok(R.runFor(s, 10))
    assert.ok(r.inBackground > 1500, `${r.inBackground} removed`)
    assert.ok(r.stale <= 0.2 * r.keysAfter, `${r.stale} of ${r.keysAfter} are stale`)
  })
})

describe('eviction', () => {
  const full = (policy) => ok(R.fill(start(1, 0, { maxmemory: 100 * KB, policy }), { prefix: 'k:', count: 300, valueSize: KB, ttl: 0 }))

  test('noeviction refuses writes and still reads', () => {
    const r = full('noeviction')
    assert.equal(r.evicted, 0)
    assert.ok(r.refused > 200)
    assert.match(reply(r.state, 'SET a 1'), /^\(error\) OOM/)
    assert.match(reply(r.state, 'GET k:1'), /^"x/)
    assert.equal(reply(r.state, 'DEL k:1'), '(integer) 1')
  })

  test('volatile policies refuse writes when no key has a TTL', () => {
    for (const policy of R.EVICTION_POLICIES.filter((p) => p.startsWith('volatile'))) assert.ok(full(policy).refused > 200, policy)
  })

  test('allkeys policies keep memory at the limit', () => {
    for (const policy of R.EVICTION_POLICIES.filter((p) => p.startsWith('allkeys'))) {
      const r = full(policy)
      assert.equal(r.refused, 0, policy)
      assert.ok(node(r.state, 1).used <= 102 * KB, `${policy}: ${node(r.state, 1).used}`)
    }
  })

  test('volatile-ttl only evicts keys with a TTL, nearest expiry first', () => {
    const space = (entries) => new R.Keyspace({ data: new Map(entries), used: 0 })
    const entry = (expireAt) => ({ expireAt, size: 1, seq: 1, changedSeq: 1, freq: 5, freqAt: 0 })
    const s = space([['a', entry(null)], ['b', entry(500)], ['c', entry(100)]])
    assert.equal(R.pickVictim(s, { policy: 'volatile-ttl', samples: 5 }, 0, Math.random).key, 'c')
  })

  test('the LFU counter follows the table in redis.conf', () => {
    let state = 1
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647
    for (const [hits, expected] of [[100, 10], [1000, 18], [100_000, 142]]) {
      let sum = 0
      for (let run = 0; run < 20; run++) {
        let f = R.LFU_INIT
        for (let i = 0; i < hits; i++) f = R.bumpFreq(f, random)
        sum += f
      }
      assert.ok(Math.abs(sum / 20 - expected) <= expected * 0.1, `${hits} hits: ${sum / 20}, documented ${expected}`)
    }
  })

  test('lowering maxmemory evicts at once', () => {
    const s = ok(R.fill(start(1, 0, { policy: 'allkeys-lru' }), { prefix: 'k:', count: 100, valueSize: KB, ttl: 0 })).state
    const r = ok(R.configure(s, { maxmemory: 50 * KB }, R.makeRoom))
    assert.ok(r.evicted[1] > 50)
    checkView(R.explainConfig(r), 'config')
  })
})

describe('persistence', () => {
  test('a crash without a file loses everything, a snapshot brings back what it held', () => {
    let s = cli(start(), 'SET a 1').state
    assert.equal(reply(restart(crash(s, 1), 1), 'GET a'), '(nil)')
    s = cli(ok(R.saveNow(s)).state, 'SET b 2', 'SET a 9').state
    s = restart(crash(s, 1), 1)
    assert.deepEqual(cli(s, 'GET a', 'GET b').out, ['"1"', '(nil)'])
  })

  test('the default save points fire', () => {
    const s = ok(R.fill(start(), { prefix: 'k:', count: 100, valueSize: 1, ttl: 0 })).state
    assert.equal(R.runFor(s, 299).events.length, 0)
    assert.deepEqual(R.runFor(s, 300).events.map((e) => [e.kind, e.seconds]), [['save', 300]])
    const many = [1, 2].reduce((x) => ok(R.fill(x, { prefix: 'k:', count: 5000, valueSize: 1, ttl: 0 })).state, start())
    assert.deepEqual(R.runFor(many, 60).events.map((e) => e.seconds), [60])
    assert.equal(R.runFor(configure(s, { save: false }), 300).events.length, 0)
  })

  test('AOF: always loses nothing, everysec the last second, no up to 30 seconds', () => {
    const survives = (appendfsync, seconds) => {
      let s = cli(start(1, 0, { aof: true, appendfsync }), 'SET a 1').state
      if (seconds) s = pass(s, seconds)
      return reply(restart(crash(s, 1), 1), 'GET a') === '"1"'
    }
    assert.equal(survives('always', 0), true)
    assert.equal(survives('everysec', 0), false)
    assert.equal(survives('everysec', 1), true)
    assert.equal(survives('no', 10), false)
    assert.equal(survives('no', 30), true)
  })

  test('a key that expired while the server was down does not come back', () => {
    let s = ok(R.saveNow(cli(start(), 'SET a 1 EX 10', 'SET b 1').state)).state
    s = pass(crash(s, 1), 60)
    const r = ok(R.restartNode(s, 1))
    assert.equal(r.expired, 1)
    assert.deepEqual(cli(r.state, 'EXISTS a', 'EXISTS b').out, ['(integer) 0', '(integer) 1'])
  })
})

describe('replication', () => {
  test('connected replicas hold what the master holds', () => {
    const s = cli(start(1, 2), 'SET a 1', 'SET b 2', 'DEL a').state
    for (const id of [2, 3]) {
      assert.deepEqual([...node(s, id).data.keys()], ['b'])
      assert.equal(R.replicaLag(s, node(s, id)), 0)
    }
  })

  test('a short gap is a partial resync, one larger than the backlog a full one', () => {
    let s = ok(R.setLink(cli(start(1, 1), 'SET a 1').state, 2, false)).state
    s = cli(s, 'SET b 2').state
    assert.ok(R.replicaLag(s, node(s, 2)) > 0)
    const near = ok(R.setLink(s, 2, true))
    assert.equal(near.sync.kind, 'partial')
    assert.equal(near.sync.missed, node(s, 1).offset - node(s, 2).offset)
    const far = ok(R.setLink(ok(R.fill(s, { prefix: 'k:', count: 2000, valueSize: KB, ttl: 0 })).state, 2, true))
    assert.deepEqual([far.sync.kind, far.sync.reason], ['full', 'backlog'])
    assert.equal(node(far.state, 2).data.size, 2002)
  })

  test('WAIT counts the replicas that are level', () => {
    let s = cli(start(1, 2), 'SET a 1').state
    assert.equal(reply(s, 'WAIT 2 100'), '(integer) 2')
    s = cli(ok(R.setLink(s, 3, false)).state, 'SET a 2').state
    assert.equal(reply(s, 'WAIT 2 100'), '(integer) 1')
    assert.equal(reply(start(1, 1), 'WAIT 1 100'), '(integer) 0')
  })

  test('on a single server a replica is promoted by hand, and the old master returns as its replica', () => {
    let s = cli(start(1, 2), 'SET a 1').state
    assert.equal(R.promoteReplica(s, 2).ok, false, 'not while the master runs')
    s = pass(crash(s, 1), 60)
    assert.match(reply(s, 'GET a'), /Could not connect/)
    const r = ok(R.promoteReplica(s, 2))
    assert.deepEqual(r.failover.syncs.map((x) => x.kind), ['partial'], 'the other replica knows the old history')
    checkView(R.explainPromote(r), 'promote')
    assert.equal(reply(r.state, 'GET a'), '"1"')
    const back = ok(R.restartNode(r.state, 1))
    assert.equal(back.master, false)
    assert.deepEqual([...node(back.state, 1).data.keys()], ['a'])
    checkView(R.explainRestart(back), 'restart as replica')
  })
})

describe('cluster', () => {
  test('only the first command for another node is redirected', () => {
    const a = cli(start(3, 0), 'SET user:1 Ada')
    assert.deepEqual(a.last.hops.map((h) => h.text), ['MOVED 10778 127.0.0.1:7002'])
    assert.equal(a.last.node, 2)
    assert.deepEqual(cli(a.state, 'GET user:1', 'SET other 1').last.hops, [])
  })

  test('keys in different slots give CROSSSLOT, also on the same node, and hash tags solve it', () => {
    const s = start(3, 0)
    assert.match(reply(s, 'MSET a 1 b 2'), /CROSSSLOT/)
    assert.equal(reply(s, 'MSET {t}a 1 {t}b 2'), 'OK')
    assert.equal(reply(start(), 'MSET a 1 b 2'), 'OK')
  })

  test('a failed master is replaced after the node timeout, not before', () => {
    let s = crash(cli(start(3, 1), 'SET user:1 Ada').state, 2)
    assert.match(reply(s, 'GET user:1'), /Could not connect/)
    assert.deepEqual(R.runFor(s, 14).events, [])
    const r = ok(R.runFor(s, 15))
    assert.deepEqual(r.events.map((e) => [e.kind, e.from, e.to]), [['failover', 2, 5]])
    checkView(R.explainRun(r), 'failover')
    assert.equal(reply(r.state, 'GET user:1'), '"Ada"')
    const back = ok(R.restartNode(r.state, 2))
    assert.equal(back.master, false)
    assert.equal(R.masterOf(back.state, 2).id, 5)
  })

  test('the replica with the most data takes over', () => {
    let s = ok(R.setLink(start(3, 2), 5, false)).state
    s = crash(cli(s, 'SET user:1 Ada').state, 2)
    const [e] = ok(R.runFor(s, 15)).events
    assert.equal(e.to, 8)
    assert.deepEqual(e.syncs.map((x) => [x.node, x.kind]), [[5, 'partial']])
  })

  test('without a replica the whole cluster stops, until the master is back', () => {
    let s = pass(crash(cli(start(3, 0), 'SET user:1 Ada').state, 1), 15)
    assert.match(reply(s, 'GET user:1'), /CLUSTERDOWN/)
    assert.equal(R.clusterStatus(s).why, 'coverage')
    assert.equal(R.fill(s, { prefix: 'k:', count: 1, valueSize: 1, ttl: 0 }).ok, false)
    assert.equal(reply(restart(s, 1), 'GET user:1'), '"Ada"')
  })

  test('without a majority of masters nobody is elected, until one returns', () => {
    let s = crash(crash(start(3, 1), 1), 2)
    const r = ok(R.runFor(s, 20))
    assert.deepEqual(r.events.map((e) => [e.kind, e.why]), [['stuck', 'majority'], ['stuck', 'majority']])
    assert.equal(R.clusterStatus(r.state).why, 'majority')
    checkView(R.explainRun(r), 'no majority')
    const again = ok(R.runFor(restart(r.state, 1), 1))
    assert.deepEqual(again.events.map((e) => [e.kind, e.to]), [['failover', 5]])
    assert.equal(R.clusterStatus(again.state).ok, true)
  })

  test('a replica that restarted without its master cannot take over with old data', () => {
    let s = cli(start(3, 1), 'SET user:1 Ada').state
    s = restart(crash(crash(s, 5), 2), 5)
    const r = ok(R.runFor(s, 15))
    assert.deepEqual(r.events.map((e) => [e.kind, e.why]), [['stuck', 'replica']])
  })

  test('resharding evens out the slots and every key stays readable', () => {
    let s = ok(R.fill(start(3, 1), { prefix: 'k:', count: 500, valueSize: 10, ttl: 0 })).state
    const grown = ok(R.addShard(s))
    checkView(R.explainAddShard(grown), 'add shard')
    assert.equal(R.slotCount(grown.state, 4), 0)
    const r = ok(R.reshard(grown.state, R.keySlot))
    checkView(R.explainReshard(r), 'reshard')
    assert.deepEqual([1, 2, 3, 4].map((id) => R.slotCount(r.state, id)), [4096, 4096, 4096, 4096])
    assert.equal(R.totals(r.state).keys, 500)
    for (const shard of r.state.shards) {
      const master = R.masterOf(r.state, shard.id)
      for (const key of master.data.keys()) assert.equal(r.state.slots[R.keySlot(key)], shard.id)
      assert.equal(master.used, [...master.data.values()].reduce((n, e) => n + e.size, 0))
      for (const x of R.replicasOf(r.state, shard.id)) assert.equal(x.data.size, master.data.size)
    }
    assert.equal(R.reshard(r.state, R.keySlot).ok, false, 'nothing left to move')
    assert.equal(R.reshard(crash(grown.state, 1), R.keySlot).ok, false, 'not while a master is down')
  })
})

describe('runs', () => {
  const traffic = (state, change = {}) => ok(R.setTraffic(state, { rate: 200, items: 1000, valueSize: KB, ...change })).state

  test('every request is a hit, a miss or a failure, and the same clicks give the same result', () => {
    const go = () => ok(R.runFor(traffic(start(3, 1)), 60))
    const r = go()
    assert.equal(r.requests, 12_000)
    assert.equal(r.hits + r.misses + r.unreachable + r.down, r.requests)
    assert.equal(go().hits, r.hits)
    checkView(R.explainRun(r), 'run')
  })

  test('requests to a failed master fail until the failover', () => {
    const r = ok(R.runFor(crash(traffic(start(3, 1)), 2), 60))
    assert.ok(r.unreachable > 0)
    assert.equal(r.down, 0)
    assert.equal(r.events[0].kind, 'failover')
  })

  test('input out of range is refused', () => {
    assert.equal(R.setTraffic(start(), { rate: R.MAX_RATE + 1 }).ok, false)
    assert.equal(R.runFor(start(), 0).ok, false)
    for (const bad of [{ count: 0 }, { count: R.MAX_FILL + 1 }, { valueSize: 0 }, { ttl: -1 }, { prefix: '' }, { prefix: 'a b' }]) {
      assert.equal(R.fill(start(), { prefix: 'k:', count: 1, valueSize: 1, ttl: 0, ...bad }).ok, false, JSON.stringify(bad))
    }
  })

  test('the longest run with the most traffic is quick', () => {
    const t = performance.now()
    ok(R.runFor(traffic(start(6, 2, { maxmemory: 100 * KB, policy: 'allkeys-lfu', aof: true })), 600))
    assert.ok(performance.now() - t < 5000)
  })
})

describe('concept setups', () => {
  const built = (id) => ok(R.runSetup(setups[id].steps)).state
  const fillForm = (id, s) => ok(R.fill(s, setups[id].form.fill))
  const run = (s, seconds) => ok(R.runFor(s, seconds))
  const ratio = (r) => r.hits / (r.hits + r.misses)

  test('every concept has a setup, and every setup runs and explains itself', () => {
    assert.deepEqual(Object.keys(setups), concepts.map((c) => c.id))
    for (const [id, s] of Object.entries(setups)) {
      const r = R.runSetup(s.steps)
      assert.ok(r.ok, `${id}: ${r.error}`)
      assert.ok(s.next, `${id} says what to do next`)
      assert.ok(!s.panel || ['commands', 'load', 'nodes', 'settings'].includes(s.panel), `${id} opens a real tab`)
      assert.ok(!s.stage || ['nodes', 'keys'].includes(s.stage), `${id} opens a real stage tab`)
      if (s.form?.command) assert.equal(R.execute(r.state, s.form.command).ok, true, `${id}: the prepared command runs`)
      for (const e of r.entries) checkView(e.view, id)
      checkView(R.explainSetup({ term: id, entries: r.entries, settings: s.settings }), id)
    }
  })

  test('a failing step is reported by number', () => {
    assert.match(R.runSetup([['start', { masters: 1, replicas: 0 }], ['link', { node: 9, linked: false }]]).error, /^Step 2 \(link\)/)
  })

  test('keys, data types and atomic: the commands in the text give what it says', () => {
    assert.deepEqual(cli(built('keys'), 'SET user:1 Ada', 'GET user:1').out, ['OK', '"Ada"'])
    const { out } = cli(built('data-types'), 'ZADD scores 130 cleo', 'ZRANGE scores 0 -1 REV WITHSCORES', 'GET scores')
    assert.match(out[1], /^1\) "cleo"/)
    assert.match(out[2], /WRONGTYPE/)
    assert.deepEqual(cli(built('atomic'), 'DECR stock', 'DECR stock').out, ['(integer) 9', '(integer) 8'])
  })

  test('ttl: the session is gone after 10 seconds', () => {
    const s = cli(built('ttl'), 'SET session:42 token EX 10').state
    assert.equal(reply(s, 'TTL session:42'), '(integer) 10')
    assert.equal(reply(run(s, 10).state, 'GET session:42'), '(nil)')
  })

  test('expired keys: some stay in memory after the first 10 seconds', () => {
    const r = run(built('expired-keys'), 10)
    assert.ok(r.stale > 100 && r.inBackground > 100, `${r.stale} stale, ${r.inBackground} removed`)
    assert.equal(reply(r.state, 'GET short:1'), '(nil)')
    const later = run(r.state, 10)
    assert.ok(later.stale < r.stale / 2 && later.stale < 0.15 * later.keysAfter, `${later.stale} of ${later.keysAfter} stale`)
  })

  test('maxmemory: about half fit, the rest is refused, only reads work', () => {
    const r = fillForm('maxmemory', built('maxmemory'))
    assert.ok(Math.abs(r.written - 1000) < 100, `${r.written} written`)
    assert.equal(r.written + r.refused, 2000)
    assert.match(reply(r.state, 'SET a 1'), /OOM/)
    assert.match(reply(r.state, 'GET page:1'), /^"x/)
  })

  test('eviction: the key that was read stays, most of its neighbours go', () => {
    const r = fillForm('eviction', built('eviction'))
    assert.ok(r.evicted > 300)
    assert.equal(reply(r.state, 'EXISTS page:1'), '(integer) 1')
    const left = [2, 3, 4, 5, 6, 7, 8, 9].filter((n) => reply(r.state, `EXISTS page:${n}`) === '(integer) 1')
    assert.ok(left.length <= 3, `still there: ${left}`)
  })

  test('sampling: random is worst and LFU is best, run one after the other as the text says', () => {
    let s = built('sampling')
    const results = {}
    for (const policy of ['allkeys-random', 'allkeys-lru', 'allkeys-lfu']) {
      if (s.config.policy !== policy) s = configure(s, { policy })
      const r = run(s, 600)
      assert.ok(node(r.state, 1).data.size < 200)
      results[policy] = ratio(r)
      s = r.state
    }
    assert.ok(results['allkeys-lru'] > results['allkeys-random'] + 0.01, JSON.stringify(results))
    assert.ok(results['allkeys-lfu'] > results['allkeys-lru'] + 0.01, JSON.stringify(results))
  })

  test('cache-aside: the hit ratio climbs, and a short TTL lowers it', () => {
    const first = run(built('cache-aside'), 60)
    assert.ok(first.points.at(-1).value > first.points[0].value + 20)
    const second = run(first.state, 60)
    assert.ok(ratio(second) > ratio(first))
    const short = run(ok(R.setTraffic(second.state, { ttl: 5 })).state, 60)
    assert.ok(ratio(short) < ratio(second))
  })

  test('rdb: the key from before the snapshot is back, the later one is lost', () => {
    let s = cli(ok(R.saveNow(built('rdb'))).state, 'SET order:2 paid').state
    s = restart(crash(s, 1), 1)
    assert.deepEqual(cli(s, 'GET order:1', 'GET order:2').out, ['"paid"', '(nil)'])
  })

  test('aof: everysec loses the last write, always does not', () => {
    const again = (s) => cli(restart(crash(cli(s, 'SET order:2 paid').state, 1), 1), 'GET order:1', 'GET order:2').out
    assert.deepEqual(again(built('aof')), ['"paid"', '(nil)'])
    assert.deepEqual(again(configure(built('aof'), { appendfsync: 'always' })), ['"paid"', '"paid"'])
  })

  test('replication: a few keys are a partial resync, 2,000 a full one', () => {
    const gap = (write) => ok(R.setLink(write(ok(R.setLink(built('replication'), 2, false)).state), 2, true)).sync.kind
    assert.equal(gap((s) => cli(s, 'SET a 1', 'SET b 2').state), 'partial')
    assert.equal(gap((s) => ok(R.fill(s, { prefix: 'k:', count: 2000, valueSize: KB, ttl: 0 })).state), 'full')
  })

  test('empty master: the replica loses its data too', () => {
    const r = ok(R.restartNode(crash(built('empty-master'), 2), 2))
    assert.equal(node(r.state, 5).data.size, 0)
    assert.ok(R.explainRestart(r).notes.some((n) => /lost it by copying an empty master/.test(n.text)))
    assert.equal(reply(r.state, 'GET user:1'), '(nil)')
  })

  test('async replication: the confirmed write is lost in the failover', () => {
    const a = cli(built('async-replication'), 'SET user:1 Grace', 'WAIT 1 100')
    assert.deepEqual(a.out, ['OK', '(integer) 0'])
    const c = ok(R.crashNode(a.state, 2))
    checkView(R.explainCrash(c), 'crash')
    const r = run(c.state, 15)
    assert.ok(R.explainRun(r).notes.some((n) => /had been told was done is lost/.test(n.text)))
    assert.equal(reply(r.state, 'GET user:1'), '"Ada"')
  })

  test('hash slots: 1,000 keys spread over the shards', () => {
    const r = fillForm('hash-slots', built('hash-slots'))
    for (const x of Object.values(r.shards)) assert.ok(x.written > 280 && x.written < 390, String(x.written))
    assert.equal(reply(r.state, 'CLUSTER KEYSLOT user:1'), '(integer) 10778')
  })

  test('hash tags: the intersection only works with a tag', () => {
    const { out } = cli(built('hash-tags'), 'SINTER group:1 group:2', 'SINTER {group}:1 {group}:2')
    assert.match(out[0], /CROSSSLOT/)
    assert.equal(out[1], '1) "bob"')
  })

  test('moved: the first command is redirected to node-2, the second is not', () => {
    const a = cli(built('moved'), 'SET user:1 Ada')
    assert.deepEqual(a.last.hops.map((h) => [h.node, h.to]), [[1, 2]])
    const b = cli(a.state, 'GET user:1')
    assert.deepEqual([b.last.hops.length, b.last.node], [0, 2])
  })

  test('failover and cluster down do what the text says', () => {
    let s = crash(built('failover'), 2)
    assert.match(reply(s, 'GET user:1'), /Could not connect/)
    s = ok(R.runFor(s, 15, { requests: false })).state
    assert.equal(reply(s, 'GET user:1'), '"Ada"')
    assert.equal(R.masterOf(restart(s, 2), 2).id, 5)

    s = crash(built('cluster-down'), 1)
    assert.equal(reply(s, 'GET user:1'), '"Ada"')
    assert.match(reply(pass(s, 15), 'GET user:1'), /CLUSTERDOWN/)
  })

  test('resharding: user:2 moves to node-7 and the client is redirected once', () => {
    const r = ok(R.reshard(built('resharding'), R.keySlot))
    const a = cli(r.state, 'GET user:2')
    assert.deepEqual(a.last.hops.map((h) => [h.kind, h.to, h.first]), [['moved', 7, false]])
    assert.match(a.out[0], /^"x/)
  })
})
