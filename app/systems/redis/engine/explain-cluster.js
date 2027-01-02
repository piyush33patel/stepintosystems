// Explanations for the servers: creating them, settings, snapshots, links, crashes, failover, slots.

import { fmtDuration, fmtInt } from '../../../../lib/format.js'
import { BACKLOG_BYTES, SAVE_POINTS, findNode, nodeName, replicasOf, slotCount } from './cluster.js'
import { code, fmtBytes, info, list, plural, rangesText, someKeys, warn } from './explain.js'

const names = (ids) => list(ids.map(nodeName))
const at = (ms) => fmtDuration(ms / 1000)

export function explainCreate(state) {
  const n = state.shards.length
  const replicas = state.replicasPerMaster
  if (state.mode === 'single') {
    return {
      title: `Redis started: one server${replicas ? ` with ${plural(replicas, 'replica')}` : ''}`,
      steps: [
        'Redis keeps all its data in memory, as keys that each hold one value. That is what makes it fast, and why memory limits and crashes matter.',
        'One server holds every key, so there are no hash slots and commands can use any keys together.',
        replicas ? `${names(replicasOf(state, 1).map((r) => r.id))} ${replicas === 1 ? 'copies' : 'copy'} every change from ${nodeName(1)}.` : 'Nothing copies it: when it is down, Redis is down.',
      ],
      notes: [info('Type a command on the left, such as `SET user:1 Ada`.')],
    }
  }
  return {
    title: `Redis Cluster started: ${n} masters${replicas ? `, ${plural(replicas, 'replica')} each` : ', no replicas'}`,
    steps: [
      `The keys are split over ${n} shards. Every key belongs to one of 16384 hash slots, and each master owns a range of slots.`,
      replicas ? `Each master has ${plural(replicas, 'replica')} that ${replicas === 1 ? 'copies' : 'copy'} its data and can take over if it fails.` : 'There are no replicas, so when a master fails its slots are gone until it returns.',
      'There is no proxy in front. The client works out the slot itself and talks to the node that owns it.',
    ],
    notes: [info('Type a command on the left, such as `SET user:1 Ada`, and see which node it goes to.')],
    tables: [{
      caption: 'Who owns what',
      columns: ['Shard', 'Slots', 'Master', 'Replicas'],
      rows: state.shards.map((s) => [s.id, rangesText(state, s.id), nodeName(s.master), replicasOf(state, s.id).map((r) => nodeName(r.id)).join(', ') || '-']),
    }],
  }
}

const SETTING = { maxmemory: 'maxmemory', policy: 'maxmemory-policy', samples: 'maxmemory-samples', save: 'save', aof: 'appendonly', appendfsync: 'appendfsync' }
const settingValue = (key, config) => {
  if (key === 'maxmemory') return config.maxmemory ? fmtBytes(config.maxmemory) : '0 (no limit)'
  if (key === 'save') return config.save ? SAVE_POINTS.flat().join(' ') : '"" (off)'
  if (key === 'aof') return config.aof ? 'yes' : 'no'
  return String(config[key])
}
const POLICY_TEXT = {
  noeviction: 'With `noeviction`, Redis never removes keys to make room. Writes that need more memory get an error.',
  'allkeys-lru': '`allkeys-lru` evicts the key that has gone unused for longest, among a few random ones.',
  'allkeys-lfu': '`allkeys-lfu` evicts the key that is used least often, among a few random ones. Counts fade over time.',
  'allkeys-lrm': '`allkeys-lrm` evicts the key that was written longest ago. Reading a key does not protect it. It needs Redis 8.6 or later.',
  'allkeys-random': '`allkeys-random` evicts any key, whether it is popular or not.',
  'volatile-lru': '`volatile-lru` evicts the longest unused key, but only among keys with a time to live.',
  'volatile-lfu': '`volatile-lfu` evicts the least often used key, but only among keys with a time to live.',
  'volatile-lrm': '`volatile-lrm` evicts the key written longest ago, but only among keys with a time to live. It needs Redis 8.6 or later.',
  'volatile-random': '`volatile-random` evicts any key that has a time to live.',
  'volatile-ttl': '`volatile-ttl` evicts the key with the least time left to live.',
}

export function explainConfig({ state, before, changed, evicted }) {
  const { config } = state
  const steps = [`Every node gets ${list(changed.map((k) => code(`CONFIG SET ${SETTING[k]}`)))}. No restart is needed.`]
  const notes = []
  if (changed.includes('maxmemory') || changed.includes('policy')) {
    steps.push(POLICY_TEXT[config.policy])
    if (!config.maxmemory) steps.push('There is no memory limit, so the policy has nothing to do yet.')
    else steps.push(`Each node may hold ${fmtBytes(config.maxmemory)}. Redis checks before every command, so it can briefly go a little over.`)
    if (config.maxmemory && config.policy.startsWith('volatile')) notes.push(info('When no key has a time to live, a `volatile` policy behaves like `noeviction`.'))
  }
  const gone = Object.values(evicted).reduce((a, b) => a + b, 0)
  if (gone) steps.push(`The data was already over the limit, so ${plural(gone, 'key was', 'keys were')} evicted at once.`)
  if (changed.includes('samples')) steps.push(`Each eviction now looks at ${plural(config.samples, 'random key')} and removes the best candidate. More samples come closer to true LRU or LFU and cost more CPU. The default is 5.`)
  if (changed.includes('aof')) {
    steps.push(config.aof
      ? 'The append-only file (AOF) is on. Redis first writes out everything it holds now, then appends every later change.'
      : 'The append-only file (AOF) is off. A restart loads the RDB snapshot instead, if there is one.')
  }
  if (changed.includes('appendfsync')) {
    steps.push({
      always: '`appendfsync always` syncs to disk before every reply: safest and slowest.',
      everysec: '`appendfsync everysec` syncs once a second: a crash can lose about the last second. This is the default.',
      no: '`appendfsync no` leaves it to the operating system: on Linux normally within 30 seconds.',
    }[config.appendfsync])
  }
  if (changed.includes('save')) {
    steps.push(config.save
      ? `RDB snapshots are on, at Redis's default save points: ${list(SAVE_POINTS.map(([s, n]) => `after ${fmtDuration(s)} with at least ${plural(n, 'change')}`))}.`
      : 'RDB snapshots on a schedule are off. Save a snapshot on the Nodes tab still works.')
  }
  if (!config.aof && !config.save) notes.push(warn('Nothing is written to disk now. A master that crashes and restarts comes back empty, and its replicas then copy the empty dataset.'))
  return {
    title: `Settings changed: ${changed.map((k) => code(SETTING[k])).join(', ')}`,
    steps,
    notes,
    tables: [{ caption: 'Changed settings', columns: ['Setting', 'Before', 'Now'], rows: changed.map((k) => [SETTING[k], settingValue(k, before), settingValue(k, config)]) }],
  }
}

export function explainSave({ nodes }) {
  return {
    title: `RDB snapshot saved on ${plural(nodes.length, 'node')}`,
    steps: [
      '`BGSAVE` makes Redis fork. The child process writes the whole dataset, as it was at that moment, to a new file while the parent keeps serving clients.',
      'Parent and child share memory pages, and only pages that change meanwhile are copied (copy-on-write).',
      'When the child is done, the new `dump.rdb` replaces the old one. Changes from now on are not in it.',
    ],
    tables: [{ caption: 'Saved', columns: ['Node', 'Keys'], rows: nodes.map((n) => [nodeName(n.id), fmtInt(n.keys)]) }],
  }
}

/** One sentence on how a replica caught up. */
export function syncText(sync) {
  if (sync.kind === 'partial') {
    return sync.missed === 0
      ? `${nodeName(sync.node)} missed nothing and carries on where it was.`
      : `${nodeName(sync.node)} names the last byte it has. ${nodeName(sync.master)} still holds the ${fmtBytes(sync.missed)} it missed in its backlog and sends only that: a partial resync.`
  }
  const why = sync.reason === 'backlog' ? `It missed more than the backlog holds (${fmtBytes(BACKLOG_BYTES)})` : 'Its replication id and offset do not fit the master\'s history'
  return `${why}, so ${nodeName(sync.node)} throws away its ${plural(sync.keysBefore, 'key')} and gets a full copy of the ${plural(sync.keysAfter, 'key')} on ${nodeName(sync.master)}: a full resync.`
}

export function explainLink({ state, node, master, linked, sync }) {
  if (!linked) {
    return {
      title: `${nodeName(node)} is cut off from its master`,
      steps: [
        `${nodeName(master)} can no longer stream its writes to ${nodeName(node)}.`,
        `${nodeName(master)} does not wait: it keeps accepting writes and replying ${code('OK')}. Replication is asynchronous.`,
        `${nodeName(node)} keeps its data as it was and falls behind with every write.`,
      ],
      notes: [info(`Write something${state.mode === 'cluster' ? ' to this shard' : ''}, then crash ${nodeName(master)} and ${state.mode === 'cluster' ? 'let the node timeout pass' : `promote ${nodeName(node)}`}. The new master will not have that write.`)],
    }
  }
  return {
    title: `${nodeName(node)} is connected again`,
    steps: [`${nodeName(node)} reconnects to ${nodeName(master)} and sends its replication id and offset with ${code('PSYNC')}.`, sync ? syncText(sync) : `${nodeName(master)} is not running, so there is nobody to copy from yet.`],
  }
}

export function explainCrash(r) {
  const { state } = r
  const name = nodeName(r.node)
  const steps = [`${name} stops without warning, as with ${code('kill -9')} or a power cut. Everything in its memory is gone: ${plural(r.keys, 'key')}.`]
  const notes = []
  if (!r.master) {
    steps.push('It was a replica, so clients notice nothing. Its master has one copy fewer until it returns.')
    return { title: `${name} (replica) crashed`, steps, notes }
  }
  const { aof, appendfsync } = state.config
  const file = findNode(state, r.node)[aof ? 'aof' : 'rdb']
  if (aof) steps.push(`On disk is its AOF, up to the last fsync (${code(`appendfsync ${appendfsync}`)}). ${r.unsynced ? `${plural(r.unsynced, 'change')} had not been synced yet.` : 'Every change had been synced.'}`)
  else if (file) steps.push(`On disk is its last RDB snapshot, saved at ${at(file.at)} with ${plural(file.data.size, 'key')}. ${r.dirty ? `${plural(r.dirty, 'change')} came after it.` : 'Nothing changed since.'}`)
  else steps.push('There is nothing on its disk: no AOF and no RDB snapshot yet.')

  if (state.mode === 'single') {
    steps.push(r.replicas.length
      ? 'Without Redis Sentinel or Redis Cluster, no replica takes over by itself. Promote one on the Nodes tab, or restart the server.'
      : 'There is no replica, so nothing answers until it restarts.')
  } else {
    const slots = plural(slotCount(state, r.shard), 'slot')
    steps.push(`Shard ${r.shard} has no master, so commands for its ${slots} fail. The other shards still answer. After ${code('cluster-node-timeout')} (15 s) without an answer the other masters agree that it has failed.`)
    steps.push(r.replicas.length ? `Then ${names(r.replicas.map((x) => x.id))} can take over.` : 'It has no running replica, so nobody can take over and the whole cluster will stop answering.')
  }
  for (const x of r.replicas) {
    const n = x.lost.missing.length + x.lost.changed.length
    if (n) notes.push(warn(`${nodeName(x.id)} never received ${plural(n, 'change')} that clients were told was done: ${someKeys([...x.lost.missing, ...x.lost.changed])}.`))
  }
  if (!aof && !file && r.replicas.length) notes.push(warn(`Restarting ${name} before a replica takes over brings it back empty, still as the master. Its replicas then copy the empty dataset.`))
  return { title: `${name} (master${state.mode === 'cluster' ? ` of shard ${r.shard}` : ''}) crashed`, steps, notes }
}

export function explainRestart(r) {
  const name = nodeName(r.node)
  const steps = []
  const notes = []
  const file = r.source === 'aof' ? 'AOF' : 'RDB file'
  if (r.file) {
    steps.push(r.source === 'aof'
      ? `${name} starts and replays its AOF, last synced at ${at(r.file.at)}: ${plural(r.file.keys, 'key')}.`
      : `${name} starts and loads its RDB file, saved at ${at(r.file.at)}: ${plural(r.file.keys, 'key')}.`)
  } else steps.push(`${name} starts. It has no ${file}, so it comes up empty.`)
  if (r.expired) steps.push(`${plural(r.expired, 'key')} had expired in the meantime and ${r.expired === 1 ? 'was' : 'were'} dropped. Expiry is stored as a moment in time, so it goes on while the server is down.`)
  if (r.master) {
    const gone = [...r.lost.missing, ...r.lost.changed]
    if (gone.length) notes.push(warn(`${plural(gone.length, 'key')} from before the crash ${gone.length === 1 ? 'is' : 'are'} missing or older: ${someKeys(gone)}.`))
    else if (r.file) steps.push('Everything it held before the crash is back.')
    if (r.syncs.length) {
      steps.push(`No replica had taken over, so ${name} is still the master, and its replicas copy it again.`)
      steps.push(...r.syncs.map(syncText))
      const wiped = r.syncs.filter((s) => s.keysAfter < s.keysBefore)
      if (wiped.length && !r.loaded) notes.push(warn(`${names(wiped.map((s) => s.node))} still had the data, and lost it by copying an empty master. This is why the docs advise against automatic restarts when persistence is off.`))
    }
  } else {
    steps.push(`${nodeName(r.currentMaster)} ${r.syncs.length ? 'is' : 'was'} the master of its shard, so ${name} ${r.syncs.length ? 'becomes' : 'waits to become'} its replica.`)
    steps.push(...r.syncs.map(syncText))
    if (!r.syncs.length) notes.push(info(`${nodeName(r.currentMaster)} is not running, so there is nobody to copy from. ${name} cannot take over, because its data may be old.`))
  }
  return { title: `${name} restarted as ${r.master ? 'master' : 'replica'} with ${plural(r.state.nodes.find((n) => n.id === r.node).data.size, 'key')}`, steps, notes }
}

/** Steps and notes for a replica that took over, used here and for timed runs. */
export function failoverParts(f) {
  const gone = [...f.lost.missing, ...f.lost.changed]
  const steps = f.syncs.map(syncText)
  const notes = gone.length
    ? [warn(`${plural(gone.length, 'write', 'writes')} the clients had been told ${gone.length === 1 ? 'was' : 'were'} done ${gone.length === 1 ? 'is' : 'are'} lost, because ${nodeName(f.to)} never received ${gone.length === 1 ? 'it' : 'them'}: ${someKeys(gone)}.`)]
    : [info(`${nodeName(f.to)} had received every write, so nothing was lost.`)]
  return { steps, notes }
}

export function explainPromote({ failover: f }) {
  const parts = failoverParts(f)
  return {
    title: `${nodeName(f.to)} promoted to master`,
    steps: [
      `${code('REPLICAOF NO ONE')} turns ${nodeName(f.to)} into a master that accepts writes, with the data it had.`,
      'Clients have to be told the new address. Redis Sentinel does both of these jobs by itself.',
      ...parts.steps,
    ],
    notes: parts.notes,
  }
}

export function explainAddShard({ state, shard, nodes }) {
  return {
    title: `Shard ${shard} added: ${names(nodes)}`,
    steps: [
      `${nodeName(nodes[0])} joins the cluster as a master${nodes.length > 1 ? `, with ${names(nodes.slice(1))} as ${nodes.length === 2 ? 'its replica' : 'its replicas'}` : ''}.`,
      `It owns no hash slots yet, so it holds no keys and gets no traffic. The other ${state.shards.length - 1} masters work as before.`,
    ],
    notes: [info('Press Rebalance slots to give it its share.')],
  }
}

export function explainReshard({ state, moves }) {
  const slots = moves.reduce((n, m) => n + m.slots, 0)
  const keys = moves.reduce((n, m) => n + m.keys, 0)
  return {
    title: `${plural(slots, 'hash slot')} moved, with ${plural(keys, 'key')}`,
    steps: [
      `Each of the ${state.shards.length} masters should own about ${fmtInt(16384 / state.shards.length)} slots, so masters with more give some away. Slots that do not have to move stay where they are.`,
      'A slot moves together with all its keys. Keys never change slot: slots change owner.',
      'The cluster keeps working meanwhile. Clients with the old map get one `MOVED` reply, and then fetch the new map.',
    ],
    notes: [info('Run a command on a key that moved: the client still has the old map.')],
    tables: [
      { caption: 'Moves', columns: ['From', 'To', 'Slots', 'Keys', 'Data'], rows: moves.map((m) => [`shard ${m.from}`, `shard ${m.to}`, fmtInt(m.slots), fmtInt(m.keys), fmtBytes(m.bytes)]) },
      { caption: 'Who owns what now', columns: ['Shard', 'Slots', 'Ranges'], rows: state.shards.map((s) => [s.id, fmtInt(slotCount(state, s.id)), rangesText(state, s.id)]) },
    ],
  }
}
