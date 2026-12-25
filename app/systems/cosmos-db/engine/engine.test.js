import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import * as S from './index.js'

const make = (shardKey, ru) => {
  const result = S.createCollection({ shardKey, ru })
  assert.ok(result.ok, result.error)
  return result.collection
}
const doc = (studentId, courseName, status = 'ENROLLED') => S.buildDoc({ studentId, courseName, status }).doc
const coversHashSpace = (coll) => {
  assert.equal(coll.partitions[0].min, 0)
  assert.equal(coll.partitions.at(-1).max, S.HASH_SPACE)
  for (let i = 1; i < coll.partitions.length; i++) assert.equal(coll.partitions[i].min, coll.partitions[i - 1].max)
}

describe('hash', () => {
  test('matches published MurmurHash3 x86 32-bit vectors', () => {
    assert.equal(S.murmur3(''), 0)
    assert.equal(S.murmur3('', 1), 0x514e28b7)
    assert.equal(S.murmur3('hello'), 0x248bfa47)
    assert.equal(S.murmur3('The quick brown fox jumps over the lazy dog'), 0x2e4ff723)
  })

  test('formats hashes as 8-digit hex and clamps the exclusive end', () => {
    assert.equal(S.toHex(0x1f), '0x0000001F')
    assert.equal(S.toHex(S.HASH_SPACE), '0xFFFFFFFF')
  })
})

describe('creating a collection', () => {
  test('one physical partition per 10,000 RU/s, covering the whole hash space', () => {
    const coll = make('studentId', 40000)
    assert.equal(coll.partitions.length, 4)
    assert.equal(S.perPartitionRu(coll), 10000)
    coversHashSpace(coll)
  })

  test('indexes _id and the shard key by default', () => {
    assert.deepEqual(make('studentId', 400).indexes.map((i) => i.name), ['_id_', 'studentId_1'])
    assert.deepEqual(make('_id', 400).indexes.map((i) => i.name), ['_id_'])
  })

  test('an unsharded collection is one partition and cannot pass 10,000 RU/s', () => {
    assert.equal(make(null, 10000).partitions.length, 1)
    assert.equal(S.createCollection({ shardKey: null, ru: 10100 }).ok, false)
  })

  test('rejects RU/s that are not a multiple of 100, or below 400', () => {
    assert.equal(S.createCollection({ shardKey: 'studentId', ru: 450 }).ok, false)
    assert.equal(S.createCollection({ shardKey: 'studentId', ru: 300 }).ok, false)
  })
})

describe('inserting', () => {
  test('a document goes to the partition that owns the hash of its shard key value', () => {
    const coll = make('studentId', 40000)
    const r = S.insert(coll, doc('20410877', 'Data Structures'))
    assert.ok(r.ok)
    const owner = coll.partitions.find((p) => p.id === r.partitionId)
    assert.equal(r.hash, S.murmur3('20410877'))
    assert.ok(r.hash >= owner.min && r.hash < owner.max)
    assert.equal(owner.buckets.get('20410877').docs.length, 1)
  })

  test('_id is unique per shard key value, not across the collection', () => {
    const coll = make('status', 400)
    const first = doc('1', 'a', 'ENROLLED')
    assert.ok(S.insert(coll, first).ok)
    const duplicate = S.insert(coll, first)
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.code, 'E11000')
    const sameIdOtherKey = S.insert(coll, doc('1', 'a', 'DROPPED'))
    assert.ok(sameIdOtherKey.ok)
    assert.deepEqual(sameIdOtherKey.sameIdElsewhere, ['ENROLLED'])
  })

  test('each extra index adds to the insert cost', () => {
    const coll = make('studentId', 400)
    const before = S.insertCost(coll).ru
    assert.ok(S.addIndex(coll, ['courseName']).ok)
    assert.equal(S.insertCost(coll).ru, before + S.DEFAULT_COST_MODEL.insertPerIndex)
  })

  test('a single shard key value sends a whole bulk load to one partition', () => {
    const coll = make('courseName', 40000)
    const generated = S.enrollOneCourse({ courseName: 'Data Structures', students: 500, seed: 1 })
    const r = S.insertMany(coll, generated.docs)
    assert.equal(r.inserted, 500)
    assert.equal(r.rows.filter((row) => row.docs > 0).length, 1)
    assert.equal(r.rows.find((row) => row.partitionId === r.bottleneckId).share, 100)
  })
})

describe('scaling', () => {
  test('scaling up splits until there are ROUNDUP(RU/s / 10,000) partitions, with new range ids', () => {
    const coll = make('studentId', 40000)
    S.insertMany(coll, S.enrollStudentsInCourses({ students: 200, courses: 5, seed: 7 }).docs)
    const r = S.scale(coll, 45000)
    assert.ok(r.ok)
    assert.equal(coll.partitions.length, 5)
    assert.equal(r.splits.length, 1)
    assert.deepEqual(r.newPartitionIds, [4, 5])
    assert.ok(!coll.partitions.some((p) => p.id === r.splits[0].parent.id), 'the parent retires')
    coversHashSpace(coll)
    assert.equal(coll.partitions.reduce((sum, p) => sum + p.docCount, 0), 1000, 'no document is lost')
  })

  test('a logical partition moves whole during a split', () => {
    const coll = make('studentId', 10000)
    S.insertMany(coll, S.enrollStudentsInCourses({ students: 50, courses: 4, seed: 3 }).docs)
    S.scale(coll, 80000)
    for (const p of coll.partitions) {
      for (const bucket of p.buckets.values()) {
        assert.equal(bucket.docs.length, 4)
        assert.ok(bucket.hash >= p.min && bucket.hash < p.max)
      }
    }
  })

  test('scaling down keeps every partition and shrinks each one\'s share', () => {
    const coll = make('studentId', 10000)
    S.scale(coll, 50000)
    const r = S.scale(coll, 10000)
    assert.ok(r.ok)
    assert.equal(coll.partitions.length, 5)
    assert.equal(S.perPartitionRu(coll), 2000)
    assert.equal(r.starved, true)
  })

  test('the floor is 1% of the highest RU/s ever provisioned, and never below 400', () => {
    assert.equal(S.minRu(10000), 400)
    assert.equal(S.minRu(100000), 1000)
    const coll = make('studentId', 400)
    S.scale(coll, 100000)
    assert.equal(S.scale(coll, 900).ok, false)
    assert.ok(S.scale(coll, 1000).ok)
  })
})

describe('reading', () => {
  const loaded = () => {
    const coll = make('studentId', 40000)
    S.insertMany(coll, S.enrollStudentsInCourses({ students: 40, courses: 10, seed: 11 }).docs)
    return coll
  }
  const sample = (coll) => S.allDocs(coll).next().value

  test('a filter with the shard key asks one partition', () => {
    const coll = loaded()
    const r = S.runQuery(coll, [{ field: 'studentId', values: [sample(coll).studentId] }])
    assert.equal(r.routing.kind, 'single')
    assert.equal(r.perPartition.filter((row) => row.asked).length, 1)
    assert.equal(r.totalReturned, 10)
  })

  test('a filter without the shard key fans out to every partition', () => {
    const coll = loaded()
    const r = S.runQuery(coll, [{ field: 'courseName', values: [sample(coll).courseName] }])
    assert.equal(r.routing.kind, 'fanout')
    assert.equal(r.perPartition.filter((row) => row.asked).length, 4)
    assert.equal(r.plan.type, 'COLLSCAN')
    assert.equal(r.totalReturned, 40)
  })

  test('_id plus the shard key is a point read', () => {
    const coll = loaded()
    const d = sample(coll)
    const r = S.runQuery(coll, [{ field: '_id', values: [d._id] }, { field: 'studentId', values: [d.studentId] }])
    assert.equal(r.point, true)
    assert.equal(r.totalRu, S.DEFAULT_COST_MODEL.pointRead)
  })

  test('an index is used only when the filter has its first field', () => {
    const coll = loaded()
    S.addIndex(coll, ['studentId', 'courseName'])
    const conditions = (fields) => S.normalizeConditions(fields.map((field) => ({ field, values: 'x' }))).conditions
    assert.equal(S.choosePlan(coll, conditions(['studentId', 'courseName'])).index, 'idx_studentId_1_courseName_1')
    assert.equal(S.choosePlan(coll, conditions(['courseName'])).type, 'COLLSCAN')
  })
})

describe('rate limiting', () => {
  test('one hot shard key value has a ceiling that more RU/s cannot lift', () => {
    const coll = make('courseName', 40000)
    const result = S.insertMany(coll, S.enrollOneCourse({ courseName: 'p', students: 1000, seed: 2 }).docs)
    const load = S.bulkLoad(coll, result, 5000)
    assert.equal(load.status, 'throttled')
    assert.equal(load.ceilingRate, S.MAX_RU_PER_PARTITION / load.rows[0].ruPerUnit)
  })
})

describe('generator', () => {
  test('the same seed gives the same documents', () => {
    const a = S.enrollStudentsInCourses({ students: 5, courses: 3, seed: 42 })
    const b = S.enrollStudentsInCourses({ students: 5, courses: 3, seed: 42 })
    assert.deepEqual(a.docs, b.docs)
    assert.equal(a.docs.length, 15)
  })

  test('refuses more than 5,000 documents per run', () => {
    assert.equal(S.enrollStudentsInCourses({ students: 100, courses: 51, seed: 1 }).ok, false)
  })

  test('student ids are digit strings and courses are real names, never more than exist', () => {
    const all = S.enrollOneStudent({ studentId: '20410877', courses: S.COURSE_NAMES.length, seed: 5 })
    assert.equal(all.docs.length, S.COURSE_NAMES.length)
    assert.deepEqual(new Set(all.docs.map((d) => d.courseName)), new Set(S.COURSE_NAMES))
    assert.equal(S.enrollOneStudent({ studentId: '20410877', courses: S.COURSE_NAMES.length + 1, seed: 5 }).ok, false)
    const course = S.enrollOneCourse({ courseName: 'Data Structures', students: 50, seed: 6 })
    assert.ok(course.docs.every((d) => /^\d{8}$/.test(d.studentId) && typeof d.studentId === 'string'))
  })
})

describe('explanations', () => {
  test('scaling down says partitions stay and do not merge on their own', () => {
    const coll = make('studentId', 10000)
    S.scale(coll, 30000)
    const view = S.explainScale(coll, S.scale(coll, 10000))
    assert.match(view.steps.join(' '), /not merged back on their own/)
    assert.equal(view.notes[0].level, 'warn')
  })
})
