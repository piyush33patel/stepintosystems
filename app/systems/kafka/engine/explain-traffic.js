// Explanation for a timed run: what went in, what was read, how lag moved and why.
// Same view shape as explain.js, plus `chart`: lag over time, one line per consumer group.

import { trafficSummary } from './traffic.js'
import { code, list, plural } from './explain.js'

export const fmtInt = (n) => Math.round(n).toLocaleString('en-US')
const fmtRate = (n) => `${fmtInt(n)}/s`

/** 75 -> "1 min 15 s". */
export function fmtDuration(seconds) {
  const s = Math.round(seconds)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`
}

const FAIL_LABEL = { offline: 'had no leader', notEnoughReplicas: 'were refused (not enough replicas)', full: 'hit the 20,000-record limit' }
const MAX_CHART_SERIES = 4

export function explainRun(result) {
  const { seconds, cluster, producers, consumers, events, lagBefore, lagAfter, series, recordsIn } = result
  const totalIn = Object.values(recordsIn).reduce((a, b) => a + b, 0)
  const totalRead = consumers.reduce((sum, c) => sum + c.processed, 0)
  const steps = [`The cluster clock moves on ${fmtDuration(seconds)}, from ${fmtDuration(result.start)} to ${fmtDuration(result.start + seconds)}.`]
  const notes = []

  // Producers
  const sent = Object.entries(producers)
  if (sent.length) {
    steps.push(`${list(sent.map(([id, p]) => `${id} sent ${fmtInt(p.written)} records to ${code(p.topic)} at ${fmtRate(p.rate)}`))}.`)
    for (const [id, p] of sent) {
      const failures = Object.entries(p.failed)
      if (failures.length) notes.push({ level: 'warn', text: `${id}: ${list(failures.map(([why, n]) => `${fmtInt(n)} records ${FAIL_LABEL[why]}`))}.` })
    }
  } else {
    steps.push('No producer was sending, so no new records arrived.')
  }

  // Each group: capacity against incoming rate, and where lag went.
  for (const g of cluster.groups) {
    const summary = trafficSummary(cluster, g.topic)
    const info = summary.groups.find((x) => x.id === g.id)
    const before = lagBefore[g.id] ?? 0
    const after = lagAfter[g.id]
    const members = consumers.filter((c) => c.group === g.id)
    const read = members.reduce((sum, c) => sum + c.processed, 0)
    const direction = after > before ? `grew from ${fmtInt(before)} to ${fmtInt(after)}` : after < before ? `fell from ${fmtInt(before)} to ${fmtInt(after)}` : `stayed at ${fmtInt(after)}`
    steps.push(`${code(g.id)} read ${fmtInt(read)} records. Records arrive on ${code(g.topic)} at ${fmtRate(summary.inRate)}; the group's working consumers can process ${fmtRate(info.capacity)} together. Lag ${direction}.`)

    if (after > before && summary.inRate > info.capacity) {
      const fix = info.consumers + info.crashed < summary.partitions
        ? `Add consumers (up to ${summary.partitions}, one per partition) or raise their rate.`
        : `More consumers would sit idle, because ${code(g.topic)} has only ${summary.partitions} partitions. Raise the consumers' rate, or give the topic more partitions.`
      notes.push({ level: 'warn', text: `${code(g.id)} is falling behind by about ${fmtRate(summary.inRate - info.capacity)}. ${fix}` })
    }
    const saturated = members.filter((c) => c.busy > 0.95)
    const waiting = members.filter((c) => c.busy < 0.5 && c.batches > 0)
    if (saturated.length && waiting.length) {
      notes.push({ level: 'info', text: `In ${code(g.id)}, ${list(saturated.map((c) => c.consumer))} ${saturated.length === 1 ? 'was' : 'were'} busy all the time while ${list(waiting.map((c) => c.consumer))} mostly waited. Partitions do not get equal traffic (keys decide), and a partition can only be read by one consumer, so the busiest one sets the pace.` })
    }
  }

  // Batching
  const batched = consumers.filter((c) => c.batches > 0)
  if (batched.length) {
    const c = batched.reduce((a, b) => (b.fetched / b.batches > a.fetched / a.batches ? b : a))
    const avg = c.fetched / c.batches
    steps.push(`Consumers work in batches: each poll returns up to ${code('max.poll.records')} records, and the consumer processes them all before polling again. ${c.consumer}'s batches averaged ${fmtInt(avg)} records (limit ${fmtInt(c.maxPollRecords)}), about ${fmtDuration(avg / c.rate)} each at ${fmtRate(c.rate)}.`)
    steps.push('The committed offset only moves at the next poll, so it trails what has been read by up to one batch. Bigger batches mean fewer polls, but more records read twice if a consumer fails.')
  }

  // Rebalances during the run, one note per consumer that was removed for slow batches.
  const redeliveredBy = (e) => e.rebalance.redelivered.reduce((sum, d) => sum + d.count, 0)
  const slow = new Map()
  for (const e of events.filter((x) => x.kind === 'poll-timeout')) {
    const k = `${e.group}/${e.rebalance.reason.consumer}`
    const entry = slow.get(k) ?? { group: e.group, consumer: e.rebalance.reason.consumer, times: 0, first: e.t, again: 0 }
    entry.times++
    entry.again += redeliveredBy(e)
    slow.set(k, entry)
  }
  for (const s of slow.values()) {
    const g = cluster.groups.find((x) => x.id === s.group)
    const member = consumers.find((c) => c.group === s.group && c.consumer === s.consumer)
    const rejoins = events.filter((e) => e.kind === 'rejoin' && e.group === s.group && e.rebalance.reason.consumer === s.consumer).length
    const when = s.times === 1 ? `At ${fmtDuration(s.first)}` : `${s.times} times, first at ${fmtDuration(s.first)}`
    notes.push({ level: 'warn', text: `${when}, ${s.consumer} spent longer than ${code('max.poll.interval.ms')} (${fmtDuration(g.maxPollIntervalMs / 1000)}) on one batch (up to ${fmtInt(member.maxPollRecords)} records at ${fmtRate(member.rate)}). Its client left ${code(s.group)} without committing, and the group rebalanced${s.again ? `; ${fmtInt(s.again)} uncommitted records went to other consumers to be read again` : ''}. When the batch was done it polled and rejoined, ${rejoins === 1 ? 'another rebalance' : `${rejoins} more rebalances`}.${s.times > 1 ? ' Repeating this is a rebalance storm.' : ''} Lower ${code('max.poll.records')}, speed the consumer up, or raise ${code('max.poll.interval.ms')}.` })
  }
  for (const e of events.filter((x) => x.kind === 'session-timeout')) {
    const r = e.rebalance
    const again = redeliveredBy(e)
    notes.push({ level: 'info', text: `At ${fmtDuration(e.t)}, ${list(r.reason.consumers)} had sent no heartbeat for ${code('session.timeout.ms')} and ${r.reason.consumers.length === 1 ? 'was' : 'were'} removed from ${code(e.group)}${again ? `; ${fmtInt(again)} uncommitted records are read again` : ''}.` })
  }
  if (events.length) steps.push(`${plural(events.length, 'rebalance')} happened during the run (see the notes).`)

  const lines = cluster.groups.filter((g) => series[g.id]?.length > 1).slice(0, MAX_CHART_SERIES)
  return {
    title: `Ran ${fmtDuration(seconds)}: ${fmtInt(totalIn)} records in, ${fmtInt(totalRead)} read`,
    steps,
    notes,
    chart: lines.length ? {
      title: 'Lag over time',
      unit: 'records',
      series: lines.map((g) => ({ name: g.id, points: series[g.id] })),
      omitted: cluster.groups.filter((g) => series[g.id]?.length > 1).length - lines.length,
    } : null,
    tables: batched.length || consumers.length ? [{
      caption: 'Consumers during the run',
      columns: ['Consumer', 'Group', 'Rate', 'Batches', 'Read', 'Busy'],
      rows: consumers.map((c) => [c.consumer, c.group, fmtRate(c.rate), fmtInt(c.batches), fmtInt(c.processed), `${Math.round(c.busy * 100)}%`]),
      rowClasses: consumers.map((c) => (c.timeouts ? 'row-bad' : c.busy > 0.95 ? 'row-warn' : undefined)),
    }] : [],
  }
}
