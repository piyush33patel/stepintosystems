// What the simulator relies on, split into rules that official documentation supports and places
// where it simplifies. Source ids refer to sources.js. Checked against the docs on 2026-12-26.

export const documented = [
  {
    text: 'Each physical partition serves at most 10,000 RU/s. A logical partition (one partition key value) always lives on one physical partition, so one key value is also capped at 10,000 RU/s.',
    sources: ['partitioning', 'limits'],
  },
  {
    text: 'Provisioned RU/s are spread evenly across physical partitions. Unused RU/s on one partition cannot be lent to another.',
    sources: ['scalingThroughput'],
  },
  {
    text: 'Scaling above partitions × 10,000 RU/s splits partitions until there are ROUNDUP(RU/s ÷ 10,000). Each split turns one parent into two children.',
    sources: ['scalingThroughput'],
  },
  {
    text: 'A logical partition never splits: after a physical split, all items with one key value are still on the same physical partition.',
    sources: ['partitioning'],
  },
  {
    text: 'Scaling down changes no partitions, so each one gets a smaller share. Partitions are not merged back on their own; merge is a separate, manual feature in preview.',
    sources: ['scalingThroughput', 'merge'],
  },
  {
    text: 'With manual throughput the lowest RU/s you can set is MAX(400, storage in GB × 1, highest RU/s ever ÷ 100).',
    sources: ['limits', 'scalingThroughput'],
  },
]

export const simplified = [
  'The hash is MurmurHash3 32-bit over the raw value. Real Cosmos uses its own hash over an effective partition key, so the ranges and owners here will not match a real account.',
  'A new collection starts with ROUNDUP(RU/s ÷ 10,000) partitions. This is an assumption: the docs checked do not give the starting count.',
  'A split always cuts the widest range exactly in half. Cosmos chooses which partitions split and where.',
  'Splits happen instantly. In Cosmos, a scale-up that needs splits is asynchronous and can take hours.',
  'The RU costs are teaching numbers, set in the Cost tab. Real charges depend on item size, indexing and the query.',
  'Storage is not modelled: no 50 GB per physical partition or 20 GB per logical partition limit, and no storage term in the minimum RU/s.',
  'The 429 check is a steady-state estimate per second. Burst capacity, retries and timing are not modelled.',
  'Reads use a small MongoDB-style planner (index prefix rule, IXSCAN or COLLSCAN), not the real query engine.',
  'Terms follow Azure Cosmos DB for MongoDB (RU): shard key, _id, E11000, error 16500.',
]
