// Read path: routing (which partitions get asked), a tiny per-partition query planner
// (IXSCAN via index prefix, or COLLSCAN) and the RU cost of each partition's work.

import { murmur3 } from './hash.js'
import { FIELDS, round2, ownerOf, charge } from './collection.js'

const MAX_RESULTS_SHOWN = 50

/**
 * raw: [{ field, values: string | string[] }] -> { ok, conditions }
 * There is no operator to pick: one value is an exact match, several values mean $in. Like MongoDB,
 * a one-value $in IS an equality, so op is derived from the value count and both behave the same.
 */
export function normalizeConditions(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'Add at least one condition.' }
  const seen = new Set()
  const conditions = []
  for (const item of raw) {
    if (!FIELDS.includes(item.field)) return { ok: false, error: `Unknown field: ${item.field}` }
    if (seen.has(item.field)) return { ok: false, error: `${item.field} appears twice. Put several values in one condition, separated by commas.` }
    seen.add(item.field)
    const list = Array.isArray(item.values) ? item.values : String(item.values ?? '').split(',')
    const values = [...new Set(list.map((v) => String(v).trim()).filter(Boolean))]
    if (values.length === 0) return { ok: false, error: `Give a value for ${item.field}.` }
    const op = values.length === 1 ? 'eq' : 'in'
    conditions.push({ field: item.field, op, values, set: new Set(values) })
  }
  return { ok: true, conditions }
}

/** Mongo-shell style text of the filter, e.g. { studentId: "1", courseName: { $in: ["a", "b"] } } */
export function formatFilter(conditions) {
  const parts = conditions.map((c) => {
    const values = c.values.map((v) => JSON.stringify(v))
    return c.op === 'in' ? `${c.field}: { $in: [${values.join(', ')}] }` : `${c.field}: ${values[0]}`
  })
  return `{ ${parts.join(', ')} }`
}

export function route(coll, conditions) {
  const all = coll.partitions
  if (coll.shardKey === null) {
    return { kind: 'unsharded', partitionIds: [all[0].id], hashes: [] }
  }
  const shardCondition = conditions.find((c) => c.field === coll.shardKey)
  if (!shardCondition) return { kind: 'fanout', partitionIds: all.map((p) => p.id), hashes: [] }

  const hashes = shardCondition.values.map((value) => {
    const hash = murmur3(value)
    return { value, hash, partitionId: ownerOf(coll, hash).id }
  })
  const partitionIds = [...new Set(hashes.map((h) => h.partitionId))]
  return { kind: partitionIds.length === 1 ? 'single' : 'targeted', partitionIds, hashes }
}

/** Point read: exact _id plus exact shard key value (or just _id when the collection is unsharded / sharded on _id). */
export function isPointRead(coll, conditions) {
  const byId = conditions.find((c) => c.field === '_id' && c.op === 'eq')
  if (!byId) return false
  if (coll.shardKey === null || coll.shardKey === '_id') return conditions.length === 1
  const byShardKey = conditions.find((c) => c.field === coll.shardKey && c.op === 'eq')
  return conditions.length === 2 && Boolean(byShardKey)
}

/** Pick the index whose LEADING fields match the most filter fields; ties go to the narrower index. */
export function choosePlan(coll, conditions) {
  const filterFields = new Set(conditions.map((c) => c.field))
  const candidates = coll.indexes.map((index) => {
    let prefix = 0
    while (prefix < index.fields.length && filterFields.has(index.fields[prefix])) prefix += 1
    return { index, prefix }
  })
  const best = candidates
    .filter((c) => c.prefix > 0)
    .sort((a, b) => b.prefix - a.prefix || a.index.fields.length - b.index.fields.length)[0]
  const skipped = candidates.filter((c) => c.prefix === 0).map((c) => c.index.name)
  if (!best) return { type: 'COLLSCAN', index: null, prefixFields: [], skipped }
  const prefixFields = best.index.fields.slice(0, best.prefix)
  return { type: 'IXSCAN', index: best.index.name, prefixFields, skipped }
}

const matches = (doc, conditions) => conditions.every((c) => c.set.has(String(doc[c.field])))

function scanPartition(partition, conditions, plan, cost) {
  const prefixConditions = conditions.filter((c) => plan.prefixFields.includes(c.field))
  let keysExamined = 0
  let docsExamined = 0
  const returned = []
  for (const bucket of partition.buckets.values()) {
    for (const doc of bucket.docs) {
      if (plan.type === 'IXSCAN') {
        if (!matches(doc, prefixConditions)) continue
        keysExamined += 1
      }
      docsExamined += 1
      if (matches(doc, conditions)) returned.push(doc)
    }
  }
  const ru = round2(cost.queryBase + cost.perKeyExamined * keysExamined + cost.perDocExamined * docsExamined)
  const formula = `${cost.queryBase} base + ${cost.perKeyExamined} x ${keysExamined} keys`
    + ` + ${cost.perDocExamined} x ${docsExamined} docs = ${ru} RU`
  return { plan: plan.type, index: plan.index, keysExamined, docsExamined, returned, ru, formula }
}

function pointRead(partition, conditions, cost) {
  const returned = []
  for (const bucket of partition.buckets.values()) {
    for (const doc of bucket.docs) if (matches(doc, conditions)) returned.push(doc)
  }
  const ru = cost.pointRead
  return { plan: 'POINT READ', index: '_id_', keysExamined: 1, docsExamined: returned.length, returned, ru,
    formula: `flat ${ru} RU (direct lookup by _id + shard key)` }
}

export function runQuery(coll, rawConditions) {
  const normalized = normalizeConditions(rawConditions)
  if (!normalized.ok) return normalized
  const { conditions } = normalized

  const routing = route(coll, conditions)
  const point = isPointRead(coll, conditions)
  const plan = point ? { type: 'POINT READ', index: '_id_', prefixFields: ['_id'], skipped: [] } : choosePlan(coll, conditions)
  const asked = new Set(routing.partitionIds)

  const perPartition = coll.partitions.map((partition) => {
    if (!asked.has(partition.id)) return { partitionId: partition.id, asked: false }
    const work = point ? pointRead(partition, conditions, coll.costModel) : scanPartition(partition, conditions, plan, coll.costModel)
    charge(coll, partition, work.ru)
    return { partitionId: partition.id, asked: true, ...work, returnedCount: work.returned.length }
  })

  const askedRows = perPartition.filter((r) => r.asked)
  const results = askedRows.flatMap((r) => r.returned)
  for (const row of askedRows) delete row.returned
  return {
    ok: true, filter: formatFilter(conditions), conditions, routing, plan, point, perPartition,
    totalRu: round2(askedRows.reduce((sum, r) => sum + r.ru, 0)),
    totalReturned: results.length, results: results.slice(0, MAX_RESULTS_SHOWN),
    emptyPartitionsAsked: askedRows.filter((r) => r.returnedCount === 0).length,
  }
}
