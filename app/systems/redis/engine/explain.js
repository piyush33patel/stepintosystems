// Turns results into plain-English steps, notes and tables for the "What just happened" panel.
// Pure functions; `backticks` in text are rendered as <code> by the UI. A view is
// { title, steps: [text], notes?: [{ level: 'info' | 'warn', text }], tables?: [table], cli?, chart? },
// the shape every simulator uses, plus `cli`: what the redis-cli window would show.
// This file explains single commands and has the helpers; see explain-cluster.js and explain-load.js.

import { fmtInt } from '../../../../lib/format.js'
import { describeNode } from './client.js'
import { address, nodeName } from './cluster.js'
import { replyLines } from './commands.js'
import { slotRanges } from './slots.js'

export const code = (v) => '`' + String(v).replace(/`/g, "'") + '`'
export const plural = (n, word, many = `${word}s`) => `${fmtInt(n)} ${n === 1 ? word : many}`
export const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
export const warn = (text) => ({ level: 'warn', text })
export const info = (text) => ({ level: 'info', text })

/** 1536 -> "1.5 KB". */
export function fmtBytes(n) {
  if (n < 1024) return `${fmtInt(n)} B`
  const kb = n / 1024
  return kb < 1024 ? `${kb < 100 ? Number(kb.toFixed(1)) : fmtInt(kb)} KB` : `${Number((kb / 1024).toFixed(1))} MB`
}

/** "0-5460", or the first few runs when a shard owns many. */
export function rangesText(state, shardId, max = 3) {
  const own = slotRanges(state.slots).filter((r) => r.shard === shardId).map((r) => (r.from === r.to ? String(r.from) : `${r.from}-${r.to}`))
  if (!own.length) return 'no slots'
  return own.length > max ? `${own.slice(0, max).join(', ')} and ${own.length - max} more` : own.join(', ')
}

/** Names keys without listing hundreds of them. */
export function someKeys(keys, max = 4) {
  const shown = keys.slice(0, max).map(code)
  return keys.length > max ? `${shown.join(', ')} and ${plural(keys.length - max, 'more key', 'more keys')}` : list(shown)
}

export const explainError = (title, message) => ({ title, steps: [], notes: [warn(message)] })

const WHAT_TYPE = {
  string: 'A string is the simplest type: one value of text, a number or bytes.',
  hash: 'A hash holds field-value pairs under one key, like a small record.',
  list: 'A list keeps its elements in the order they were pushed, and is quick to change at both ends.',
  set: 'A set holds different members in no particular order, and answers "is this in it?" at once.',
  zset: 'A sorted set keeps every member with a score, always in score order.',
}

function routeSteps(state, r) {
  if (state.mode === 'single') return [`The client sends the command to the only master, ${nodeName(r.node)}.`]
  const steps = []
  const what = r.tag !== null ? `only the hash tag ${code(r.tag)} of ${code(r.keys[0])}` : code(r.keys[0])
  steps.push(`The client hashes ${what}: CRC16 modulo 16384 gives slot ${r.slot}.`)
  if (r.crossSlot || r.clusterDown) return steps
  for (const hop of r.hops) {
    if (hop.kind === 'down') {
      steps.push(`${describeNode(state, hop.node)} does not answer. The client asks another node which servers own which slots.`)
    } else {
      steps.push(`${hop.first ? 'So far the client knows only one address' : 'The client\'s slot map is out of date'}, so it asks ${nodeName(hop.node)}. That node does not own slot ${r.slot} and answers ${code(hop.text)}.`)
      steps.push('The client fetches the whole slot map, not just this slot, and sends the command again. From now on it goes straight to the right node.')
    }
  }
  if (r.reply.t !== 'down') steps.push(`Shard ${r.shard} owns slot ${r.slot}, so its master ${describeNode(state, r.node)} runs the command.`)
  return steps
}

function afterWrite(state, r) {
  const steps = []
  const { aof, appendfsync, save } = state.config
  if (aof) {
    steps.push({
      always: `${nodeName(r.node)} appends the command to its AOF and fsyncs it to disk before replying (${code('appendfsync always')}).`,
      everysec: `${nodeName(r.node)} appends the command to its AOF. The fsync to disk follows within a second (${code('appendfsync everysec')}), so a crash before then loses it.`,
      no: `${nodeName(r.node)} hands the command to the operating system for the AOF. Linux normally writes it to disk within 30 seconds (${code('appendfsync no')}).`,
    }[appendfsync])
  } else steps.push(`The change is in memory only. ${save ? 'It reaches the disk with the next RDB snapshot.' : 'Persistence is off, so it never reaches the disk.'}`)
  if (r.replicas.length) {
    const got = r.replicas.filter((x) => x.got).map((x) => nodeName(x.id))
    const missed = r.replicas.filter((x) => !x.got).map((x) => nodeName(x.id))
    if (got.length) steps.push(`The client gets its reply without waiting for replicas. The write is also streamed to ${list(got)}.`)
    if (missed.length) steps.push(`${list(missed)} did not receive this write: ${missed.length === 1 ? 'it is' : 'they are'} cut off or not running. The client is not told.`)
  }
  return steps
}

/** The command as it looks in `redis-cli -c`: the node asked, where it was redirected, and the reply. */
function cliLines(state, r) {
  const asked = r.hops[0]?.node ?? r.node ?? state.nodes[0].id
  return {
    prompt: `${address(state, asked)}>`,
    line: r.line,
    redirects: r.hops.filter((h) => h.kind === 'moved').map((h) => `-> Redirected to slot [${r.slot}] located at ${address(state, h.to)}`),
    reply: replyLines(r.reply),
    failed: r.reply.t === 'error' || r.reply.t === 'down',
  }
}

/** One command from the command line. */
export function explainCommand(r) {
  const { state, reply } = r
  const view = { title: code(r.line), steps: [], notes: [], tables: [], cli: cliLines(state, r) }
  if (r.wait) return explainWait(view, r)
  if (r.keyslot) {
    const { key, tag, slot } = r.keyslot
    view.steps.push(tag === null ? `CRC16 of ${code(key)}, modulo 16384, is ${slot}.` : `${code(key)} has a hash tag, so only ${code(tag)} is hashed: CRC16 modulo 16384 is ${slot}.`)
    view.steps.push(`Slot ${slot} belongs to shard ${state.slots[slot]}, whose master is ${nodeName(state.shards.find((s) => s.id === state.slots[slot]).master)}.`)
    return view
  }
  if (!r.keys.length) {
    view.steps.push('The command is incomplete, so nothing was run.')
    return view
  }
  view.steps.push(...routeSteps(state, r))

  if (r.crossSlot) {
    view.steps.push('A node only runs a command when all its keys are in the same slot. These are not, so nothing was read or written.')
    view.tables.push({ caption: 'Slots of the keys', columns: ['Key', 'Slot', 'Shard'], rows: r.slots.map((s) => [s.key, s.slot, state.slots[s.slot]]) })
    const common = r.keys[0].split(':')[0].replace(/[{}]/g, '') || 'tag'
    view.notes.push(info(`Put the same hash tag in every key, such as ${list(r.keys.slice(0, 2).map((k) => code(`{${common}}:${k.replace(/[{}]/g, '').replace(`${common}:`, '')}`)))}. Then they all land in one slot.`))
    return view
  }
  if (r.clusterDown) {
    view.steps.push(r.clusterDown.why === 'majority'
      ? 'Most masters cannot be reached, so the remaining nodes stop answering.'
      : `Nobody serves the slots of shard ${list(r.clusterDown.shards.map(String))}. By default a cluster then refuses every command, for any slot (${code('cluster-require-full-coverage yes')}).`)
    return view
  }
  if (reply.t === 'down') {
    view.steps.push(state.mode === 'single'
      ? 'The server is down. Restart it, or promote a replica on the Nodes tab.'
      : `Slot ${r.slot} has no working master right now. The cluster replaces a master after the node timeout (15 s). Other slots still work until then.`)
    return view
  }

  if (r.evicted.length) {
    view.steps.push(`Memory was over ${code('maxmemory')}, so before running the command Redis evicted ${someKeys(r.evicted.map((v) => v.key))} (${code(state.config.policy)}, best of ${r.evicted[0].sampled} sampled).`)
  }
  if (r.full) {
    view.steps.push(`Memory is at ${code('maxmemory')} and ${code(state.config.policy)} ${state.config.policy === 'noeviction' ? 'never evicts' : 'found no key with a time to live to evict'}. Commands that need more memory are refused.`)
    view.notes.push(warn('Reads still work, and so do deletes. Raise `maxmemory`, delete keys, or pick another eviction policy on the Settings tab.'))
    return view
  }
  if (r.expired.length) view.steps.push(`The time to live of ${someKeys(r.expired)} was up. Redis noticed on this access, deleted the key, and then carried on as if it had never been there.`)

  view.steps.push(`${nodeName(r.node)} runs ${code(r.name)} to the end before it starts any other command. Cost: ${r.cost}.`)
  view.steps.push(...r.notes)
  if (reply.t === 'error') {
    if (reply.v.startsWith('WRONGTYPE')) view.steps.push(`Each command works on one type. ${code(r.keys[0])} holds another one, so nothing changed. ${code(`TYPE ${r.keys[0]}`)} shows which.`)
    return view
  }
  if (reply.t === 'nil' && !r.write) view.steps.push(`${code('(nil)')} means there is no such value.`)
  if (WHAT_TYPE[r.type] && r.write) view.steps.push(WHAT_TYPE[r.type])
  if (r.changedKeys.length) view.steps.push(...afterWrite(state, r))
  return view
}

function explainWait(view, r) {
  const { want, timeout, have, replicas, none } = r.wait
  if (none) {
    view.steps.push('This connection has not written anything yet, so there is nothing to wait for.')
    return view
  }
  if (r.reply.t === 'down') {
    view.steps.push(`The node that took the last write, ${describeNode(r.state, r.node)}, is down.`)
    return view
  }
  view.steps.push(`The client asks ${describeNode(r.state, r.node)}, which took its last write: have ${plural(want, 'replica')} confirmed it?`)
  view.steps.push(`${have} of ${plural(replicas, 'replica')} ${have === 1 ? 'has' : 'have'} received everything. ${have >= want ? 'That is enough, so WAIT returns at once.' : timeout === 0 ? 'A timeout of 0 means a real client would now wait for ever. The simulator returns the count instead.' : `WAIT gives up after ${fmtInt(timeout)} ms and returns the count.`}`)
  view.notes.push(have >= want
    ? info('This makes losing the write much less likely, but not impossible: WAIT does not turn Redis into a strongly consistent store.')
    : warn(`WAIT does not undo anything. The write stays on the master, with ${plural(have, 'copy', 'copies')} elsewhere. Compare the returned number with what you asked for.`))
  return view
}

