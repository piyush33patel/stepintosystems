// Turns engine/planner results into plain-English steps + tables for the "What just happened" panel.
// Pure functions; `backticks` in step text are rendered as <code> by the UI.

import { toHex, hashPercent } from './hash.js'
import { MAX_RU_PER_PARTITION, perPartitionRu, insertCost } from './collection.js'

export const fmtInt = (n) => Math.round(n).toLocaleString('en-US')
export const fmtNum = (n, digits = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: digits })
const code = (v) => '`' + String(v).replace(/`/g, "'") + '`'
export const short = (v) => (String(v).length > 28 ? String(v).slice(0, 25) + '...' : String(v))
const pName = (id) => `P${id}` // the Cosmos PartitionKeyRangeId, same name everywhere in the app
const rangeText = (min, max) => `${toHex(min)}-${toHex(max - 1)}` // ranges are [min, max)
export const rangeLabel = (p) => rangeText(p.min, p.max)
export const keyLabel = (coll) => coll.shardKey ?? 'unsharded'
const findPartition = (coll, id) => coll.partitions.find((p) => p.id === id)

function routingSteps(coll, shardValue, hash, partitionId) {
  if (coll.shardKey === null) {
    return ['The collection is unsharded: no shard key, no hashing. Every document goes to the only partition, '
      + `${pName(partitionId)}.`]
  }
  const partition = findPartition(coll, partitionId)
  return [
    `Shard key is ${code(coll.shardKey)}, so Cosmos reads the value ${code(shardValue)}. The other fields play no part in routing.`,
    `MurmurHash3(${code(short(shardValue))}) = ${code(toHex(hash))}, which is ${fmtNum(hashPercent(hash), 1)}% along the hash space.`,
    `${pName(partitionId)} owns ${code(rangeLabel(partition))}, so this document goes to ${pName(partitionId)}.`,
  ]
}

export function explainCreate(coll) {
  const n = coll.partitions.length
  const steps = [
    coll.shardKey
      ? `Shard key is ${code(coll.shardKey)}: every document is placed by the hash of its ${code(coll.shardKey)} value.`
      : 'Unsharded: no shard key, so there is exactly one physical partition and a hard cap of 10,000 RU/s.',
    `${fmtInt(coll.ru)} RU/s / ${fmtInt(MAX_RU_PER_PARTITION)} max per partition = ${n} physical partition(s), `
      + `each with ${fmtInt(perPartitionRu(coll))} RU/s.`,
    `The hash space ${code('0x00000000-0xFFFFFFFF')} is split into ${n} equal range(s), one per partition (see the bar above).`,
    `Default indexes: ${coll.indexes.map((i) => code(i.name)).join(', ')}. Cosmos 3.6+ indexes ${code('_id')}`
      + (coll.shardKey ? ' and the shard key automatically.' : ' automatically.'),
    'The shard key is now locked, just like in real Cosmos. Use Start over to try a different one.',
  ]
  const rows = coll.partitions.map((p) => [pName(p.id), rangeLabel(p), fmtInt(perPartitionRu(coll))])
  return { title: `Collection created (${keyLabel(coll)})`, steps,
    tables: [{ caption: 'Physical partitions', columns: ['Partition', 'Hash range', 'RU/s budget'], rows }] }
}

export function explainInsert(coll, doc, r) {
  const steps = routingSteps(coll, r.shardValue, r.hash, r.partitionId)
  const p = pName(r.partitionId)
  if (!r.ok) {
    return { title: 'Insert rejected (E11000)', steps,
      notes: [{ level: 'warn', text: `${r.error} _id only has to be unique within ONE shard key value, `
        + 'and this value already has it.' }] }
  }
  const logical = coll.shardKey ? `${coll.shardKey} = ${code(short(r.shardValue))}` : 'the single unsharded bucket'
  steps.push(r.newLogicalPartition
    ? `This insert creates a new logical partition on ${p}: ${logical}.`
    : `Logical partition ${logical} on ${p} now holds ${fmtInt(r.logicalSize)} docs.`)
  steps.push(`${code('_id')} ${code(doc._id)} is unique inside that logical partition, so the insert is allowed.`)
  steps.push(`Indexes updated on ${p} only: ${r.indexes.map(code).join(', ')}. `
    + `The other ${coll.partitions.length - 1} partition(s) never see this document.`)
  steps.push(`Cost: ${code(r.formula)}, taken from ${p}'s ${fmtInt(perPartitionRu(coll))} RU/s budget.`)
  const notes = r.sameIdElsewhere.length
    ? [{ level: 'info', text: `The same _id also exists under ${coll.shardKey} = ${r.sameIdElsewhere.map(short).join(', ')}. `
      + 'Cosmos allows this because _id is only unique per shard key value.' }]
    : []
  return { title: `Insert -> ${p}`, steps, notes, markers: [{ hash: r.hash, label: 'insert' }] }
}

export function explainBulk(coll, label, r, generatorNotes = []) {
  const budget = perPartitionRu(coll)
  const steps = [`${fmtInt(r.inserted)} docs inserted, ${fmtInt(r.failed)} rejected as duplicates. Total cost ${fmtNum(r.totalRu)} RU.`]
  const notes = generatorNotes.map((text) => ({ level: 'info', text }))
  const bottleneck = r.rows.find((row) => row.partitionId === r.bottleneckId)
  if (bottleneck) {
    steps.push(`Busiest partition: ${pName(bottleneck.partitionId)} received ${fmtNum(bottleneck.share, 1)}% of the writes. `
      + `With ${coll.partitions.length} partitions, a perfectly even spread would be ${fmtNum(r.idealShare, 1)}% each.`)
    steps.push(`At ${fmtInt(budget)} RU/s per partition, ${pName(bottleneck.partitionId)} needs about ${fmtNum(r.seconds)} s `
      + `for its share. The batch can't finish faster than its busiest partition. An even spread would take ~${fmtNum(r.idealSeconds)} s.`)
    if (coll.partitions.length > 1 && bottleneck.share > r.idealShare * 2) {
      notes.unshift({ level: 'warn', text: `Hot partition: ${pName(bottleneck.partitionId)} does ${fmtNum(bottleneck.share, 0)}% of the work `
        + 'while the others sit idle. Unused RU on other partitions cannot be borrowed.' })
    }
  }
  if (r.errors.length) notes.push({ level: 'warn', text: `First errors: ${r.errors.join(' | ')}` })
  const rows = r.rows.map((row) => [pName(row.partitionId), fmtInt(row.docs), `${fmtNum(row.share, 1)}%`, fmtNum(row.ru), fmtNum(row.seconds)])
  const rowClasses = r.rows.map((row) => (row.partitionId === r.bottleneckId ? 'row-bottleneck' : row.docs ? '' : 'row-idle'))
  return { title: `Bulk insert: ${label}`, steps, notes,
    tables: [{ caption: `Writes per partition (each has ${fmtInt(budget)} RU/s)`, columns: ['Partition', 'Docs', 'Share', 'RU', 'Est. seconds'], rows, rowClasses }] }
}

function routingText(coll, r) {
  const n = coll.partitions.length
  const owners = r.routing.partitionIds.map((id) => pName(id)).join(', ')
  switch (r.routing.kind) {
    case 'fanout':
      return `The filter has no ${code(coll.shardKey)} (the shard key), so Cosmos can't compute a hash. It must ask all ${n} partitions (fan-out).`
    case 'single': {
      const h = r.routing.hashes[0]
      return `The filter has the shard key: MurmurHash3(${code(short(h.value))}) = ${code(toHex(h.hash))}, owned by ${owners}. `
        + `The other ${n - 1} partition(s) are never contacted.`
    }
    case 'targeted':
      return `${code('$in')} on the shard key: Cosmos hashes each value and asks only the owners (${owners}). `
        + `${n - r.routing.partitionIds.length} partition(s) are skipped.`
    default:
      return 'Unsharded collection: there is only one partition, so it is always the one asked.'
  }
}

function planText(coll, r) {
  if (r.point) return [`Exact ${code('_id')}${coll.shardKey && coll.shardKey !== '_id' ? ' + exact shard key' : ''} = point read: `
    + `Cosmos goes straight to the document. Flat ${coll.costModel.pointRead} RU.`]
  const filterFields = r.conditions.map((c) => c.field)
  if (r.plan.type === 'COLLSCAN') {
    return [`No index starts with any of ${filterFields.map(code).join(', ')}, so every asked partition reads ALL of its `
      + `documents (COLLSCAN). An index starting with ${code(filterFields[0])} would fix this.`]
  }
  const lines = [`Every asked partition uses its OWN local copy of ${code(r.plan.index)}, because its leading field(s) `
    + `${r.plan.prefixFields.map(code).join(', ')} are in the filter (index prefix rule).`]
  const residual = filterFields.filter((f) => !r.plan.prefixFields.includes(f))
  if (residual.length) lines.push(`${residual.map(code).join(', ')} not covered by the index prefix: checked after loading each doc.`)
  if (r.plan.skipped.length) lines.push(`Not usable here (first field not in filter): ${r.plan.skipped.map(code).join(', ')}.`)
  return lines
}

export function explainRead(coll, r) {
  const kindLabel = { fanout: 'fan-out to all partitions', single: 'single partition', targeted: 'targeted partitions', unsharded: 'unsharded' }
  const steps = [`Filter: ${code(r.filter)}`, routingText(coll, r), ...planText(coll, r),
    `${fmtInt(r.totalReturned)} doc(s) returned. Total cost ${fmtNum(r.totalRu)} RU (the sum over every partition asked).`]
  const notes = []
  if (!r.point && r.emptyPartitionsAsked > 0 && r.routing.partitionIds.length > 1) {
    notes.push({ level: 'warn', text: `${r.emptyPartitionsAsked} partition(s) returned nothing but still charged the `
      + `${coll.costModel.queryBase} RU base cost. That's the price of fan-out.` })
  }
  const rows = r.perPartition.map((row) => (row.asked
    ? [pName(row.partitionId), row.plan, row.index ?? '-', fmtInt(row.keysExamined), fmtInt(row.docsExamined), fmtInt(row.returnedCount), fmtNum(row.ru)]
    : [pName(row.partitionId), 'not contacted', '-', '-', '-', '-', '0']))
  const rowClasses = r.perPartition.map((row) => (row.asked ? (row.plan === 'COLLSCAN' ? 'row-scan' : 'row-asked') : 'row-idle'))
  const markers = r.routing.hashes.map((h) => ({ hash: h.hash, label: short(h.value) }))
  return { title: `Read: ${kindLabel[r.routing.kind]}${r.point ? ' (point read)' : ''}`, steps, notes, markers, results: r.results,
    tables: [{ caption: 'Work per partition (keys = index entries examined, docs = documents read)', columns: ['Partition', 'Plan', 'Index', 'Keys', 'Docs', 'Returned', 'RU'], rows, rowClasses }] }
}

/** [60, 61, 62, 70] -> "P60-P62, P70" (range ids are sorted and runs collapsed). */
export function idSpan(ids) {
  const sorted = [...ids].sort((a, b) => a - b)
  const runs = []
  for (const id of sorted) {
    const last = runs[runs.length - 1]
    if (last && id === last[1] + 1) last[1] = id
    else runs.push([id, id])
  }
  return runs.map(([a, b]) => (a === b ? pName(a) : `${pName(a)}-${pName(b)}`)).join(', ')
}

export function explainScale(coll, r) {
  const { before, after, splits, groups } = r
  const steps = [`RU/s ${fmtInt(before.ru)} -> ${fmtInt(after.ru)}.`]
  if (splits.length) {
    const ids = coll.partitions.map((p) => p.id)
    steps.push(`${fmtInt(after.ru)} RU/s needs ${after.partitions} partitions (max ${fmtInt(MAX_RU_PER_PARTITION)} RU/s each), `
      + `so Cosmos splits ${splits.length} time(s). Here the widest hash range is always cut in half.`)
    steps.push(`Every split RETIRES one partition and CREATES two new ones with brand-new range ids: `
      + `${splits.length} retired, ${splits.length * 2} created, net +${splits.length}. Each split is its own entry in the Log tab.`)
    steps.push(`That's why the names now run ${pName(Math.min(...ids))} to ${pName(Math.max(...ids))} with only ${after.partitions} partitions: `
      + 'range ids (Cosmos PartitionKeyRangeId) are never reused. They are the ids Azure Monitor shows when you split metrics by PartitionKeyRangeId.')
    steps.push('Logical partitions move whole during a split: all docs with one shard key value always stay together.')
    steps.push('In real Cosmos a scale-up that needs splits is asynchronous and can take hours. Here it is instant.')
  } else if (after.ru < before.ru) {
    steps.push(`Scaling down changes no partitions: still ${after.partitions} partition(s), each now gets `
      + `${fmtInt(after.perPartition)} RU/s (was ${fmtInt(before.perPartition)}). Nothing retires, nothing is created.`)
    steps.push('Partitions are not merged back on their own. Merging is a separate, manual feature (in preview), not part of scaling.')
  } else {
    steps.push(`No split needed: ${after.partitions} x ${fmtInt(MAX_RU_PER_PARTITION)} covers it. Each partition now gets ${fmtInt(after.perPartition)} RU/s.`)
  }
  steps.push(`From now on you can't go below ${fmtInt(r.minRu)} RU/s (1% of the highest ever, ${fmtInt(coll.highestRu)}; never below 400).`)
  const notes = r.starved
    ? [{ level: 'warn', text: `Starved: ${after.partitions} partitions but ${fmtInt(after.ru)} RU/s only needs `
      + `${Math.ceil(after.ru / MAX_RU_PER_PARTITION)}. Each partition gets ${fmtInt(after.perPartition)} RU/s, so a hot key throttles much sooner.` }]
    : []
  const rows = groups.map((g) => [
    pName(g.oldId), rangeText(g.oldMin, g.oldMax),
    g.split ? `retired -> ${idSpan(g.newIds)} (${g.newIds.length})` : 'unchanged', fmtInt(g.docs),
  ])
  const rowClasses = groups.map((g) => (g.split ? '' : 'row-idle'))
  const tables = rows.length
    ? [{ caption: 'Before -> after (each split is detailed in the Log tab)', columns: ['Before', 'Hash range', 'Now covered by', 'Docs'], rows, rowClasses }]
    : []
  return { title: `Scale ${after.ru >= before.ru ? 'up' : 'down'} to ${fmtInt(after.ru)} RU/s`, steps, notes, tables }
}

/** What happened to each child later in the same scale-up (cascading splits). */
function childFates(children, allSplits) {
  return children.map((child) => {
    const later = allSplits.findIndex((s) => s.parent.id === child.id)
    return later === -1
      ? `${pName(child.id)} is still a live partition (it has a card).`
      : `${pName(child.id)} split again later in this scale-up (split ${later + 1}) and retired too.`
  }).join(' ')
}

/** One split: parent retires, two children are created, docs follow their hash. */
export function explainSplit(split, number, allSplits) {
  const total = allSplits.length
  const { parent, children: [left, right] } = split
  const steps = [
    `${pName(parent.id)} owns ${code(rangeText(parent.min, parent.max))}, ${fmtNum(split.sharePct, 2)}% of the hash space: `
      + 'the widest range left, so it is the one that splits.',
    `The range is cut in half at ${code(toHex(split.mid))}.`,
    `${pName(parent.id)} RETIRES. Its range id is never used again.`,
    `Two new partitions are CREATED with brand-new range ids: ${pName(left.id)} owns ${code(rangeText(left.min, left.max))}, `
      + `${pName(right.id)} owns ${code(rangeText(right.min, right.max))}.`,
    parent.docs
      ? `${fmtInt(parent.docs)} doc(s) in ${fmtInt(parent.logical)} logical partition(s) move by hash: ${fmtInt(left.docs)} to ${pName(left.id)}, `
        + `${fmtInt(right.docs)} to ${pName(right.id)}. Each logical partition moves whole.`
      : 'No documents to move: the parent was empty.',
    childFates(split.children, allSplits),
  ]
  const rows = [
    [pName(parent.id), 'retired', rangeText(parent.min, parent.max), fmtInt(parent.docs), fmtInt(parent.logical)],
    ...[left, right].map((c) => [pName(c.id), 'created', rangeText(c.min, c.max), fmtInt(c.docs), fmtInt(c.logical)]),
  ]
  return {
    title: `Split ${number} of ${total}: ${pName(parent.id)} retired -> ${pName(left.id)} + ${pName(right.id)} created`,
    steps, markers: [{ hash: split.mid, label: `split ${pName(parent.id)}` }],
    tables: [{ caption: 'Partitions in this split', columns: ['Partition', 'Status', 'Hash range', 'Docs', 'Logical'], rows, rowClasses: ['row-idle', 'row-asked', 'row-asked'] }],
  }
}

export function explainIndex(coll, index) {
  const steps = [
    `Index ${code(index.name)} on ${index.fields.map(code).join(' + ')} added.`,
    'The definition is collection-wide, but each physical partition builds its OWN local copy covering only its own documents.',
    `It helps filters that include ${code(index.fields[0])} (its first field). Without that field the index can't be used.`,
    `Every future insert now costs ${code(insertCost(coll).formula)}: one more index to update on each write.`,
  ]
  const rows = coll.partitions.map((p) => [pName(p.id), fmtInt(p.docCount)])
  return { title: `Index added: ${index.name}`, steps,
    tables: [{ caption: 'Local index entries per partition', columns: ['Partition', 'Entries'], rows }] }
}

export const explainError = (title, message) => ({ title, steps: [], notes: [{ level: 'warn', text: message }] })

// ---------------------------------------------------------------------------
// Rate limiting (429): narrative for a load assessment from throttle.js
// ---------------------------------------------------------------------------

const pct = (fraction) => `${fmtInt(fraction * 100)}%`
const perSec = (rate, unit) => `${fmtInt(Math.floor(rate))} ${unit}`

function loadSteps(load) {
  const top = load.rows[0]
  const steps = [`Rate limit check at ${perSec(load.rate, load.unit)}: the busiest partition, ${pName(top.partitionId)}, needs `
    + `${fmtInt(top.demand)} of its ${fmtInt(load.budget)} RU/s (${pct(top.utilization)}). 429s start above ${perSec(load.maxRate, load.unit)}.`]
  if (load.kind === 'bulk') {
    steps.push(`Sending ${fmtInt(load.docs)} docs at ${perSec(load.rate, load.unit)} takes ${fmtNum(load.sendSeconds)} s; `
      + `${pName(top.partitionId)} needs at least ${fmtNum(load.finishSeconds)} s of its budget, so that's the earliest the batch can finish.`)
  }
  return steps
}

function loadNotes(coll, load) {
  const top = load.rows[0]
  if (top.status === 'near') {
    return [{ level: 'info', text: `Close to the limit: ${pName(top.partitionId)} runs at ${pct(top.utilization)} of its budget. `
      + `A spike of ${fmtNum(1 / top.utilization, 1)}x would start 429s.` }]
  }
  if (top.status !== 'throttled') return []

  const throttled = load.rows.filter((r) => r.status === 'throttled')
  const others = throttled.length > 1 ? ` ${throttled.length - 1} other partition(s) are over budget too.` : ''
  const notes = [{ level: 'warn', text: `Rate limited (429): ${pName(top.partitionId)} needs ${fmtInt(top.demand)} RU/s but only has `
    + `${fmtInt(load.budget)}. About ${fmtInt(top.rejectedPct)}% of its requests get error 16500 "Request rate is large" and must be `
    + `retried after the RetryAfterMs delay.${others}` }]
  const burst = ' (Burst capacity, if enabled, can soak up short spikes from idle RU; not modelled here.)'
  if (load.ceilingRate !== null) {
    const source = coll.shardKey ? `ONE logical partition (a single ${code(coll.shardKey)} value)` : 'the single partition of an unsharded collection'
    notes.push({ level: 'info', text: `More RU/s can't fix this one: all of it comes from ${source}, and that always lives on one `
      + `physical partition capped at ${fmtInt(MAX_RU_PER_PARTITION)} RU/s. It tops out at ~${perSec(load.ceilingRate, load.unit)} `
      + `whatever you provision. Slow down or spread the load with a different shard key.${burst}` })
  } else {
    const raise = load.budget >= MAX_RU_PER_PARTITION
      ? `raising RU/s only adds partitions (each is already at the ${fmtInt(MAX_RU_PER_PARTITION)} RU/s cap), which helps only if the hot load spreads over the new ranges`
      : `raise RU/s (each partition's slice grows, up to ${fmtInt(MAX_RU_PER_PARTITION)})`
    notes.push({ level: 'info', text: `Options: slow to ${perSec(load.maxRate, load.unit)} or less, ${raise}, or use a shard key `
      + `or index that spreads or shrinks the work. A perfectly even spread would allow ~${perSec(load.evenMaxRate, load.unit)}.${burst}` })
  }
  return notes
}

/** Adds the 429 story to an insert/bulk/read explanation (warnings first, check last). */
export function withLoad(coll, view, load) {
  if (!load?.rows.length) return view
  return { ...view, notes: [...loadNotes(coll, load), ...(view.notes ?? [])], steps: [...view.steps, ...loadSteps(load)] }
}
