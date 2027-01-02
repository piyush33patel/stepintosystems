// Explanations for many keys at once and for timed runs.

import { fmtDuration, fmtInt } from '../../../../lib/format.js'
import { findNode, nodeName } from './cluster.js'
import { code, fmtBytes, info, list, plural, warn } from './explain.js'
import { failoverParts } from './explain-cluster.js'
import { hashTag, keySlot } from './slots.js'
import { ITEM_PREFIX } from './load.js'

const at = (ms) => fmtDuration(ms / 1000)
const percent = (a, b) => `${b ? Math.round((100 * a) / b) : 0}%`

export function explainFill(r) {
  const { state } = r
  const { maxmemory, policy } = state.config
  const steps = [`The client writes ${code(`${r.prefix}${r.from}`)} to ${code(`${r.prefix}${r.to}`)}, each with ${fmtBytes(r.valueSize)} of data${r.ttl ? ` and a time to live of ${fmtDuration(r.ttl)}` : ' and no time to live'}.`]
  const notes = []
  const tag = hashTag(r.prefix)
  if (state.mode === 'cluster') {
    if (tag !== null) {
      const slot = keySlot(r.prefix)
      steps.push(`Every key has the hash tag ${code(tag)}, so they all land in slot ${slot}, on shard ${state.slots[slot]}.`)
      notes.push(warn(`One shard takes all of it while the others stay empty. Adding masters would not help, because a slot cannot be split.`))
    } else steps.push('The keys hash to different slots, so they spread about evenly over the shards.')
  }
  if (r.evicted) {
    steps.push(`When a node went over ${fmtBytes(maxmemory)}, Redis evicted a key before the next write (${code(policy)}). ${plural(r.evicted, 'key was', 'keys were')} evicted: ${fmtInt(r.evictedOld)} from before and ${fmtInt(r.evicted - r.evictedOld)} just written.`)
  }
  if (r.refused) notes.push(warn(`${plural(r.refused, 'write was', 'writes were')} refused with ${code('OOM')}: memory was at ${code('maxmemory')}, and ${policy === 'noeviction' ? `${code(policy)} never evicts` : `${code(policy)} only evicts keys with a time to live, and there were none`}.`))
  if (r.unreachable) notes.push(warn(`${plural(r.unreachable, 'write')} failed, because the master of ${r.unreachable === 1 ? 'its' : 'their'} slot is down.`))
  return {
    title: `Wrote ${plural(r.written, 'key')}${r.evicted ? `, evicted ${fmtInt(r.evicted)}` : ''}${r.refused ? `, ${fmtInt(r.refused)} refused` : ''}`,
    steps,
    notes,
    tables: [{
      caption: state.mode === 'cluster' ? 'By shard' : 'Result',
      columns: [state.mode === 'cluster' ? 'Shard' : 'Server', 'Written', 'Evicted', 'Refused', 'Memory'],
      rows: state.shards.map((s) => { const x = r.shards[s.id]; return [state.mode === 'cluster' ? s.id : nodeName(s.master), fmtInt(x.written), fmtInt(x.evicted), fmtInt(x.refused + x.unreachable), fmtBytes(findNode(state, s.master).used)] }),
      rowClasses: state.shards.map((s) => (r.shards[s.id].refused + r.shards[s.id].unreachable ? 'row-bad' : r.shards[s.id].evicted ? 'row-warn' : undefined)),
    }],
  }
}

function trafficParts(r) {
  const { traffic: t, state } = r
  const answered = r.hits + r.misses
  const steps = [
    `The application asked for ${plural(r.requests, 'page')} out of ${fmtInt(t.items)}, ${t.popularity === 'skewed' ? 'a few of them far more often than the rest' : 'all equally often'}. For each it sent ${code(`GET ${ITEM_PREFIX}n`)}.`,
    `${fmtInt(r.hits)} were hits. On each of the ${plural(r.misses, 'miss', 'misses')} it read its database, which is slow, and stored the page with ${code(t.ttl ? `SET ${ITEM_PREFIX}n … EX ${t.ttl}` : `SET ${ITEM_PREFIX}n …`)} for next time. This is called cache-aside.`,
  ]
  const notes = []
  if (answered) steps.push(`Hit ratio: ${fmtInt(r.hits)} of ${fmtInt(answered)}, or ${percent(r.hits, answered)}. The other ${percent(r.misses, answered)} went to the database.`)
  if (r.evicted) steps.push(`The pages do not all fit in memory, so ${plural(r.evicted, 'key was', 'keys were')} evicted to make room (${code(state.config.policy)}).`)
  if (r.notStored) notes.push(warn(`${plural(r.notStored, 'page')} could not be stored: memory was full and ${code(state.config.policy)} had nothing to evict. Whatever was cached first stays, popular or not.`))
  if (r.unreachable) notes.push(warn(`${plural(r.unreachable, 'request')} failed, because the master for ${r.unreachable === 1 ? 'its' : 'their'} slot was down.`))
  if (r.down) notes.push(warn(`${plural(r.down, 'request')} got ${code('CLUSTERDOWN')}: the cluster was refusing every command.`))
  return { steps, notes }
}

export function explainRun(r) {
  const { state, seconds, traffic } = r
  const steps = [`The clock moves on ${fmtDuration(seconds)}, from ${at(r.start)} to ${at(state.clock)}.`]
  const notes = []
  const add = (parts) => { steps.push(...parts.steps); notes.push(...parts.notes) }

  for (const e of r.events) {
    if (e.kind === 'failover') {
      steps.push(`At ${at(e.at)}, ${nodeName(e.from)} had been unreachable for the node timeout. Most masters agreed it had failed.`)
      steps.push(`${nodeName(e.to)}${e.candidates.length > 1 ? ', the replica with the most data,' : ''} asked the other masters for their votes, won, and now owns the slots of shard ${e.shard}.`)
      add(failoverParts(e))
    } else if (e.kind === 'stuck') {
      notes.push(warn(e.why === 'majority'
        ? `At ${at(e.at)}, ${nodeName(e.node)} should have been replaced, but at least half of the masters are down. Without a majority nobody can vote, so there is no failover and the cluster stops answering.`
        : `At ${at(e.at)}, ${nodeName(e.node)} was declared failed, and shard ${e.shard} has no replica that can take over. Its slots are not served, so by default the cluster refuses every command.`))
    }
  }
  if (traffic) add(trafficParts(r))

  if (r.inBackground || r.onAccess) {
    steps.push(`${plural(r.inBackground + r.onAccess, 'key')} expired. ${r.inBackground ? `Redis removed ${fmtInt(r.inBackground)} in the background, by testing a few random keys ten times a second` : 'None were removed in the background'}${r.onAccess ? `, and ${fmtInt(r.onAccess)} when a client asked for them.` : '.'}`)
  }
  if (r.stale) notes.push(info(`${plural(r.stale, 'key has', 'keys have')} expired but ${r.stale === 1 ? 'is' : 'are'} still in memory. Nobody can read ${r.stale === 1 ? 'it' : 'them'}. The background check stops when few of the keys it tests are expired, so some wait for a later round.`))
  const saves = r.events.filter((e) => e.kind === 'save')
  if (saves.length) {
    const first = saves[0]
    steps.push(`RDB snapshots were saved by ${list([...new Set(saves.map((e) => nodeName(e.node)))])}. The first came at ${at(first.at)}, by the rule "after ${fmtDuration(first.seconds)} with at least ${plural(first.changes, 'change')}".`)
  }
  if (steps.length === 1 && !notes.length) steps.push('No keys expired and no server changed.')
  if (!state.traffic?.rate && !r.events.length && !r.inBackground && !r.stale) notes.push(info('No requests were sent. Set the traffic on the Load tab to see Redis work as a cache.'))

  const failover = r.events.find((e) => e.kind === 'failover')
  const stuck = r.events.some((e) => e.kind === 'stuck')
  const answered = r.hits + r.misses
  const title = failover ? `Ran ${fmtDuration(seconds)}: ${nodeName(failover.to)} took over from ${nodeName(failover.from)}`
    : stuck ? `Ran ${fmtDuration(seconds)}: the cluster stopped answering`
    : traffic ? `Ran ${fmtDuration(seconds)}: ${answered ? `${percent(r.hits, answered)} hit ratio` : 'no request was answered'}`
      : `Ran ${fmtDuration(seconds)}${r.inBackground ? `: ${plural(r.inBackground, 'key')} expired` : ''}`
  return {
    title,
    steps,
    notes,
    chart: r.points.length > 1 ? { title: 'Hit ratio over time', unit: '%', series: [{ name: 'hits', points: r.points }], seriesName: 'line', max: 100 } : null,
    tables: traffic && state.mode === 'cluster' ? [{
      caption: 'Requests by shard',
      columns: ['Shard', 'Requests', 'Hit ratio', 'Evicted', 'Memory'],
      rows: state.shards.map((s) => { const x = r.shards[s.id]; return [s.id, fmtInt(x.requests), percent(x.hits, x.requests), fmtInt(x.evicted), fmtBytes(findNode(state, s.master).used)] }),
    }] : [],
  }
}
