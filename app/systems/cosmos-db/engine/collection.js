// Simulation engine: collection, physical partitions, logical partitions, indexes, inserts and
// RU scaling. Pure data, no DOM or React. Functions change the collection they are given and
// return a result object describing what happened.

import { HASH_SPACE, murmur3 } from './hash.js'

export const MAX_RU_PER_PARTITION = 10000
export const MIN_RU = 400
export const MAX_RU = 1000000
export const RU_STEP = 100
export const FIELDS = ['_id', 'studentId', 'courseName', 'status']
export const STATUSES = ['ENROLLED', 'COMPLETED', 'DROPPED']
export const SHARD_KEY_OPTIONS = ['courseName', 'studentId', '_id', 'status', null]
export const UNSHARDED_BUCKET = '(unsharded)'
export const DEFAULT_COST_MODEL = Object.freeze({
  insertBase: 5, insertPerIndex: 1, pointRead: 1,
  queryBase: 2.5, perKeyExamined: 0.01, perDocExamined: 0.03,
})

export const round2 = (n) => Math.round(n * 100) / 100
export const docId = (studentId, courseName) => `${studentId}_${courseName}`
export const indexName = (fields) => 'idx_' + fields.map((f) => `${f}_1`).join('_')

// ---------------------------------------------------------------------------
// RU rules
// ---------------------------------------------------------------------------

/**
 * Cosmos never lets you go below 1% of the highest RU/s ever provisioned (and never below 400).
 * The documented rule also has a storage term (1 RU/s per GB), which is ignored here.
 */
export function minRu(highestRu) {
  return Math.max(MIN_RU, Math.ceil(highestRu / 100 / RU_STEP) * RU_STEP)
}

export function partitionsNeeded(ru, shardKey) {
  return shardKey === null ? 1 : Math.max(1, Math.ceil(ru / MAX_RU_PER_PARTITION))
}

/** Returns an error message, or null when the RU/s value is allowed. */
export function validateRu(ru, { shardKey, highestRu = 0 }) {
  if (!Number.isInteger(ru) || ru % RU_STEP !== 0) return `RU/s must be a whole multiple of ${RU_STEP}.`
  if (shardKey === null && ru > MAX_RU_PER_PARTITION) {
    return 'An unsharded collection lives on ONE physical partition, so it can never go above '
      + `${MAX_RU_PER_PARTITION.toLocaleString('en-US')} RU/s. Pick a shard key to scale further.`
  }
  if (ru > MAX_RU) return `This simulator caps RU/s at ${MAX_RU.toLocaleString('en-US')} (100 partitions).`
  const floor = minRu(highestRu)
  if (ru < floor) {
    return `Minimum is ${floor.toLocaleString('en-US')} RU/s: Cosmos never goes below 1% of the highest `
      + `RU/s you ever provisioned (${highestRu.toLocaleString('en-US')}), and never below ${MIN_RU}.`
  }
  return null
}

export const perPartitionRu = (coll) => coll.ru / coll.partitions.length
/** More physical partitions than the current RU/s needs: each one gets less than 10k. */
export const isStarved = (coll) => coll.partitions.length > partitionsNeeded(coll.ru, coll.shardKey)

// ---------------------------------------------------------------------------
// Collection + partitions
// ---------------------------------------------------------------------------

/**
 * id = Cosmos-style PartitionKeyRangeId, shown as "P{id}" everywhere. Never reused: a split
 * retires the parent and creates two children with brand-new ids, so ids climb past the count.
 * coll.partitions is always kept in hash-range order (routing + hash bar rely on that).
 */
function newPartition(id, min, max) {
  return { id, min, max, buckets: new Map(), docCount: 0, ruSpent: 0 }
}

export function createCollection({ shardKey, ru, costModel = DEFAULT_COST_MODEL }) {
  if (!SHARD_KEY_OPTIONS.includes(shardKey)) return { ok: false, error: `Unknown shard key: ${shardKey}` }
  const ruError = validateRu(ru, { shardKey })
  if (ruError) return { ok: false, error: ruError }

  const count = partitionsNeeded(ru, shardKey)
  const partitions = []
  for (let i = 0; i < count; i++) {
    partitions.push(newPartition(i, Math.floor((i * HASH_SPACE) / count), Math.floor(((i + 1) * HASH_SPACE) / count)))
  }
  const indexes = [{ name: '_id_', fields: ['_id'], kind: 'default' }]
  if (shardKey && shardKey !== '_id') indexes.push({ name: `${shardKey}_1`, fields: [shardKey], kind: 'shard key' })

  const collection = {
    shardKey, ru, highestRu: ru, partitions, indexes,
    nextPartitionId: count, totalRuSpent: 0, docCount: 0,
    costModel: { ...costModel },
  }
  return { ok: true, collection }
}

/** Change one RU cost; applies to operations from now on. */
export function setCost(coll, key, value) {
  if (!Object.hasOwn(DEFAULT_COST_MODEL, key) || !(value >= 0)) return { ok: false, error: `Invalid cost: ${key} = ${value}` }
  coll.costModel[key] = value
  return { ok: true }
}

export const shardValueOf = (coll, doc) => (coll.shardKey ? String(doc[coll.shardKey]) : UNSHARDED_BUCKET)
export const hashOf = (coll, value) => (coll.shardKey ? murmur3(value) : null)

export function ownerOf(coll, hash) {
  if (coll.shardKey === null) return coll.partitions[0]
  return coll.partitions.find((p) => hash >= p.min && hash < p.max)
}

export function charge(coll, partition, ru) {
  partition.ruSpent = round2(partition.ruSpent + ru)
  coll.totalRuSpent = round2(coll.totalRuSpent + ru)
}

export function* allDocs(coll) {
  for (const partition of coll.partitions) {
    for (const bucket of partition.buckets.values()) yield* bucket.docs
  }
}

export function distinctValues(coll, field, limit = 200) {
  const values = new Set()
  for (const doc of allDocs(coll)) {
    values.add(doc[field])
    if (values.size >= limit) break
  }
  return [...values]
}

// ---------------------------------------------------------------------------
// Documents + inserts
// ---------------------------------------------------------------------------

/** One enrollment: a student in a course. _id joins the two, so it is unique per pair. */
export function buildDoc({ studentId, courseName, status }) {
  const student = String(studentId ?? '').trim()
  const course = String(courseName ?? '').trim()
  if (!student || !course) return { ok: false, error: 'studentId and courseName are required.' }
  if (!STATUSES.includes(status)) return { ok: false, error: `status must be one of ${STATUSES.join(', ')}.` }
  return { ok: true, doc: { _id: docId(student, course), studentId: student, courseName: course, status } }
}

export function insertCost(coll) {
  const { insertBase, insertPerIndex } = coll.costModel
  const extra = coll.indexes.length - 1
  const ru = round2(insertBase + insertPerIndex * extra)
  return { ru, formula: `${insertBase} base + ${insertPerIndex} x ${extra} extra index(es) = ${ru} RU` }
}

/** Other shard key values that already hold a doc with this _id (allowed in Cosmos). */
function sameIdElsewhere(coll, id, shardValue) {
  const found = []
  for (const partition of coll.partitions) {
    for (const [value, bucket] of partition.buckets) {
      if (value !== shardValue && bucket.ids.has(id)) found.push(value)
    }
  }
  return found
}

export function insert(coll, doc, { checkElsewhere = true } = {}) {
  const shardValue = shardValueOf(coll, doc)
  const hash = hashOf(coll, shardValue)
  const partition = ownerOf(coll, hash)
  const base = { partitionId: partition.id, hash, shardValue }

  let bucket = partition.buckets.get(shardValue)
  if (bucket && bucket.ids.has(doc._id)) {
    return { ...base, ok: false, code: 'E11000',
      error: `E11000 duplicate key: _id '${doc._id}' already exists in this logical partition.` }
  }
  const elsewhere = checkElsewhere && coll.shardKey ? sameIdElsewhere(coll, doc._id, shardValue) : []

  if (!bucket) {
    bucket = { hash, docs: [], ids: new Set() }
    partition.buckets.set(shardValue, bucket)
  }
  bucket.docs.push(doc)
  bucket.ids.add(doc._id)
  partition.docCount += 1
  coll.docCount += 1

  const cost = insertCost(coll)
  charge(coll, partition, cost.ru)
  return {
    ...base, ok: true, logicalSize: bucket.docs.length, newLogicalPartition: bucket.docs.length === 1,
    indexes: coll.indexes.map((i) => i.name), ru: cost.ru, formula: cost.formula, sameIdElsewhere: elsewhere,
  }
}

/** Bulk insert, plus the "bottleneck" estimate: RU per partition / that partition's RU/s budget. */
export function insertMany(coll, docs) {
  const perPartition = new Map(coll.partitions.map((p) => [p.id, { docs: 0, ru: 0, values: new Set() }]))
  const errors = []
  let inserted = 0
  for (const doc of docs) {
    const result = insert(coll, doc, { checkElsewhere: false })
    if (!result.ok) { errors.push(result.error); continue }
    inserted += 1
    const row = perPartition.get(result.partitionId)
    row.docs += 1
    row.ru = round2(row.ru + result.ru)
    row.values.add(result.shardValue)
  }

  const budget = perPartitionRu(coll)
  const rows = coll.partitions.map((p) => {
    const { docs: count, ru, values } = perPartition.get(p.id)
    return { partitionId: p.id, docs: count, ru, logicalWritten: values.size,
      share: inserted ? (count / inserted) * 100 : 0, seconds: ru / budget }
  })
  const bottleneck = rows.reduce((worst, r) => (r.seconds > worst.seconds ? r : worst), rows[0])
  const totalRu = round2(rows.reduce((sum, r) => sum + r.ru, 0))
  return {
    inserted, failed: errors.length, errors: errors.slice(0, 5), rows, totalRu,
    bottleneckId: bottleneck.docs ? bottleneck.partitionId : null,
    seconds: bottleneck.seconds, idealSeconds: totalRu / coll.ru, idealShare: 100 / coll.partitions.length,
  }
}

// ---------------------------------------------------------------------------
// Indexes
// ---------------------------------------------------------------------------

export function addIndex(coll, fields) {
  if (!Array.isArray(fields) || fields.length === 0) return { ok: false, error: 'Pick at least one field.' }
  if (fields.some((f) => !FIELDS.includes(f))) return { ok: false, error: `Fields must be from: ${FIELDS.join(', ')}.` }
  if (new Set(fields).size !== fields.length) return { ok: false, error: 'A field can appear only once in an index.' }
  const key = fields.join(',')
  const existing = coll.indexes.find((i) => i.fields.join(',') === key)
  if (existing) return { ok: false, error: `Index on the same fields already exists: ${existing.name}.` }
  const index = { name: indexName(fields), fields: [...fields], kind: 'custom' }
  coll.indexes.push(index)
  return { ok: true, index }
}

// ---------------------------------------------------------------------------
// Scaling: splits on the way up, nothing on the way down
// ---------------------------------------------------------------------------

/**
 * Cut the widest hash range in half: the parent retires, two children get new range ids.
 * Logical partitions move whole; they never split. Returns a record of what happened.
 * Which partition splits, and where, is a simplification: Cosmos picks split points itself.
 */
function splitWidest(coll) {
  const index = coll.partitions.reduce(
    (best, p, i, all) => ((p.max - p.min) > (all[best].max - all[best].min) ? i : best), 0)
  const parent = coll.partitions[index]
  const mid = parent.min + Math.floor((parent.max - parent.min) / 2)
  const left = newPartition(coll.nextPartitionId++, parent.min, mid)
  const right = newPartition(coll.nextPartitionId++, mid, parent.max)

  for (const [value, bucket] of parent.buckets) {
    const child = bucket.hash < mid ? left : right
    child.buckets.set(value, bucket)
    child.docCount += bucket.docs.length
  }
  coll.partitions.splice(index, 1, left, right)
  return {
    parent: { id: parent.id, min: parent.min, max: parent.max, docs: parent.docCount, logical: parent.buckets.size },
    mid, sharePct: ((parent.max - parent.min) / HASH_SPACE) * 100,
    children: [left, right].map((c) => ({ id: c.id, min: c.min, max: c.max, docs: c.docCount, logical: c.buckets.size })),
  }
}

/** One row per partition that existed before scaling: which partitions now cover its range. */
function describeSplits(coll, before) {
  return before.map((old) => {
    const now = coll.partitions.filter((p) => p.min >= old.min && p.max <= old.max)
    return {
      oldId: old.id, oldMin: old.min, oldMax: old.max, docs: old.docs,
      split: !(now.length === 1 && now[0].id === old.id), newIds: now.map((p) => p.id),
    }
  })
}

export function scale(coll, newRu) {
  const error = validateRu(newRu, coll)
  if (error) return { ok: false, error }
  const snapshot = coll.partitions.map((p) => ({ id: p.id, min: p.min, max: p.max, docs: p.docCount }))
  const before = { ru: coll.ru, partitions: coll.partitions.length, perPartition: perPartitionRu(coll) }
  const target = partitionsNeeded(newRu, coll.shardKey)
  const splits = []
  while (coll.partitions.length < target) splits.push(splitWidest(coll))
  coll.ru = newRu
  coll.highestRu = Math.max(coll.highestRu, newRu)

  const oldIds = new Set(snapshot.map((p) => p.id))
  const after = { ru: coll.ru, partitions: coll.partitions.length, perPartition: perPartitionRu(coll) }
  return {
    ok: true, before, after, splits, groups: splits.length ? describeSplits(coll, snapshot) : [],
    newPartitionIds: coll.partitions.filter((p) => !oldIds.has(p.id)).map((p) => p.id),
    starved: isStarved(coll), minRu: minRu(coll.highestRu),
  }
}
