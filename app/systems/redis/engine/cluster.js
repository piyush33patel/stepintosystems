// The servers: one Redis server, or a Redis Cluster of shards. Creating them, replication, disk
// persistence, crashes, failover and moving hash slots. Pure data, no DOM or React.
//
// Nothing is changed in place from the outside: every operation takes a state and returns
// { ok, state, ... } with a new one, or { ok: false, error }. Inside an operation, begin() makes a
// working copy that helpers may change, and finish() turns it into the new state.
//
// state = {
//   mode:    'single' | 'cluster',
//   nodes:   [Node], shards: [{ id, master: nodeId }], slots: [shardId per slot] (cluster only),
//   config:  { maxmemory (bytes, 0 = no limit), policy, samples, save, aof, appendfsync },
//   traffic: settings for timed runs, see load.js
//   client:  what the command line's client knows, see client.js
//   stats:   { hits, misses, expired, evicted },
//   clock:   simulated ms since the start, seq: a counter that orders key uses, rng: random state,
// }
// Node = { id, shard, up, downAt, data: Map, used, offset, history, oldHistory, linked, synced,
//          dirty, lastSave, rdb: Snapshot | null, aof: Snapshot | null, unsynced, atCrash }
//   offset     bytes of the replication stream it has written (master) or received (replica)
//   history    the replication id: offsets can only be compared within one history
//   linked     whether a replica's connection to its master works
//   synced     false for a replica that restarted and has not copied its master since: it cannot take over
//   dirty      changes since the last RDB snapshot; unsynced: changes not yet fsynced to the AOF
// Snapshot = { data, used, at, offset, history }: what is on disk. Entries are never changed, so a
// snapshot can share them with memory, as a forked Redis child shares memory pages.

import { rebalanceSlots, allocateSlots, slotRanges } from './slots.js'
import { EVICTION_POLICIES, Keyspace, isExpired } from './store.js'

export const CLUSTER_MASTERS = [3, 4, 5, 6]
export const MAX_REPLICAS = 2
export const MAX_MASTERS = 6
export const MAX_SAMPLES = 64
export const MAX_MEMORY_KB = 100_000
export const FSYNC_MODES = ['always', 'everysec', 'no']
/** Default save points: [seconds, changes]. */
export const SAVE_POINTS = [[3600, 1], [300, 100], [60, 10_000]]
export const NODE_TIMEOUT_MS = 15_000
export const BACKLOG_BYTES = 1024 * 1024
export const DEFAULT_CONFIG = { maxmemory: 0, policy: 'noeviction', samples: 5, save: true, aof: false, appendfsync: 'everysec' }

const EMPTY = Object.freeze({ data: new Map(), used: 0 })

// ---------------------------------------------------------------------------
// Working copies
// ---------------------------------------------------------------------------

export function begin(state) {
  const c = {
    ...state,
    nodes: state.nodes.map((n) => ({ ...n })),
    shards: state.shards.map((s) => ({ ...s })),
    stats: { ...state.stats },
    spaces: new Map(), // node id -> Keyspace, for the nodes whose keys this operation touches
  }
  // mulberry32: repeatable, so the same clicks always give the same result.
  c.random = () => {
    c.rng = (c.rng + 0x6d2b79f5) | 0
    let t = Math.imul(c.rng ^ (c.rng >>> 15), 1 | c.rng)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return c
}

/** The keyspace of a node, as a working copy. */
export function spaceOf(c, node) {
  if (!c.spaces.has(node.id)) c.spaces.set(node.id, new Keyspace(node))
  return c.spaces.get(node.id)
}

export const findNode = (state, id) => state.nodes.find((n) => n.id === id)
export const findShard = (state, id) => state.shards.find((s) => s.id === id)
export const masterOf = (state, shardId) => findNode(state, findShard(state, shardId).master)
export const isMaster = (state, node) => findShard(state, node.shard).master === node.id
export const replicasOf = (state, shardId) => state.nodes.filter((n) => n.shard === shardId && !isMaster(state, n))
/** A shard's nodes, its master first. */
export const nodesOf = (state, shardId) => [masterOf(state, shardId), ...replicasOf(state, shardId)]
/** Replicas that get every write as it happens. */
const followers = (c, shardId) => replicasOf(c, shardId).filter((n) => n.up && n.linked)

/** A master changed its data: `bytes` go out on the replication stream, and count towards the save points and the AOF. */
export function propagate(c, master, bytes, changes = 1) {
  master.offset += bytes
  for (const n of [master, ...followers(c, master.shard)]) {
    n.offset = master.offset
    n.dirty += changes
    if (c.config.aof) n.unsynced += changes
  }
}

/** Ends an operation: puts the changed keys into the nodes and brings connected replicas along. */
export function finish(c, { fsync = false } = {}) {
  for (const [id, space] of c.spaces) {
    const node = findNode(c, id)
    node.data = space.data
    node.used = space.used
    if (!isMaster(c, node)) continue
    for (const r of followers(c, node.shard)) {
      r.data = node.data
      r.used = node.used
    }
  }
  if (c.config.aof && (fsync || c.config.appendfsync === 'always')) for (const n of c.nodes) if (n.up && n.unsynced > 0) fsyncNode(n, c.clock)
  const state = { ...c }
  delete state.spaces
  delete state.random
  return state
}

// ---------------------------------------------------------------------------
// Disk
// ---------------------------------------------------------------------------

const snapshot = (node, at, { data, used } = node) => ({ data, used, at, offset: node.offset, history: node.history })

export function fsyncNode(node, at, content) {
  node.aof = snapshot(node, at, content)
  node.unsynced = 0
}

export function saveNode(node, at, content) {
  node.rdb = snapshot(node, at, content)
  node.dirty = 0
  node.lastSave = at
}

/** What a node holds right now during a run, as a copy that later changes do not reach. */
export function contentOf(c, node) {
  const space = c.spaces.get(node.id) ?? (!isMaster(c, node) && node.linked ? c.spaces.get(findShard(c, node.shard).master) : undefined)
  return space ? { data: new Map(space.data), used: space.used } : { data: node.data, used: node.used }
}

/** BGSAVE on every running node. */
export function saveNow(state) {
  const c = begin(state)
  const saved = c.nodes.filter((n) => n.up)
  if (!saved.length) return { ok: false, error: 'No server is running.' }
  for (const n of saved) saveNode(n, c.clock)
  return { ok: true, state: finish(c), nodes: saved.map((n) => ({ id: n.id, keys: n.data.size })) }
}

/** Keys of `before` that are gone from `after`, or hold something else. Keys that had expired do not count. */
export function lostKeys(before, after, now) {
  const missing = []
  const changed = []
  for (const [key, entry] of before) {
    if (isExpired(entry, now)) continue
    const other = after.get(key)
    if (!other) missing.push(key)
    else if (other.value !== entry.value) changed.push(key)
  }
  return { missing, changed }
}

// ---------------------------------------------------------------------------
// Create and configure
// ---------------------------------------------------------------------------

const newNode = (id, shard, clock = 0, history = shard) => ({
  id, shard, up: true, downAt: null, ...EMPTY, offset: 0, history, oldHistory: null, linked: true, synced: true,
  dirty: 0, lastSave: clock, rdb: null, aof: null, unsynced: 0, atCrash: null,
})

function checkConfig(config) {
  const kb = config.maxmemory / 1024
  if (!Number.isFinite(kb) || kb < 0 || kb > MAX_MEMORY_KB) return `maxmemory must be from 0 (no limit) to ${MAX_MEMORY_KB.toLocaleString('en-US')} KB.`
  if (!EVICTION_POLICIES.includes(config.policy)) return `Unknown maxmemory-policy "${config.policy}".`
  if (!Number.isInteger(config.samples) || config.samples < 1 || config.samples > MAX_SAMPLES) return `maxmemory-samples must be a whole number from 1 to ${MAX_SAMPLES}.`
  if (!FSYNC_MODES.includes(config.appendfsync)) return `Unknown appendfsync "${config.appendfsync}".`
  return null
}

/** One master is a plain server; three or more are a Redis Cluster. Two cannot form a majority when one fails. */
export function createServer({ masters, replicas, ...config }) {
  if (masters !== 1 && !CLUSTER_MASTERS.includes(masters)) {
    return { ok: false, error: `Use 1 master for a single server, or ${CLUSTER_MASTERS[0]} to ${MAX_MASTERS} for a cluster. A cluster needs at least three masters.` }
  }
  if (!Number.isInteger(replicas) || replicas < 0 || replicas > MAX_REPLICAS) return { ok: false, error: `Pick 0 to ${MAX_REPLICAS} replicas per master.` }
  const settings = { ...DEFAULT_CONFIG, ...config }
  const error = checkConfig(settings)
  if (error) return { ok: false, error }

  const shards = Array.from({ length: masters }, (_, i) => ({ id: i + 1, master: i + 1 }))
  const nodes = []
  for (let r = 0; r <= replicas; r++) for (const s of shards) nodes.push(newNode(nodes.length + 1, s.id))
  const state = {
    mode: masters === 1 ? 'single' : 'cluster',
    nodes, shards,
    slots: masters === 1 ? null : allocateSlots(masters),
    config: settings,
    replicasPerMaster: replicas,
    traffic: null,
    client: { map: null, lastShard: null },
    stats: { hits: 0, misses: 0, expired: 0, evicted: 0 },
    loaded: {},
    nextHistory: masters + 1,
    clock: 0, seq: 0, rng: 7,
  }
  if (settings.aof) for (const n of nodes) fsyncNode(n, 0)
  return { ok: true, state }
}

/** Node 1 is 127.0.0.1:7001 in a cluster; a single server uses Redis's usual port 6379 and up. */
export const nodeName = (id) => `node-${id}`
export const address = (state, id) => `127.0.0.1:${state.mode === 'single' ? 6378 + id : 7000 + id}`

/** CONFIG SET on every node. evict(c, master) is called for each master, because a lower limit acts at once. */
export function configure(state, change, evict) {
  const config = { ...state.config, ...change }
  const error = checkConfig(config)
  if (error) return { ok: false, error }
  const changed = Object.keys(change).filter((k) => state.config[k] !== config[k])
  if (!changed.length) return { ok: false, error: 'These are already the settings.' }
  const c = begin(state)
  c.config = config
  const evicted = {}
  for (const s of c.shards) {
    const master = masterOf(c, s.id)
    if (master.up) evicted[s.id] = evict(c, master).length
  }
  const next = finish(c)
  // Turning the AOF on writes the whole dataset to a new file first. Turning it off drops the file's use.
  if (changed.includes('aof')) {
    for (const n of next.nodes) {
      if (!config.aof) n.aof = null
      else if (n.up) fsyncNode(n, next.clock)
      n.unsynced = 0
    }
  }
  return { ok: true, state: next, before: state.config, changed, evicted }
}

// ---------------------------------------------------------------------------
// Replication
// ---------------------------------------------------------------------------

/**
 * Brings a replica level with its master. It gets only the part of the stream it missed when it
 * shares the master's history and the gap still fits in the backlog, and a full copy otherwise.
 */
function resync(c, replica, master) {
  const sameHistory = replica.history === master.history
  // After a failover the new master still knows the old history, up to the point where it took over.
  const oldHistory = master.oldHistory?.id === replica.history && replica.offset <= master.oldHistory.until
  const missed = master.offset - replica.offset
  const partial = (sameHistory || oldHistory) && missed >= 0 && missed <= BACKLOG_BYTES
  const keysBefore = replica.data.size
  const reason = partial ? null : sameHistory || oldHistory ? 'backlog' : 'history'
  replica.data = master.data
  replica.used = master.used
  replica.offset = master.offset
  replica.history = master.history
  replica.oldHistory = master.oldHistory
  replica.linked = true
  replica.synced = true
  replica.dirty += partial && missed === 0 ? 0 : 1
  if (c.config.aof) fsyncNode(replica, c.clock)
  return { node: replica.id, master: master.id, kind: partial ? 'partial' : 'full', missed: partial ? missed : null, reason, keysBefore, keysAfter: master.data.size }
}

/** Cuts or restores the connection between a replica and its master. */
export function setLink(state, id, linked) {
  const c = begin(state)
  const node = findNode(c, id)
  if (!node || isMaster(c, node)) return { ok: false, error: `${nodeName(id)} is not a replica.` }
  if (!node.up) return { ok: false, error: `${nodeName(id)} is not running.` }
  if (node.linked === linked) return { ok: false, error: linked ? 'The link already works.' : 'The link is already cut.' }
  const master = masterOf(c, node.shard)
  node.linked = linked
  const sync = linked && master.up ? resync(c, node, master) : null
  return { ok: true, state: finish(c), node: id, master: master.id, linked, sync }
}

/** How far a replica is behind, in bytes of the stream; null when the two cannot be compared. */
export function replicaLag(state, node) {
  const master = masterOf(state, node.shard)
  return master.up && node.history === master.history ? master.offset - node.offset : null
}

// ---------------------------------------------------------------------------
// Crash, restart and failover
// ---------------------------------------------------------------------------

/** kill -9: memory is gone; only what reached the disk, or a replica, is left. */
export function crashNode(state, id) {
  const c = begin(state)
  const node = findNode(c, id)
  if (!node) return { ok: false, error: `There is no ${nodeName(id)}.` }
  if (!node.up) return { ok: false, error: `${nodeName(id)} is not running.` }
  const master = isMaster(c, node)
  node.atCrash = { data: node.data, used: node.used, offset: node.offset }
  const keys = node.data.size
  Object.assign(node, EMPTY, { up: false, downAt: c.clock })
  const behind = master ? replicasOf(c, node.shard).filter((r) => r.up).map((r) => ({ id: r.id, lost: lostKeys(node.atCrash.data, r.data, c.clock) })) : []
  return { ok: true, state: finish(c), node: id, shard: node.shard, master, keys, unsynced: node.unsynced, dirty: node.dirty, replicas: behind }
}

/**
 * Starts a crashed node. It loads the AOF when that is on, otherwise the RDB file. If it is still
 * the master, its replicas then copy it, whatever it came back with; if another node has taken over,
 * it becomes that node's replica.
 */
export function restartNode(state, id) {
  const c = begin(state)
  const node = findNode(c, id)
  if (!node) return { ok: false, error: `There is no ${nodeName(id)}.` }
  if (node.up) return { ok: false, error: `${nodeName(id)} is already running.` }
  const master = isMaster(c, node)
  const source = c.config.aof ? 'aof' : 'rdb'
  const file = node[source]
  const before = node.atCrash
  const downFor = c.clock - node.downAt
  Object.assign(node, { up: true, downAt: null, unsynced: 0, dirty: 0, lastSave: c.clock, atCrash: null, linked: true, synced: master })

  let expired = 0
  node.data = file?.data ?? EMPTY.data
  node.used = file?.used ?? 0
  node.offset = file?.offset ?? 0
  // An RDB file also holds the replication id and offset. An AOF does not, so a full copy is needed later.
  node.history = file && source === 'rdb' ? file.history : c.nextHistory++
  if (master) {
    const space = spaceOf(c, node)
    for (const [key, entry] of node.data) if (isExpired(entry, c.clock) && space.delete(key)) expired++
    node.data = space.data
    node.used = space.used
    c.spaces.delete(node.id)
    node.history = c.nextHistory++ // a master that starts again begins a new history
    node.oldHistory = null
  }
  const loaded = node.data.size
  const lost = master && before ? lostKeys(before.data, node.data, c.clock) : null
  const syncs = []
  if (master) for (const r of followers(c, node.shard)) syncs.push(resync(c, r, node))
  else if (masterOf(c, node.shard).up) syncs.push(resync(c, node, masterOf(c, node.shard)))
  return { ok: true, state: finish(c), node: id, shard: node.shard, master, source, file: file ? { at: file.at, keys: file.data.size } : null, loaded, expired, lost, syncs, downFor, currentMaster: findShard(c, node.shard).master }
}

/** Makes a replica the master of its shard, inside an operation. Returns what the move cost. */
function promote(c, shard, node) {
  const old = findNode(c, shard.master)
  const lost = old.atCrash ? lostKeys(old.atCrash.data, node.data, c.clock) : { missing: [], changed: [] }
  const behind = old.atCrash ? old.atCrash.offset - node.offset : 0
  shard.master = node.id
  node.oldHistory = { id: node.history, until: node.offset }
  node.history = c.nextHistory++
  node.linked = true
  node.synced = true
  const syncs = replicasOf(c, shard.id).filter((r) => r.up && r.id !== old.id).map((r) => resync(c, r, node))
  return { shard: shard.id, from: old.id, to: node.id, lost, behind, syncs }
}

/** REPLICAOF NO ONE, by hand, for a single server without Sentinel. */
export function promoteReplica(state, id) {
  const c = begin(state)
  const node = findNode(c, id)
  if (c.mode === 'cluster') return { ok: false, error: 'A cluster elects a new master by itself once the node timeout has passed.' }
  if (!node?.up || isMaster(c, node)) return { ok: false, error: `${nodeName(id)} is not a running replica.` }
  if (masterOf(c, node.shard).up) return { ok: false, error: 'The master is still running. Crash it first: two masters would accept different writes.' }
  const failover = promote(c, findShard(c, node.shard), node)
  c.client = { ...c.client, map: null }
  return { ok: true, state: finish(c), failover }
}

/** Masters that own slots: the ones whose votes count. */
const voters = (c) => {
  const owners = new Set(c.slots)
  return c.shards.filter((s) => owners.has(s.id)).map((s) => findNode(c, s.master))
}
const hasMajority = (c) => {
  const masters = voters(c)
  return masters.filter((m) => m.up).length > masters.length / 2
}

/**
 * Run as the clock moves: replaces masters that have been unreachable for the node timeout.
 * Returns what happened in this step: [{ kind: 'failover' | 'stuck', ... }]. Each stuck shard is
 * reported once per call chain through `reported`.
 */
export function checkFailures(c, reported) {
  if (c.mode === 'single') return []
  const events = []
  for (const shard of c.shards) {
    const master = findNode(c, shard.master)
    if (master.up || c.clock - master.downAt < NODE_TIMEOUT_MS) continue
    const candidates = replicasOf(c, shard.id).filter((n) => n.up && n.synced).sort((a, b) => b.offset - a.offset || a.id - b.id)
    const why = !hasMajority(c) ? 'majority' : candidates.length === 0 ? 'replica' : null
    if (why) {
      if (!reported.has(shard.id)) events.push({ kind: 'stuck', at: c.clock, shard: shard.id, node: master.id, why })
      reported.add(shard.id)
      continue
    }
    events.push({ kind: 'failover', at: c.clock, candidates: candidates.map((n) => ({ id: n.id, offset: n.offset })), ...promote(c, shard, candidates[0]) })
  }
  return events
}

/** Whether the cluster answers: { ok } or { ok: false, why, shards } with the shards whose slots nobody serves. */
export function clusterStatus(state) {
  if (state.mode === 'single') return { ok: true, shards: [] }
  const owners = new Set(state.slots)
  const uncovered = state.shards.filter((s) => {
    const master = findNode(state, s.master)
    return owners.has(s.id) && !master.up && state.clock - master.downAt >= NODE_TIMEOUT_MS
  }).map((s) => s.id)
  return uncovered.length ? { ok: false, why: hasMajority(state) ? 'coverage' : 'majority', shards: uncovered } : { ok: true, shards: [] }
}

// ---------------------------------------------------------------------------
// Growing the cluster
// ---------------------------------------------------------------------------

/** Adds a shard with a master and as many replicas as the others have. It owns no slots yet. */
export function addShard(state) {
  if (state.mode === 'single') return { ok: false, error: 'A single server cannot be grown into a cluster here. Start over with 3 or more masters.' }
  if (state.shards.length >= MAX_MASTERS) return { ok: false, error: `This simulator holds at most ${MAX_MASTERS} masters.` }
  const c = begin(state)
  const id = c.shards.length + 1
  const history = c.nextHistory++
  const added = Array.from({ length: c.replicasPerMaster + 1 }, (_, i) => newNode(c.nodes.length + 1 + i, id, c.clock, history))
  if (c.config.aof) for (const n of added) fsyncNode(n, c.clock)
  c.nodes.push(...added)
  c.shards.push({ id, master: added[0].id })
  return { ok: true, state: finish(c), shard: id, nodes: added.map((n) => n.id) }
}

/** Shares the slots out evenly again. Each moved slot takes its keys along. slotOf(key) gives a key's slot. */
export function reshard(state, slotOf) {
  if (state.mode === 'single') return { ok: false, error: 'A single server has no hash slots to move.' }
  const down = state.shards.filter((s) => !findNode(state, s.master).up)
  if (down.length) return { ok: false, error: `Slots cannot move while ${down.map((s) => `shard ${s.id}`).join(' and ')} has no running master.` }
  const { owners, moves } = rebalanceSlots(state.slots, state.shards.map((s) => s.id))
  if (!moves.length) return { ok: false, error: 'The slots are already shared out evenly. Add a master first.' }
  const c = begin(state)
  c.slots = owners
  const moved = moves.map((m) => ({ from: m.from, to: m.to, slots: m.slots.length, ranges: slotRanges(owners).filter((r) => r.shard === m.to).length, keys: 0, bytes: 0 }))
  for (const from of new Set(moves.map((m) => m.from))) {
    const source = masterOf(c, from)
    const space = spaceOf(c, source)
    for (const [key, entry] of source.data) {
      const to = owners[slotOf(key)]
      if (to === from) continue
      const target = masterOf(c, to)
      space.delete(key)
      spaceOf(c, target).set(key, entry)
      propagate(c, source, entry.size)
      propagate(c, target, entry.size)
      const move = moved.find((m) => m.from === from && m.to === to)
      move.keys++
      move.bytes += entry.size
    }
  }
  return { ok: true, state: finish(c), moves: moved }
}

// ---------------------------------------------------------------------------
// Read-only views
// ---------------------------------------------------------------------------

export const slotCount = (state, shardId) => (state.slots ? state.slots.reduce((n, s) => n + (s === shardId ? 1 : 0), 0) : 0)

/** Totals for the overview, counted on the masters. */
export function totals(state) {
  const out = { keys: 0, used: 0, running: state.nodes.filter((n) => n.up).length }
  for (const s of state.shards) {
    const m = findNode(state, s.master)
    out.keys += m.data.size
    out.used += m.used
  }
  return out
}
