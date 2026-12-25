// Rate limiting (429) model. Pure data.
//
// Every physical partition gets an equal slice of the RU/s (max 10,000). Run an operation
// at `rate` per second and each partition must serve ruPerUnit x rate RU every second.
// If any partition needs more than its slice, Cosmos answers 429 (Mongo API error 16500,
// "Request rate is large") for the excess. Partitions never lend unused RU to each other.
// Steady state only: no burst capacity and no retry timing.

import { MAX_RU_PER_PARTITION, perPartitionRu } from './collection.js'

export const NEAR_LIMIT = 0.7
export const DEFAULT_RATES = Object.freeze({ bulk: 2000, read: 100 })
export const UNITS = Object.freeze({ bulk: 'docs/s', read: 'queries/s' })
export const MAX_RATE = 1000000

const statusOf = (utilization) => (utilization > 1 ? 'throttled' : utilization >= NEAR_LIMIT ? 'near' : 'ok')

/**
 * costs: [{ partitionId, ruPerUnit, logical }] where logical = how many logical partitions
 * feed that partition's load (1 means a single hot shard key value).
 */
export function assessLoad(coll, kind, costs, rate) {
  const budget = perPartitionRu(coll)
  const rows = costs.filter((c) => c.ruPerUnit > 0).map((c) => {
    const demand = c.ruPerUnit * rate
    const utilization = demand / budget
    return {
      partitionId: c.partitionId, ruPerUnit: c.ruPerUnit, logical: c.logical, demand, utilization,
      status: statusOf(utilization), rejectedPct: utilization > 1 ? (1 - 1 / utilization) * 100 : 0,
      maxRate: budget / c.ruPerUnit,
    }
  }).sort((a, b) => b.utilization - a.utilization)

  const limiting = rows[0] ?? null
  const totalRuPerUnit = rows.reduce((sum, r) => sum + r.ruPerUnit, 0)
  const singleKeyHotspot = Boolean(limiting && limiting.logical === 1)
  return {
    kind, unit: UNITS[kind], rate, budget, rows,
    status: limiting ? limiting.status : 'ok',
    limitingId: limiting?.partitionId ?? null,
    maxRate: limiting ? limiting.maxRate : Infinity,
    // Same total work spread perfectly over every partition's slice.
    evenMaxRate: totalRuPerUnit ? (budget * coll.partitions.length) / totalRuPerUnit : Infinity,
    // One logical partition always lives on ONE physical partition: more RU/s can't lift this.
    ceilingRate: singleKeyHotspot ? MAX_RU_PER_PARTITION / limiting.ruPerUnit : null,
  }
}

/** Sending the batch at `rate` docs/s: each partition gets its share of every second's docs. */
export function bulkLoad(coll, result, rate) {
  const costs = result.rows.map((r) => ({
    partitionId: r.partitionId, ruPerUnit: result.inserted ? r.ru / result.inserted : 0, logical: r.logicalWritten,
  }))
  const load = assessLoad(coll, 'bulk', costs, rate)
  const sendSeconds = result.inserted / rate
  return { ...load, docs: result.inserted, sendSeconds, finishSeconds: Math.max(sendSeconds, result.seconds) }
}

/** Running this query `rate` times a second: every asked partition pays its share each time. */
export function readLoad(coll, result, rate) {
  const routedValues = result.routing.hashes?.length ?? 0
  const costs = result.perPartition.filter((r) => r.asked).map((r) => ({
    partitionId: r.partitionId, ruPerUnit: r.ru, logical: routedValues === 1 ? 1 : null,
  }))
  return assessLoad(coll, 'read', costs, rate)
}
