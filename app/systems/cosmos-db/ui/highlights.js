// How each partition card should look for the operation on show.
// Returns Map partitionId -> { state, badges: [{ tone, label }], line }.

import { fmtInt, fmtNum, short } from '../engine/index.js'

export function cardHighlights(current) {
  const map = new Map()
  if (!current?.result) return map
  const { kind, result: r } = current
  const set = (id, state, badges, line) => map.set(id, { state, badges, line })
  const badge = (tone, label) => ({ tone, label })

  if (kind === 'insert') {
    set(r.partitionId, r.ok ? 'written' : 'rejected', [r.ok ? badge('b-written', 'WRITTEN') : badge('b-rejected', 'REJECTED E11000')],
      r.ok ? `Insert ${short(r.shardValue)}: ${r.ru} RU` : 'Duplicate _id in this logical partition')
  } else if (kind === 'bulk') {
    for (const row of r.rows) {
      const isHot = row.partitionId === r.bottleneckId
      const badges = row.docs ? [badge('b-written', `WRITTEN x ${fmtInt(row.docs)}`)] : [badge('b-idle', '0 WRITES')]
      if (isHot) badges.push(badge('b-bottleneck', 'BOTTLENECK'))
      set(row.partitionId, isHot ? 'bottleneck' : row.docs ? 'written' : 'idle', badges,
        `${fmtNum(row.share, 1)}% of writes, ${fmtNum(row.ru)} RU, ~${fmtNum(row.seconds)} s`)
    }
  } else if (kind === 'read') {
    for (const row of r.perPartition) {
      if (!row.asked) { set(row.partitionId, 'idle', [badge('b-idle', 'NOT CONTACTED')], 'Never asked: 0 RU'); continue }
      const scan = row.plan === 'COLLSCAN'
      set(row.partitionId, scan ? 'scan' : 'asked', [badge(scan ? 'b-scan' : 'b-asked', `ASKED - ${row.plan}`)],
        `${row.index ?? 'no index'}: ${fmtInt(row.keysExamined)} keys, ${fmtInt(row.docsExamined)} docs, `
        + `${fmtInt(row.returnedCount)} returned, ${fmtNum(row.ru)} RU`)
    }
  } else if (kind === 'scale') {
    const parentOf = new Map(r.splits.flatMap((s) => s.children.map((c) => [c.id, s.parent.id])))
    for (const id of r.newPartitionIds) {
      set(id, 'new', [badge('b-new', 'NEW (split)')], `Created when P${parentOf.get(id)} split and retired`)
    }
  } else if (kind === 'split') {
    for (const child of r.children) {
      set(child.id, 'new', [badge('b-new', 'NEW (split)')], `Created when P${r.parent.id} split and retired`)
    }
  }

  // Rate limiting outranks the operation's own state: a throttled partition is the headline.
  for (const row of r.load?.rows ?? []) {
    const highlight = map.get(row.partitionId)
    if (!highlight || row.status === 'ok') continue
    if (row.status === 'throttled') {
      highlight.state = 'throttled'
      highlight.badges.push(badge('b-rejected', `429 THROTTLED ~${fmtInt(row.rejectedPct)}%`))
    } else {
      highlight.badges.push(badge('b-scan', 'NEAR LIMIT'))
    }
  }
  return map
}

/** Map partitionId -> load row for the operation on show. */
export const loadRows = (current) => new Map((current?.result?.load?.rows ?? []).map((row) => [row.partitionId, row]))
