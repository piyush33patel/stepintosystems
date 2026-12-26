// What the simulator relies on, split into rules that official documentation supports and places
// where it simplifies. Source ids refer to sources.js.
// NOT YET CHECKED against the docs: do that before the status is set to ready.

export const documented = [
  {
    text: 'A topic is split into partitions spread over brokers. Order is kept within a partition, not across the topic.',
    sources: ['introduction'],
  },
  {
    text: 'Each partition has one leader and zero or more followers. The replication factor is the total number of replicas, leader included.',
    sources: ['replication'],
  },
  {
    text: 'A topic cannot be created with a replication factor larger than the number of brokers.',
    sources: ['addTopic'],
  },
  {
    text: 'Topic names are at most 249 characters, because each partition is a folder named `<topic>-<partition>`.',
    sources: ['addTopic'],
  },
  {
    text: 'Only an in-sync replica can be elected leader. With `unclean.leader.election.enable=false` (the default), a partition with no in-sync replica left stays offline until one returns.',
    sources: ['replication', 'uncleanLeader'],
  },
  {
    text: 'With `acks=all`, a write is refused when the partition has fewer in-sync replicas than `min.insync.replicas`. The setting does not apply to `acks=0` or `acks=1`.',
    sources: ['availability', 'topicConfigs'],
  },
  {
    text: 'The producer default is `acks=all`. A keyed record goes to the partition picked by hashing the key; the hash is murmur2 and matches Kafka\'s own test values.',
    sources: ['producerConfigs', 'producerDesign'],
  },
  {
    text: 'Each partition is read by one consumer per group. Members beyond the partition count are idle.',
    sources: ['introduction', 'consumerDesign'],
  },
  {
    text: 'A crashed consumer is removed after `session.timeout.ms` (45 s by default) without a heartbeat, which starts a rebalance. A new owner resumes from the committed offset, so uncommitted records are delivered again.',
    sources: ['consumerConfigs', 'semantics'],
  },
  {
    text: '`auto.offset.reset` defaults to `latest`. The available assignment strategies include range, round robin and cooperative sticky.',
    sources: ['consumerConfigs'],
  },
  {
    text: '`max.poll.records` (default 500) caps the records one poll returns. A consumer that goes longer than `max.poll.interval.ms` (default 5 minutes) between polls leaves the group, which rebalances.',
    sources: ['consumerConfigs'],
  },
  {
    text: 'Leadership moves back to preferred replicas on its own when `auto.leader.rebalance.enable` is on (the default).',
    sources: ['brokerConfigs'],
  },
]

export const simplified = [
  'Replicas are placed with the classic rack-unaware round-robin (Kafka\'s `AdminUtils`), with a fixed starting broker and shift. Kafka chooses both at random, and KRaft controllers use a related placer (`StripedReplicaPlacer`), so a real cluster may pick different brokers.',
  'Replication is instant: every in-sync follower has every record as soon as the leader does, and a returning broker catches up at once. So the window in which `acks=1` can lose a record is not shown, and the high watermark always equals the log end.',
  'One Send is one batch. Records without a key go to one partition per batch, moving to the next partition with a leader each time. Real producers use the uniform sticky partitioner, which also weighs how busy each broker is.',
  'A failed send fails at once. A real producer retries until `delivery.timeout.ms` (2 minutes by default) runs out. Producer buffers, retries and idempotence are not modelled.',
  'Rebalances are instant, and both rounds of a cooperative rebalance happen in one step. Only the classic rebalance protocol is modelled, not the newer consumer protocol (KIP-848).',
  'Members are ordered by when they joined. Real range and round-robin assignment sort members by their member id, so the same group may get a different split.',
  'A poll returns up to `max.poll.records`, split evenly over the partitions with records waiting, and auto-commits on every poll. Real consumers also fetch by bytes, return partitions in fetch order, and auto-commit every `auto.commit.interval.ms` (5 s).',
  'Consumer speed is one number, the records per second its application processes. Real processing time varies per record, and fetching and network time are not modelled. Producer rates are steady, with no bursts.',
  'Runs advance in small time steps (0.1 s, or 1/600 of a long run). A batch still being processed when a run ends counts as finished, and a consumer removed for a slow batch rejoins by the end of the run.',
  'When one crashed consumer\'s session times out during a run, every crashed member of that group is removed in the same rebalance.',
  'The controller, the group coordinator and the `__consumer_offsets` topic are not drawn, and their failure is not modelled. Brokers have no racks, disks or limits.',
  'Preferred leader election runs when you click. Kafka checks every few minutes and only acts when a broker\'s imbalance passes a threshold.',
  'The simulator refuses `min.insync.replicas` above the replication factor. What real Kafka does with that setting has not been checked.',
  'Allowed name characters (ASCII letters, digits, `.`, `_`, `-`) come from Kafka\'s source, not the docs. The warning about mixing `.` and `_` is not shown.',
  'The simulator caps the cluster at 9 brokers, 8 topics, 24 partitions per topic, 4 producers and 3 groups per topic, 8 consumers per group, 20,000 records per partition, 200 records/s per producer and runs of up to 10 minutes from the buttons.',
]
