// The command line: parsing, finding the right server, and running the command there.
//
// The client keeps its own map of slots to servers, as cluster clients do. It starts out knowing
// only node-1, so the first command for another node's slot is answered with MOVED; it then fetches
// the whole map. The map goes stale when slots move or a replica takes over, until the next MOVED.

import { address, begin, clusterStatus, finish, findNode, findShard, masterOf, nodeName, replicasOf } from './cluster.js'
import { COMMANDS, errorReply, execOn, splitLine } from './commands.js'
import { hashTag, keySlot } from './slots.js'

const freshMap = (state) => ({ slots: state.slots, masters: Object.fromEntries(state.shards.map((s) => [s.id, s.master])) })

/** The node this client would ask for a slot. */
function guess(c, slot) {
  if (c.mode === 'single') return c.shards[0].master
  return c.client.map ? c.client.map.masters[c.client.map.slots[slot]] : 1
}

/** Commands about the connection or the cluster, which have no key to route by. */
const KEYLESS = {
  WAIT(c, args) {
    const [want, timeout] = [Number(args[1]), Number(args[2])]
    if (!Number.isInteger(want) || want < 0 || !Number.isInteger(timeout) || timeout < 0) return { reply: errorReply('ERR value is not an integer or out of range') }
    if (!c.client.lastShard) return { reply: { t: 'int', v: '0' }, wait: { want, timeout, have: 0, none: true } }
    const shard = c.client.lastShard
    const master = masterOf(c, shard)
    if (!master.up) return { node: master.id, reply: { t: 'down', v: `Could not connect to Redis at ${address(c, master.id)}: Connection refused` } }
    const replicas = replicasOf(c, shard)
    const have = replicas.filter((r) => r.up && r.linked && r.offset >= master.offset).length
    return { node: master.id, shard, reply: { t: 'int', v: String(have) }, wait: { want, timeout, have, replicas: replicas.length } }
  },
  CLUSTER(c, args) {
    if (args[1].toUpperCase() !== 'KEYSLOT') return { error: `This simulator knows CLUSTER KEYSLOT, not CLUSTER ${args[1].toUpperCase()}.` }
    if (c.mode === 'single') return { reply: errorReply('ERR This instance has cluster support disabled') }
    return { reply: { t: 'int', v: String(keySlot(args[2])) }, keyslot: { key: args[2], tag: hashTag(args[2]), slot: keySlot(args[2]) } }
  },
}
const KEYLESS_ARITY = { WAIT: 3, CLUSTER: 3 }

/**
 * Runs one line typed by the user. Returns { ok: false, error } when it is not a command this
 * simulator can send, and otherwise { ok, state, name, args, reply, ... }, also for error replies.
 */
export function execute(state, line) {
  const args = splitLine(line.trim())
  if (!args) return { ok: false, error: 'Invalid arguments: a quote is not closed.' }
  if (!args.length) return { ok: false, error: 'Type a command first, such as SET user:1 Ada.' }
  const name = args[0].toUpperCase()
  const spec = COMMANDS[name]
  if (!spec && !KEYLESS[name]) return { ok: false, error: `This simulator does not know ${name}. It knows ${[...Object.keys(COMMANDS), ...Object.keys(KEYLESS)].join(', ')}.` }

  const c = begin(state)
  c.client = { ...state.client }
  const result = { ok: true, line: line.trim(), name, args, keys: [], slot: null, tag: null, hops: [], shard: null, node: null, evicted: [], expired: [], notes: [], changedKeys: [], write: Boolean(spec?.write), cost: spec?.cost ?? 'O(1)', type: spec?.type ?? null }
  const done = (extra) => ({ ...result, ...extra, state: finish(c) })

  const arity = spec?.arity ?? KEYLESS_ARITY[name]
  if (arity > 0 ? args.length !== arity : args.length < -arity) return done({ reply: errorReply(`ERR wrong number of arguments for '${name.toLowerCase()}' command`) })
  if (!spec) {
    const r = KEYLESS[name](c, args)
    return r.error ? { ok: false, error: r.error } : done(r)
  }

  const keys = spec.keys(args)
  Object.assign(result, { keys, tag: hashTag(keys[0]) })
  let shard = c.shards[0].id
  if (c.mode === 'cluster') {
    result.slot = keySlot(keys[0])
    result.slots = keys.map((key) => ({ key, slot: keySlot(key) }))
    shard = c.slots[result.slot]
  }

  // Find a running node to talk to. A dead one makes the client ask another node for the current map.
  let target = findNode(c, guess(c, result.slot))
  if (!target.up) {
    result.hops.push({ kind: 'down', node: target.id })
    const other = c.nodes.find((n) => n.up)
    if (c.mode === 'cluster' && other) {
      c.client.map = freshMap(c)
      const next = findNode(c, guess(c, result.slot))
      target = next.up || clusterStatus(c).ok ? next : other
    }
    if (!target.up) return done({ shard, node: target.id, reply: { t: 'down', v: `Could not connect to Redis at ${address(c, target.id)}: Connection refused` } })
  }
  if (c.mode === 'cluster') {
    if (result.slots.some((s) => s.slot !== result.slot)) return done({ node: target.id, crossSlot: true, reply: errorReply("CROSSSLOT Keys in request don't hash to the same slot") })
    const status = clusterStatus(c)
    if (!status.ok) return done({ node: target.id, clusterDown: status, reply: errorReply('CLUSTERDOWN The cluster is down') })
    const owner = findShard(c, shard).master
    if (target.id !== owner) {
      result.hops.push({ kind: 'moved', node: target.id, to: owner, text: `MOVED ${result.slot} ${address(c, owner)}`, first: !c.client.map })
      c.client.map = freshMap(c)
      target = findNode(c, owner)
      if (!target.up) {
        result.hops.push({ kind: 'down', node: target.id })
        return done({ shard, node: target.id, reply: { t: 'down', v: `Could not connect to Redis at ${address(c, target.id)}: Connection refused` } })
      }
    }
  }

  const ran = execOn(c, target, args)
  if (ran.changedKeys.length) c.client.lastShard = shard
  const received = replicasOf(c, shard).map((r) => ({ id: r.id, got: r.up && r.linked }))
  return done({ ...ran, shard, node: target.id, replicas: received, keyspace: target.id })
}

export const describeNode = (state, id) => `${nodeName(id)} (${address(state, id)})`
