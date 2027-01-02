// The commands the simulator knows, and running one on one server's keyspace.
//
// COMMANDS[name] = {
//   type      the data type it belongs to, for the examples and explanations ('key' for any type)
//   arity     how many words it takes, the name included; negative means at least that many
//   keys      which words are keys: (args) => [key]
//   write     it may change data; grows: it may need more memory, so it is refused when memory is full
//   cost      its time complexity, from the command's documentation
//   run       (x, args) => reply; x is the context made by execOn
// }
// A reply is { t: 'ok' | 'int' | 'bulk' | 'nil' | 'array' | 'error' | 'down', v }.

import { propagate, spaceOf } from './cluster.js'
import { bumpFreq, byteLength, decayedFreq, entrySize, isExpired, LFU_INIT, pickVictim } from './store.js'

class RedisError extends Error {}
const fail = (message) => { throw new RedisError(message) }

const OK = { t: 'ok' }
const NIL = { t: 'nil' }
const int = (v) => ({ t: 'int', v: String(v) })
const bulk = (v) => ({ t: 'bulk', v: String(v) })
const array = (items) => ({ t: 'array', v: items })
const bulkOrNil = (v) => (v === undefined || v === null ? NIL : bulk(v))
export const errorReply = (v) => ({ t: 'error', v })

const NOT_INT = 'ERR value is not an integer or out of range'
const SYNTAX = 'ERR syntax error'
const INT64_MAX = 2n ** 63n - 1n
const INT64_MIN = -(2n ** 63n)
/** Strict like Redis: no spaces, no leading zeros or plus sign, 64-bit signed range. */
function toBigInt(text) {
  if (!/^(0|-?[1-9]\d*)$/.test(text)) fail(NOT_INT)
  const n = BigInt(text)
  if (n > INT64_MAX || n < INT64_MIN) fail(NOT_INT)
  return n
}
const toInt = (text) => Number(toBigInt(text))
function toScore(text) {
  if (/^[+-]?inf(inity)?$/i.test(text)) return text.startsWith('-') ? -Infinity : Infinity
  const n = Number(text)
  if (text.trim() === '' || Number.isNaN(n)) fail('ERR value is not a valid float')
  return n
}
const scoreText = (n) => (n === Infinity ? 'inf' : n === -Infinity ? '-inf' : String(n))

/** Start and stop, where -1 is the last element. Returns [from, to) for slice. */
function range(startText, stopText, length) {
  let start = toInt(startText)
  let stop = toInt(stopText)
  if (start < 0) start = Math.max(0, length + start)
  if (stop < 0) stop = length + stop
  return start > stop ? [0, 0] : [start, stop + 1]
}

/** Sorted set members in order: by score, then by member. */
const sorted = (zset) => [...zset].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))
const pairs = (args) => args.reduce((out, v, i) => { if (i % 2) out.at(-1).push(v); else out.push([v]); return out }, [])

function incrementBy(x, key, by) {
  const entry = x.write(key, 'string')
  const before = entry ? toBigInt(entry.value) : 0n
  const after = before + by
  if (after > INT64_MAX || after < INT64_MIN) fail('ERR increment or decrement would overflow')
  x.put(key, 'string', String(after))
  x.note(entry ? `It read ${before}, added ${by} and stored ${after} in one step. No other client can change the value between the read and the write, so no increment is lost.` : `\`${key}\` did not exist, so it counted from 0 and stored ${after}.`)
  return int(after)
}

function expire(x, key, ms) {
  const entry = x.find(key)
  if (!entry) return int(0)
  if (ms <= 0) {
    x.remove(key)
    x.note('A time to live of zero or less deletes the key at once.')
    return int(1)
  }
  x.store(key, { ...entry, expireAt: x.now + ms, size: entrySize(key, entry.type, entry.value, x.now + ms) })
  x.note(`The server stored the moment \`${key}\` expires, not a countdown: clock time ${(x.now + ms) / 1000} s.`)
  return int(1)
}

function push(x, [, key, ...values], left) {
  const list = x.write(key, 'list')?.value ?? []
  const next = left ? [...values].reverse().concat(list) : list.concat(values)
  x.put(key, 'list', next)
  return int(next.length)
}

function pop(x, [, key, countText], left) {
  const entry = x.write(key, 'list')
  const count = countText === undefined ? 1 : toInt(countText)
  if (count < 0) fail('ERR value is out of range, must be positive')
  if (!entry) return NIL
  const taken = left ? entry.value.slice(0, count) : entry.value.slice(Math.max(0, entry.value.length - count)).reverse()
  if (taken.length) x.put(key, 'list', left ? entry.value.slice(count) : entry.value.slice(0, Math.max(0, entry.value.length - count)))
  return countText === undefined ? bulkOrNil(taken[0]) : array(taken.map(bulk))
}

/** SINTER, SUNION and SDIFF: a missing key counts as an empty set. */
function combine(x, keys, keep) {
  const sets = keys.map((k) => x.read(k, 'set')?.value ?? new Set())
  const all = new Set(sets.flatMap((s) => [...s]))
  return array([...all].filter((m) => keep(sets, m)).map(bulk))
}

function zrange(x, [, key, start, stop, ...options], reverse = false) {
  let scores = false
  for (const o of options) {
    if (/^withscores$/i.test(o)) scores = true
    else if (/^rev$/i.test(o)) reverse = true
    else fail(SYNTAX)
  }
  const members = sorted(x.read(key, 'zset')?.value ?? [])
  if (reverse) members.reverse()
  return array(members.slice(...range(start, stop, members.length)).flatMap(([m, s]) => (scores ? [bulk(m), bulk(scoreText(s))] : [bulk(m)])))
}

function rank(x, [, key, member], reverse) {
  const members = sorted(x.read(key, 'zset')?.value ?? [])
  const i = members.findIndex(([m]) => m === member)
  return i === -1 ? NIL : int(reverse ? members.length - 1 - i : i)
}

function set(x, [, key, value, ...options]) {
  let expireAt = null
  let keep = false
  let only = null
  let get = false
  for (let i = 0; i < options.length; i++) {
    const o = options[i].toUpperCase()
    if ((o === 'EX' || o === 'PX') && expireAt === null && !keep && options[i + 1] !== undefined) {
      const n = toInt(options[++i])
      if (n <= 0) fail("ERR invalid expire time in 'set' command")
      expireAt = x.now + (o === 'EX' ? n * 1000 : n)
    } else if (o === 'KEEPTTL' && expireAt === null) keep = true
    else if ((o === 'NX' || o === 'XX') && (only === null || only === o)) only = o
    else if (o === 'GET') get = true
    else fail(SYNTAX)
  }
  const old = get ? x.write(key, 'string') : x.find(key)
  if ((only === 'NX' && old) || (only === 'XX' && !old)) {
    x.note(only === 'NX' ? `NX: \`${key}\` already exists, so nothing was written.` : `XX: \`${key}\` does not exist, so nothing was written.`)
    return get ? bulkOrNil(old?.value) : NIL
  }
  if (old?.expireAt && !keep) x.note(expireAt === null ? `\`${key}\` had a time to live. A plain SET discards it, so the key no longer expires.` : 'The new time to live replaces the old one.')
  x.put(key, 'string', value, keep ? old?.expireAt ?? null : expireAt)
  if (expireAt !== null) x.note(`It expires in ${(expireAt - x.now) / 1000} s.`)
  return get ? bulkOrNil(old?.value) : OK
}

const first = (a) => [a[1]]
const rest = (a) => a.slice(1)
const cmd = (type, arity, keys, cost, run, flags = {}) => ({ type, arity, keys, cost, run, ...flags })
const W = { write: true }
const G = { write: true, grows: true }

export const COMMANDS = {
  // Strings
  SET: cmd('string', -3, first, 'O(1)', set, G),
  GET: cmd('string', 2, first, 'O(1)', (x, a) => bulkOrNil(x.read(a[1], 'string')?.value)),
  GETDEL: cmd('string', 2, first, 'O(1)', (x, a) => { const e = x.write(a[1], 'string'); if (e) x.remove(a[1]); return bulkOrNil(e?.value) }, W),
  MSET: cmd('string', -3, (a) => a.filter((_, i) => i % 2), 'O(N), N = keys to set', (x, a) => {
    if (a.length % 2 === 0) fail("ERR wrong number of arguments for 'mset' command")
    for (const [k, v] of pairs(a.slice(1))) x.put(k, 'string', v, null)
    return OK
  }, G),
  MGET: cmd('string', -2, rest, 'O(N), N = keys to read', (x, a) => array(a.slice(1).map((k) => { const e = x.peek(k); return bulkOrNil(e?.type === 'string' ? e.value : null) }))),
  INCR: cmd('string', 2, first, 'O(1)', (x, a) => incrementBy(x, a[1], 1n), G),
  DECR: cmd('string', 2, first, 'O(1)', (x, a) => incrementBy(x, a[1], -1n), G),
  INCRBY: cmd('string', 3, first, 'O(1)', (x, a) => incrementBy(x, a[1], toBigInt(a[2])), G),
  DECRBY: cmd('string', 3, first, 'O(1)', (x, a) => incrementBy(x, a[1], -toBigInt(a[2])), G),
  APPEND: cmd('string', 3, first, 'O(1)', (x, a) => { const v = (x.write(a[1], 'string')?.value ?? '') + a[2]; x.put(a[1], 'string', v); return int(byteLength(v)) }, G),
  STRLEN: cmd('string', 2, first, 'O(1)', (x, a) => int(byteLength(x.read(a[1], 'string')?.value ?? ''))),
  // Any type
  DEL: cmd('key', -2, rest, 'O(N), N = keys to remove', (x, a) => int(a.slice(1).filter((k) => x.find(k) && x.remove(k)).length), W),
  EXISTS: cmd('key', -2, rest, 'O(N), N = keys to check', (x, a) => int(a.slice(1).filter((k) => x.peek(k, false)).length)),
  TYPE: cmd('key', 2, first, 'O(1)', (x, a) => ({ t: 'status', v: x.peek(a[1], false)?.type ?? 'none' })),
  EXPIRE: cmd('key', 3, first, 'O(1)', (x, a) => expire(x, a[1], toInt(a[2]) * 1000), W),
  PEXPIRE: cmd('key', 3, first, 'O(1)', (x, a) => expire(x, a[1], toInt(a[2])), W),
  TTL: cmd('key', 2, first, 'O(1)', (x, a) => {
    const e = x.peek(a[1], false)
    x.note(!e ? '-2 means the key does not exist.' : e.expireAt === null ? '-1 means the key exists and never expires.' : 'The seconds left before the key expires.')
    return int(!e ? -2 : e.expireAt === null ? -1 : Math.round((e.expireAt - x.now) / 1000))
  }),
  PERSIST: cmd('key', 2, first, 'O(1)', (x, a) => {
    const e = x.find(a[1])
    if (!e || e.expireAt === null) return int(0)
    x.store(a[1], { ...e, expireAt: null, size: entrySize(a[1], e.type, e.value, null) })
    return int(1)
  }, W),
  OBJECT: cmd('key', 3, (a) => [a[2]], 'O(1)', (x, a) => {
    const what = a[1].toUpperCase()
    const e = x.peek(a[2], false)
    if (what !== 'FREQ' && what !== 'IDLETIME') fail(`ERR unknown subcommand '${a[1]}'. This simulator knows OBJECT FREQ and OBJECT IDLETIME.`)
    if (!e) return NIL
    const lfu = x.config.policy.endsWith('lfu')
    if (what === 'FREQ' && !lfu) fail('ERR An LFU maxmemory policy is not selected, access frequency not tracked. Please note that when switching between policies at runtime LRU and LFU data will take some time to adjust.')
    if (what === 'IDLETIME' && lfu) fail('ERR An LFU maxmemory policy is selected, idle time not tracked. Please note that when switching between policies at runtime LRU and LFU data will take some time to adjust.')
    return int(what === 'FREQ' ? decayedFreq(e, x.now) : Math.floor((x.now - e.at) / 1000))
  }),
  MEMORY: cmd('key', 3, (a) => [a[2]], 'O(N), N = samples', (x, a) => {
    if (a[1].toUpperCase() !== 'USAGE') fail(`ERR unknown subcommand '${a[1]}'. This simulator knows MEMORY USAGE.`)
    const e = x.peek(a[2], false)
    return e ? int(e.size) : NIL
  }),
  // Hashes
  HSET: cmd('hash', -4, first, 'O(1) for each field', (x, a) => {
    if (a.length % 2) fail("ERR wrong number of arguments for 'hset' command")
    const hash = new Map(x.write(a[1], 'hash')?.value)
    const before = hash.size
    for (const [f, v] of pairs(a.slice(2))) hash.set(f, v)
    x.put(a[1], 'hash', hash)
    return int(hash.size - before)
  }, G),
  HGET: cmd('hash', 3, first, 'O(1)', (x, a) => bulkOrNil(x.read(a[1], 'hash')?.value.get(a[2]))),
  HMGET: cmd('hash', -3, first, 'O(N), N = fields to read', (x, a) => { const h = x.read(a[1], 'hash')?.value; return array(a.slice(2).map((f) => bulkOrNil(h?.get(f)))) }),
  HGETALL: cmd('hash', 2, first, 'O(N), N = size of the hash', (x, a) => array([...(x.read(a[1], 'hash')?.value ?? [])].flat().map(bulk))),
  HINCRBY: cmd('hash', 4, first, 'O(1)', (x, a) => {
    const by = toBigInt(a[3])
    const hash = new Map(x.write(a[1], 'hash')?.value)
    const text = hash.get(a[2]) ?? '0'
    if (!/^(0|-?[1-9]\d*)$/.test(text)) fail('ERR hash value is not an integer')
    const after = BigInt(text) + by
    if (after > INT64_MAX || after < INT64_MIN) fail('ERR increment or decrement would overflow')
    hash.set(a[2], String(after))
    x.put(a[1], 'hash', hash)
    return int(after)
  }, G),
  HDEL: cmd('hash', -3, first, 'O(N), N = fields to remove', (x, a) => {
    const e = x.write(a[1], 'hash')
    if (!e) return int(0)
    const hash = new Map(e.value)
    const n = new Set(a.slice(2)).size && a.slice(2).filter((f) => hash.delete(f)).length
    if (n) x.put(a[1], 'hash', hash)
    return int(n)
  }, W),
  HLEN: cmd('hash', 2, first, 'O(1)', (x, a) => int(x.read(a[1], 'hash')?.value.size ?? 0)),
  // Lists
  LPUSH: cmd('list', -3, first, 'O(1) for each element', (x, a) => push(x, a, true), G),
  RPUSH: cmd('list', -3, first, 'O(1) for each element', (x, a) => push(x, a, false), G),
  LPOP: cmd('list', -2, first, 'O(N), N = elements returned', (x, a) => { if (a.length > 3) fail("ERR wrong number of arguments for 'lpop' command"); return pop(x, a, true) }, W),
  RPOP: cmd('list', -2, first, 'O(N), N = elements returned', (x, a) => { if (a.length > 3) fail("ERR wrong number of arguments for 'rpop' command"); return pop(x, a, false) }, W),
  LRANGE: cmd('list', 4, first, 'O(S+N), S = distance to the start, N = elements returned', (x, a) => { const l = x.read(a[1], 'list')?.value ?? []; return array(l.slice(...range(a[2], a[3], l.length)).map(bulk)) }),
  LLEN: cmd('list', 2, first, 'O(1)', (x, a) => int(x.read(a[1], 'list')?.value.length ?? 0)),
  // Sets
  SADD: cmd('set', -3, first, 'O(1) for each member', (x, a) => {
    const old = x.write(a[1], 'set')?.value ?? new Set()
    const next = new Set([...old, ...a.slice(2)])
    if (next.size > old.size) x.put(a[1], 'set', next)
    return int(next.size - old.size)
  }, G),
  SREM: cmd('set', -3, first, 'O(N), N = members to remove', (x, a) => {
    const e = x.write(a[1], 'set')
    if (!e) return int(0)
    const next = new Set(e.value)
    const n = a.slice(2).filter((m) => next.delete(m)).length
    if (n) x.put(a[1], 'set', next)
    return int(n)
  }, W),
  SMEMBERS: cmd('set', 2, first, 'O(N), N = size of the set', (x, a) => array([...(x.read(a[1], 'set')?.value ?? [])].map(bulk))),
  SISMEMBER: cmd('set', 3, first, 'O(1)', (x, a) => int(x.read(a[1], 'set')?.value.has(a[2]) ? 1 : 0)),
  SCARD: cmd('set', 2, first, 'O(1)', (x, a) => int(x.read(a[1], 'set')?.value.size ?? 0)),
  SINTER: cmd('set', -2, rest, 'O(N*M), N = smallest set, M = number of sets', (x, a) => combine(x, a.slice(1), (sets, m) => sets.every((s) => s.has(m)))),
  SUNION: cmd('set', -2, rest, 'O(N), N = members in all the sets', (x, a) => combine(x, a.slice(1), () => true)),
  SDIFF: cmd('set', -2, rest, 'O(N), N = members in all the sets', (x, a) => combine(x, a.slice(1), (sets, m) => sets[0].has(m) && !sets.slice(1).some((s) => s.has(m)))),
  // Sorted sets
  ZADD: cmd('zset', -4, first, 'O(log N) for each member', (x, a) => {
    if (a.length % 2) fail(SYNTAX)
    const add = pairs(a.slice(2)).map(([s, m]) => [m, toScore(s)])
    const zset = new Map(x.write(a[1], 'zset')?.value)
    const before = zset.size
    for (const [m, s] of add) zset.set(m, s)
    x.put(a[1], 'zset', zset)
    return int(zset.size - before)
  }, G),
  ZINCRBY: cmd('zset', 4, first, 'O(log N)', (x, a) => {
    const by = toScore(a[2])
    const zset = new Map(x.write(a[1], 'zset')?.value)
    const score = (zset.get(a[3]) ?? 0) + by
    if (Number.isNaN(score)) fail('ERR resulting score is not a number (NaN)')
    zset.set(a[3], score)
    x.put(a[1], 'zset', zset)
    return bulk(scoreText(score))
  }, G),
  ZRANGE: cmd('zset', -4, first, 'O(log N + M), M = members returned', (x, a) => zrange(x, a)),
  ZREVRANGE: cmd('zset', -4, first, 'O(log N + M), M = members returned', (x, a) => zrange(x, a, true)),
  ZSCORE: cmd('zset', 3, first, 'O(1)', (x, a) => { const s = x.read(a[1], 'zset')?.value.get(a[2]); return s === undefined ? NIL : bulk(scoreText(s)) }),
  ZRANK: cmd('zset', 3, first, 'O(log N)', (x, a) => rank(x, a, false)),
  ZREVRANK: cmd('zset', 3, first, 'O(log N)', (x, a) => rank(x, a, true)),
  ZREM: cmd('zset', -3, first, 'O(M log N), M = members to remove', (x, a) => {
    const e = x.write(a[1], 'zset')
    if (!e) return int(0)
    const zset = new Map(e.value)
    const n = a.slice(2).filter((m) => zset.delete(m)).length
    if (n) x.put(a[1], 'zset', zset)
    return int(n)
  }, W),
  ZCARD: cmd('zset', 2, first, 'O(1)', (x, a) => int(x.read(a[1], 'zset')?.value.size ?? 0)),
}

/**
 * Splits a command line into words, as redis-cli does: spaces separate, "double" or 'single' quotes
 * keep spaces. Returns null when a quote is not closed.
 */
export function splitLine(line) {
  const words = []
  let i = 0
  while (i < line.length) {
    if (/\s/.test(line[i])) { i++; continue }
    let word = ''
    if (line[i] === '"' || line[i] === "'") {
      const quote = line[i++]
      while (i < line.length && line[i] !== quote) {
        if (quote === '"' && line[i] === '\\' && i + 1 < line.length) i++
        word += line[i++]
      }
      if (line[i++] !== quote) return null
      if (i < line.length && !/\s/.test(line[i])) return null
    } else while (i < line.length && !/\s/.test(line[i])) word += line[i++]
    words.push(word)
  }
  return words
}

/** A reply the way redis-cli prints it. */
export function replyLines(reply, indent = '') {
  if (reply.t === 'ok') return ['OK']
  if (reply.t === 'nil') return ['(nil)']
  if (reply.t === 'int') return [`(integer) ${reply.v}`]
  if (reply.t === 'bulk') return [JSON.stringify(reply.v)]
  if (reply.t === 'error') return [`(error) ${reply.v}`]
  if (reply.t !== 'array') return [reply.v]
  if (!reply.v.length) return ['(empty array)']
  return reply.v.flatMap((item, i) => replyLines(item).map((line) => `${indent}${i + 1}) ${line}`))
}

/** Bytes a command takes on the replication stream, in the Redis protocol. */
const streamBytes = (args) => args.reduce((n, a) => { const len = byteLength(a); return n + len + String(len).length + 5 }, String(args.length).length + 3)

/** Evicts keys until the server is at or under maxmemory. Returns the victims; `full` is set on the array when it could not get there. */
export function makeRoom(c, master) {
  const victims = []
  const { maxmemory } = c.config
  if (!maxmemory) return victims
  if ((c.spaces.get(master.id) ?? master).used <= maxmemory) return victims
  const space = spaceOf(c, master)
  while (space.used > maxmemory) {
    const pick = pickVictim(space, c.config, c.clock, c.random)
    if (!pick) {
      victims.full = true
      break
    }
    const entry = space.get(pick.key)
    victims.push({ key: pick.key, entry, sampled: pick.sampled.length })
    space.delete(pick.key)
    c.stats.evicted++
    propagate(c, master, streamBytes(['DEL', pick.key]))
  }
  return victims
}

/** A fresh entry, as if it had just been created and used. */
export const makeEntry = (c, key, type, value, expireAt = null) => {
  const seq = ++c.seq
  return { type, value, expireAt, size: entrySize(key, type, value, expireAt), at: c.clock, seq, changedSeq: seq, freq: LFU_INIT, freqAt: c.clock }
}

/** The entry after one more use. */
export const touched = (c, entry) => ({ ...entry, at: c.clock, seq: ++c.seq, freq: bumpFreq(decayedFreq(entry, c.clock), c.random), freqAt: c.clock })

/** Deletes a key whose time is up, and tells replicas and the AOF with a DEL. */
export function dropExpired(c, master, space, key) {
  space.delete(key)
  c.stats.expired++
  propagate(c, master, streamBytes(['DEL', key]))
}

/**
 * Runs one command on a master that owns its keys. Redis first frees memory if it is over the
 * limit, then runs the command. Returns { reply, evicted, expired: [key], notes, changedKeys }.
 */
export function execOn(c, master, args) {
  const spec = COMMANDS[args[0].toUpperCase()]
  const evicted = makeRoom(c, master)
  const out = { reply: null, evicted: [...evicted], expired: [], notes: [], changedKeys: [] }
  if (evicted.full && spec.grows) {
    out.reply = errorReply("OOM command not allowed when used memory > 'maxmemory'.")
    out.full = true
    return out
  }
  const space = spaceOf(c, master)
  const changed = new Set()
  const find = (key) => {
    const entry = space.get(key)
    if (!entry || !isExpired(entry, c.clock)) return entry
    dropExpired(c, master, space, key)
    out.expired.push(key)
    return undefined
  }
  const access = (key) => {
    const entry = find(key)
    if (!entry) return undefined
    const next = touched(c, entry)
    space.set(key, next)
    return next
  }
  const typed = (entry, type) => (entry && entry.type !== type ? fail('WRONGTYPE Operation against a key holding the wrong kind of value') : entry)
  const counted = (entry) => { c.stats[entry ? 'hits' : 'misses']++; return entry }
  const x = {
    now: c.clock,
    config: c.config,
    find,
    /** For reading: counts a hit or a miss. `peek` does so for any type, and with marks=false leaves the key's LRU and LFU data alone. */
    peek: (key, marks = true) => counted(marks ? access(key) : find(key)),
    read: (key, type) => typed(counted(access(key)), type),
    /** For changing: the current entry, or undefined, without counting. */
    write: (key, type) => typed(access(key), type),
    store: (key, entry) => { space.set(key, entry); changed.add(key) },
    /** Creates or replaces a value. Without expireAt the key keeps its time to live. An empty collection is removed. */
    put(key, type, value, expireAt) {
      const old = space.get(key)
      if (type !== 'string' && (value.size ?? value.length) === 0) { x.remove(key); return }
      const keptExpiry = expireAt === undefined ? old?.expireAt ?? null : expireAt
      const entry = makeEntry(c, key, type, value, keptExpiry)
      if (old && old.type === type) Object.assign(entry, { freq: old.freq, freqAt: old.freqAt })
      space.set(key, entry)
      changed.add(key)
    },
    remove: (key) => { changed.add(key); return space.delete(key) },
    note: (text) => out.notes.push(text),
  }
  try {
    out.reply = spec.run(x, args)
  } catch (error) {
    if (!(error instanceof RedisError)) throw error
    out.reply = errorReply(error.message)
  }
  if (changed.size) propagate(c, master, streamBytes(args), changed.size)
  out.changedKeys = [...changed]
  return out
}

