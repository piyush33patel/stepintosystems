// One server's keyspace: entries, their size, expiry, and choosing keys to evict.
//
// Entry = { type, value, expireAt, size, at, seq, changedSeq, freq, freqAt }
//   expireAt    clock time in ms, or null for no expiry
//   at, seq     when it was last used: clock time, and a counter that orders uses at the same time
//   changedSeq  the same counter, at the last write (for the lrm policies)
//   freq        the 8-bit LFU counter; freqAt is when it was last decayed
// Entries are never changed in place, so saved states and snapshots can share them.

const encoder = new TextEncoder()
export const byteLength = (text) => encoder.encode(text).length

/** Redis 7.2 on 64 bits reports 56 bytes for SET foo bar: about 50 bytes on top of the key and value. */
export const KEY_OVERHEAD = 50
export const EXPIRE_OVERHEAD = 16
const ELEMENT_OVERHEAD = 16

export const EVICTION_POLICIES = [
  'noeviction', 'allkeys-lru', 'allkeys-lfu', 'allkeys-lrm', 'allkeys-random',
  'volatile-lru', 'volatile-lfu', 'volatile-lrm', 'volatile-random', 'volatile-ttl',
]
export const LFU_INIT = 5
export const LFU_LOG_FACTOR = 10
const LFU_DECAY_MS = 60_000

function valueSize(type, value) {
  if (type === 'string') return byteLength(value)
  let size = 0
  if (type === 'list' || type === 'set') for (const v of value) size += byteLength(v) + ELEMENT_OVERHEAD
  else if (type === 'hash') for (const [f, v] of value) size += byteLength(f) + byteLength(v) + ELEMENT_OVERHEAD
  else for (const [member] of value) size += byteLength(member) + 8 + ELEMENT_OVERHEAD
  return size
}

export const entrySize = (key, type, value, expireAt) => KEY_OVERHEAD + byteLength(key) + valueSize(type, value) + (expireAt === null ? 0 : EXPIRE_OVERHEAD)
export const isExpired = (entry, now) => entry.expireAt !== null && entry.expireAt <= now

/** The LFU counter after decay: it drops by one for every minute since it was last looked at. */
export const decayedFreq = (entry, now) => Math.max(0, entry.freq - Math.floor((now - entry.freqAt) / LFU_DECAY_MS))

/** One access in LFU terms: the higher the counter, the less likely it is to go up. */
export function bumpFreq(freq, random) {
  if (freq >= 255) return 255
  return random() < 1 / (Math.max(0, freq - LFU_INIT) * LFU_LOG_FACTOR + 1) ? freq + 1 : freq
}

/** A list that can add, remove and pick at random in constant time. */
class Pool {
  constructor(keys) {
    this.keys = keys
    this.index = new Map(keys.map((k, i) => [k, i]))
  }
  add(key) {
    if (this.index.has(key)) return
    this.index.set(key, this.keys.length)
    this.keys.push(key)
  }
  remove(key) {
    const i = this.index.get(key)
    if (i === undefined) return
    const last = this.keys.pop()
    if (last !== key) {
      this.keys[i] = last
      this.index.set(last, i)
    }
    this.index.delete(key)
  }
  /** Up to n different keys: all of them when there are no more than n. */
  sample(n, random) {
    if (this.keys.length <= n) return this.keys.slice()
    const picked = new Set()
    while (picked.size < n) picked.add(this.keys[Math.floor(random() * this.keys.length)])
    return [...picked]
  }
}

/** A working copy of one server's keys, changed in place during an operation and then saved in the new state. */
export class Keyspace {
  constructor({ data, used }) {
    this.data = new Map(data)
    this.used = used
    this.pools = null // built when first needed: { all, volatile }
  }
  pool(which) {
    if (!this.pools) {
      const all = [...this.data.keys()]
      this.pools = { all: new Pool(all), volatile: new Pool(all.filter((k) => this.data.get(k).expireAt !== null)) }
    }
    return this.pools[which]
  }
  get(key) {
    return this.data.get(key)
  }
  set(key, entry) {
    this.used += entry.size - (this.data.get(key)?.size ?? 0)
    this.data.set(key, entry)
    if (!this.pools) return
    this.pools.all.add(key)
    if (entry.expireAt === null) this.pools.volatile.remove(key)
    else this.pools.volatile.add(key)
  }
  delete(key) {
    const entry = this.data.get(key)
    if (!entry) return false
    this.used -= entry.size
    this.data.delete(key)
    this.pools?.all.remove(key)
    this.pools?.volatile.remove(key)
    return true
  }
}

/** How much a policy wants to evict an entry: the highest score among the sampled keys goes. */
function evictionScore(policy, entry, now) {
  if (policy.endsWith('lru')) return -entry.seq
  if (policy.endsWith('lrm')) return -entry.changedSeq
  if (policy.endsWith('lfu')) return 255 - decayedFreq(entry, now)
  return -entry.expireAt // volatile-ttl: nearest expiry first
}

/**
 * Picks the next key to evict, or null when the policy allows none. Like Redis, it looks at a few
 * random keys (maxmemory-samples) instead of sorting them all. Returns { key, sampled: [key] }.
 */
export function pickVictim(space, { policy, samples }, now, random) {
  if (policy === 'noeviction') return null
  const pool = space.pool(policy.startsWith('allkeys') ? 'all' : 'volatile')
  if (pool.keys.length === 0) return null
  if (policy.endsWith('random')) {
    const [key] = pool.sample(1, random)
    return { key, sampled: [key] }
  }
  const sampled = pool.sample(samples, random)
  let key = sampled[0]
  let best = -Infinity
  for (const k of sampled) {
    const score = evictionScore(policy, space.get(k), now)
    if (score > best) {
      best = score
      key = k
    }
  }
  return { key, sampled }
}
