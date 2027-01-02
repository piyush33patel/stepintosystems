// Many keys at once, and letting time pass: bulk writes, and timed runs in which an application uses
// Redis as a cache while keys expire, snapshots are taken and failed masters are replaced.

import { NODE_TIMEOUT_MS, SAVE_POINTS, begin, checkFailures, clusterStatus, contentOf, findNode, finish, fsyncNode, masterOf, propagate, saveNode, spaceOf, totals } from './cluster.js'
import { dropExpired, makeEntry, makeRoom, touched } from './commands.js'
import { keySlot } from './slots.js'
import { isExpired } from './store.js'

export const RUN_DURATIONS = [1, 10, 60, 600]
export const MAX_RUN_SECONDS = 3600
export const MAX_FILL = 5000
export const MAX_KEYS = 20_000
export const MAX_VALUE_BYTES = 10_000
export const MAX_TTL_SECONDS = 86_400
export const MAX_RATE = 200
export const MAX_ITEMS = 5000
export const POPULARITY = { skewed: 'A few pages get most requests', even: 'Every page equally often' }
export const DEFAULT_TRAFFIC = { rate: 0, items: 1000, popularity: 'skewed', valueSize: 1024, ttl: 0 }
export const ITEM_PREFIX = 'page:'

const TICK_MS = 100 // Redis looks for expired keys ten times a second (hz 10)
const EXPIRE_SAMPLE = 20
const EXPIRE_STALE = 0.1 // it goes on while more than a tenth of the sample had expired
const EXPIRE_ROUNDS = 200
const SAMPLES = 20

const whole = (n, min, max) => Number.isInteger(n) && n >= min && n <= max
const values = new Map() // one shared string per size, so thousands of values cost nothing
function valueOf(size) {
  if (!values.has(size)) values.set(size, 'x'.repeat(size))
  return values.get(size)
}
const bytesFor = (key, size) => key.length + size + 30

const shardOf = (c, key) => (c.mode === 'single' ? c.shards[0].id : c.slots[keySlot(key)])

/** Writes prefix1, prefix2, … carrying on from the last time this prefix was used. */
export function fill(state, { prefix, count, valueSize, ttl }) {
  if (!prefix) return { ok: false, error: 'Give the keys a prefix, such as session:.' }
  if (/\s/.test(prefix)) return { ok: false, error: 'The prefix cannot contain spaces.' }
  if (!whole(count, 1, MAX_FILL)) return { ok: false, error: `Write 1 to ${MAX_FILL.toLocaleString('en-US')} keys at a time.` }
  if (!whole(valueSize, 1, MAX_VALUE_BYTES)) return { ok: false, error: `Values can be 1 to ${MAX_VALUE_BYTES.toLocaleString('en-US')} bytes.` }
  if (!whole(ttl, 0, MAX_TTL_SECONDS)) return { ok: false, error: `The time to live must be 0 (none) to ${MAX_TTL_SECONDS.toLocaleString('en-US')} seconds.` }
  if (totals(state).keys + count > MAX_KEYS) return { ok: false, error: `This simulator holds at most ${MAX_KEYS.toLocaleString('en-US')} keys.` }
  const status = clusterStatus(state)
  if (!status.ok) return { ok: false, error: 'CLUSTERDOWN The cluster is down, so nothing can be written.' }

  const c = begin(state)
  const from = (state.loaded[prefix] ?? 0) + 1
  const shards = Object.fromEntries(c.shards.map((s) => [s.id, { written: 0, evicted: 0, refused: 0, unreachable: 0 }]))
  const evictedOwn = { count: 0, old: 0 }
  for (let n = from; n < from + count; n++) {
    const key = `${prefix}${n}`
    const id = shardOf(c, key)
    const master = masterOf(c, id)
    if (!master.up) { shards[id].unreachable++; continue }
    const victims = makeRoom(c, master)
    shards[id].evicted += victims.length
    for (const v of victims) {
      const own = v.key.startsWith(prefix) && Number(v.key.slice(prefix.length)) >= from
      evictedOwn[own ? 'count' : 'old']++
    }
    if (victims.full) { shards[id].refused++; continue }
    spaceOf(c, master).set(key, makeEntry(c, key, 'string', valueOf(valueSize), ttl ? c.clock + ttl * 1000 : null))
    propagate(c, master, bytesFor(key, valueSize))
    shards[id].written++
  }
  c.loaded = { ...state.loaded, [prefix]: from + count - 1 }
  const sum = (field) => Object.values(shards).reduce((s, x) => s + x[field], 0)
  return { ok: true, state: finish(c), prefix, from, to: from + count - 1, count, valueSize, ttl, shards, written: sum('written'), evicted: sum('evicted'), evictedOld: evictedOwn.old, refused: sum('refused'), unreachable: sum('unreachable') }
}

/** Changes the traffic of timed runs. */
export function setTraffic(state, change) {
  const t = { ...DEFAULT_TRAFFIC, ...state.traffic, ...change }
  if (!whole(t.rate, 0, MAX_RATE)) return { ok: false, error: `Send 0 to ${MAX_RATE} requests per second.` }
  if (!whole(t.items, 1, MAX_ITEMS)) return { ok: false, error: `There can be 1 to ${MAX_ITEMS.toLocaleString('en-US')} pages.` }
  if (!whole(t.valueSize, 1, MAX_VALUE_BYTES)) return { ok: false, error: `Pages can be 1 to ${MAX_VALUE_BYTES.toLocaleString('en-US')} bytes.` }
  if (!whole(t.ttl, 0, MAX_TTL_SECONDS)) return { ok: false, error: `The time to live must be 0 (none) to ${MAX_TTL_SECONDS.toLocaleString('en-US')} seconds.` }
  if (!Object.hasOwn(POPULARITY, t.popularity)) return { ok: false, error: 'Unknown popularity.' }
  return { ok: true, state: { ...state, traffic: t } }
}

/** Picks page numbers from 1 to n. Skewed is Zipf's law: page k is asked for in proportion to 1/k. */
function picker(n, popularity, random) {
  if (popularity === 'even') return () => 1 + Math.floor(random() * n)
  const upTo = new Float64Array(n)
  let sum = 0
  for (let k = 1; k <= n; k++) upTo[k - 1] = sum += 1 / k
  return () => {
    const r = random() * sum
    let low = 0
    let high = n - 1
    while (low < high) {
      const mid = (low + high) >> 1
      if (upTo[mid] < r) low = mid + 1
      else high = mid
    }
    return low + 1
  }
}

/**
 * One round of Redis's background expiry on a master: look at 20 random keys that have a time to
 * live, delete the expired ones, and go again while many of them were. Returns how many it deleted.
 */
export function expireCycle(c, master) {
  const space = spaceOf(c, master)
  const pool = space.pool('volatile')
  let deleted = 0
  for (let round = 0; round < EXPIRE_ROUNDS && pool.keys.length; round++) {
    const sample = pool.sample(EXPIRE_SAMPLE, c.random)
    const expired = sample.filter((key) => isExpired(space.get(key), c.clock))
    for (const key of expired) dropExpired(c, master, space, key)
    deleted += expired.length
    if (expired.length <= sample.length * EXPIRE_STALE) break
  }
  return deleted
}

/** Keys whose time is up but which are still in memory, on the masters. */
export function staleKeys(state) {
  let n = 0
  for (const s of state.shards) for (const entry of findNode(state, s.master).data.values()) if (isExpired(entry, state.clock)) n++
  return n
}

/**
 * Lets `seconds` pass. With `requests` on, the application reads pages through the cache: GET, and
 * on a miss it reads its database and stores the page with SET.
 */
export function runFor(state, seconds, { requests = true } = {}) {
  if (!whole(seconds, 1, MAX_RUN_SECONDS)) return { ok: false, error: `Run for 1 to ${MAX_RUN_SECONDS} seconds.` }
  const c = begin(state)
  const traffic = requests && state.traffic?.rate > 0 ? state.traffic : null
  const end = c.clock + seconds * 1000
  const next = traffic && picker(traffic.items, traffic.popularity, c.random)
  const pages = [] // page number -> { key, slot }, filled as pages are asked for
  const totalsRun = { requests: 0, hits: 0, misses: 0, notStored: 0, unreachable: 0, down: 0, evicted: 0, onAccess: 0, inBackground: 0 }
  const shards = Object.fromEntries(c.shards.map((s) => [s.id, { requests: 0, hits: 0, evicted: 0 }]))
  const events = []
  const reported = new Set(c.shards.filter((s) => { const m = findNode(c, s.master); return !m.up && c.clock - m.downAt >= NODE_TIMEOUT_MS }).map((s) => s.id))
  const points = []
  let part = { hits: 0, requests: 0 }
  const ticks = (seconds * 1000) / TICK_MS
  const partTicks = Math.max(1, Math.round(ticks / SAMPLES))
  let due = 0

  function request() {
    const n = next()
    const page = (pages[n] ??= { key: `${ITEM_PREFIX}${n}`, slot: c.mode === 'single' ? null : keySlot(`${ITEM_PREFIX}${n}`) })
    const id = page.slot === null ? c.shards[0].id : c.slots[page.slot]
    const master = masterOf(c, id)
    totalsRun.requests++
    part.requests++
    shards[id].requests++
    if (!master.up) { totalsRun.unreachable++; return }
    const space = spaceOf(c, master)
    const entry = space.get(page.key)
    if (entry && !isExpired(entry, c.clock)) {
      space.set(page.key, touched(c, entry))
      totalsRun.hits++
      part.hits++
      shards[id].hits++
      c.stats.hits++
      return
    }
    if (entry) {
      dropExpired(c, master, space, page.key)
      totalsRun.onAccess++
    }
    totalsRun.misses++
    c.stats.misses++
    const victims = makeRoom(c, master)
    totalsRun.evicted += victims.length
    shards[id].evicted += victims.length
    if (victims.full) { totalsRun.notStored++; return }
    space.set(page.key, makeEntry(c, page.key, 'string', valueOf(traffic.valueSize), traffic.ttl ? c.clock + traffic.ttl * 1000 : null))
    propagate(c, master, bytesFor(page.key, traffic.valueSize))
  }

  for (let i = 1; i <= ticks; i++) {
    c.clock += TICK_MS
    for (const e of checkFailures(c, reported)) events.push(e)
    for (const s of c.shards) {
      const master = findNode(c, s.master)
      if (master.up) totalsRun.inBackground += expireCycle(c, master)
    }
    if (traffic) {
      due += (traffic.rate * TICK_MS) / 1000
      const n = Math.floor(due + 1e-9)
      due -= n
      if (!clusterStatus(c).ok) {
        totalsRun.requests += n
        totalsRun.down += n
        part.requests += n
      } else for (let k = 0; k < n; k++) request()
      if (i % partTicks === 0) {
        if (part.requests) points.push({ t: (i * TICK_MS) / 1000, value: (100 * part.hits) / part.requests })
        part = { hits: 0, requests: 0 }
      }
    }
    if (c.config.save) {
      for (const node of c.nodes) {
        if (!node.up) continue
        const point = SAVE_POINTS.find(([s, changes]) => node.dirty >= changes && c.clock - node.lastSave >= s * 1000)
        if (!point) continue
        events.push({ kind: 'save', at: c.clock, node: node.id, seconds: point[0], changes: point[1], dirty: node.dirty })
        saveNode(node, c.clock, contentOf(c, node))
      }
    }
    // appendfsync no: the operating system flushes about every 30 s. Only the last flush of a run matters.
    if (c.config.aof && c.config.appendfsync === 'no' && c.clock % 30_000 === 0 && end - c.clock < 30_000) {
      for (const node of c.nodes) if (node.up && node.unsynced > 0) fsyncNode(node, c.clock, contentOf(c, node))
    }
  }
  const next_ = finish(c, { fsync: c.config.appendfsync === 'everysec' })
  return { ok: true, state: next_, seconds, start: state.clock, traffic, ...totalsRun, shards, events, points, stale: staleKeys(next_), keysBefore: totals(state).keys, keysAfter: totals(next_).keys }
}
