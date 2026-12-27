// The ideas behind the simulator, in the order you meet them. Each one cites sources.js ids and says
// where to see it in the simulator. `assumed` marks a statement the checked docs do not cover.
// Checked against the docs on 2026-12-26.

export const concepts = [
  {
    id: 'logical-partition',
    term: 'Logical partition',
    body: [
      'Every item with the same partition key value belongs to one logical partition. With `courseName` as the key, all enrollments for one course form one logical partition.',
      'A logical partition is also the boundary for transactions: a multi-item transaction can only touch items in a single logical partition. It can hold up to 20 GB.',
    ],
    sources: ['partitioning', 'limits'],
    tryIt: 'Load some data, then open any partition to see the logical partitions inside it.',
  },
  {
    id: 'physical-partition',
    term: 'Physical partition',
    body: [
      'Physical partitions are what Cosmos actually runs. Each one holds one or more logical partitions, can serve up to 10,000 RU/s and store up to 50 GB. Cosmos creates and manages them; you never pick one.',
      'Each physical partition is a replica set of at least four replicas, and the replicas together provide its throughput. The simulator shows a physical partition as one row and does not draw the replicas.',
    ],
    sources: ['partitioning'],
    tryIt: 'Create a collection: each row is one physical partition.',
  },
  {
    id: 'partition-key',
    term: 'Partition key (shard key)',
    body: [
      'The partition key is the property whose value decides where an item lives. It is set when the container is created and cannot be changed without moving the data to a new container.',
      'A good key has many distinct values and matches how you query. A key with few values, such as a status field, gives only that many logical partitions and tends to make some of them hot. A key with many values that queries never filter on spreads writes well but turns most reads into cross-partition queries.',
    ],
    note: 'The simulator uses the words of Azure Cosmos DB for MongoDB, where the partition key is called the shard key.',
    sources: ['partitioning'],
    tryIt: 'Start over with `status` as the shard key and load data: everything lands in at most three logical partitions, one per status.',
  },
  {
    id: 'hash-space',
    term: 'Hash space',
    body: [
      'Cosmos hashes each partition key value, and the range of possible hashes is divided evenly across the physical partitions. Each partition owns a slice of that range, and an item goes to whichever partition owns the hash of its key value.',
      'This is why similar-looking values can land far apart, and why adding partitions means cutting the range into more slices.',
    ],
    sources: ['partitioning'],
    tryIt: 'Watch the hash space bar at the top: each segment is one partition, each tick a logical partition.',
  },
  {
    id: 'request-units',
    term: 'Request units (RU/s)',
    body: [
      'A request unit is one currency for the CPU, IO and memory an operation needs. Every write, read and query costs RUs; reading one item of about 1 KB by its id and partition key costs one RU.',
      'With provisioned throughput you set RU/s in steps of 100, and they are split evenly across the physical partitions. A partition cannot borrow unused RU/s from another one.',
    ],
    sources: ['requestUnits', 'setThroughput', 'scalingThroughput'],
    tryIt: 'Create at 40,000 RU/s: four partitions get 10,000 RU/s each, shown beside the “Physical partitions” title.',
  },
  {
    id: 'hot-partition',
    term: 'Hot partitions and 429s',
    body: [
      'If the requests for the logical partitions on one physical partition need more than that partition’s share of RU/s, those requests are rate limited with HTTP 429, even if other partitions sit idle.',
      'You can retry, raise the throughput for the whole container, or choose a key that spreads the requests more evenly. A hot partition wastes throughput: you pay for RU/s on every partition while only one of them runs out.',
    ],
    sources: ['setThroughput', 'partitioning'],
    tryIt: 'Run “Fill one course” in the Bulk tab: every write goes to one partition and gets throttled.',
  },
  {
    id: 'split',
    term: 'Partition splits',
    body: [
      'When provisioned throughput or stored data outgrows the existing physical partitions, Cosmos splits partitions: one parent becomes two children, each owning part of its hash range.',
      'A logical partition is never cut in two. After a split, every item of one key value is still on the same physical partition; the split only changes which partition each logical partition maps to.',
    ],
    sources: ['partitioning', 'scalingThroughput'],
    tryIt: 'Scale from 40,000 to 100,000 RU/s and see the new rows and which logical partitions moved.',
  },
  {
    id: 'scale-down',
    term: 'Scaling down and merge',
    body: [
      'Lowering RU/s changes no partitions, so each one gets a smaller share. The lowest you can go is MAX(400, storage in GB × 1, highest RU/s ever ÷ 100).',
      'Partitions do not merge back on their own. Merging them is a separate, manual feature, in preview.',
    ],
    sources: ['scalingThroughput', 'limits', 'merge'],
    tryIt: 'After scaling up, scale down to 10,000 RU/s: the partition count stays and every row is marked starved.',
  },
  {
    id: 'routing',
    term: 'Point reads and cross-partition queries',
    body: [
      'A point read gives both the id and the partition key value, so it goes straight to one item. It is the cheapest read.',
      'A query that filters on the partition key is sent only to the partitions that hold those values. A query that does not is sent to every physical partition, which costs more RUs and adds latency.',
    ],
    sources: ['requestUnits', 'partitioning'],
    tryIt: 'In the Read tab, compare the presets “_id + shard key”, “courseName” and “studentId”.',
  },
  {
    id: 'indexes',
    term: 'Indexes',
    body: [
      'Indexes make queries cheaper but writes dearer: each indexed property adds to the RU cost of writing an item.',
      'In the simulator an index only helps a query that filters on its first field, and a query with no usable index scans every document on the partitions it visits.',
    ],
    assumed: 'The checked docs describe indexing for the NoSQL API, which indexes every property by default. The simulator follows the MongoDB API, where you add indexes yourself and the first-field rule applies. That part is not yet checked against the docs.',
    sources: ['requestUnits'],
    tryIt: 'Run a read on `studentId`, add an index on it in the Indexes tab, and run the read again.',
  },
]
