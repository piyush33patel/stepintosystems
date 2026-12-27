// The ideas behind the simulator, in the order you meet them. Each one cites sources.js ids and says
// where to see it in the simulator. `assumed` marks a statement the checked docs do not cover.
// NOT YET CHECKED against the docs: do that before the status is set to ready.

export const concepts = [
  {
    id: 'broker',
    term: 'Broker',
    body: [
      'Kafka runs as a cluster of one or more servers. The servers that store data are called brokers. Producers write to brokers and consumers read from them.',
      'A topic is split into partitions, and each broker stores copies of some of them. So one topic usually lives on many brokers, not on just one.',
    ],
    sources: ['introduction'],
    tryIt: 'Pick a broker count and start the cluster: each row is one broker.',
  },
  {
    id: 'topic',
    term: 'Topic',
    body: [
      'A topic is a named stream of events, like a folder for one kind of data: `orders`, `payments`, `page-views`. Producers write events to a topic and any number of consumers can read them.',
      'Events are not deleted when they are read. A topic keeps them for as long as its retention settings say.',
    ],
    sources: ['introduction'],
    tryIt: 'Create a topic called `orders`. Then open a broker on the Brokers tab (next to Topics) to see the partitions it holds, all in one colour.',
  },
  {
    id: 'partition',
    term: 'Partition',
    body: [
      'A topic is split into partitions, numbered from 0. Each partition is an ordered, append-only log, and partitions of one topic can live on different brokers, so a topic can grow beyond one machine and be read in parallel.',
      'Every record in a partition gets the next offset: 0, 1, 2 and so on. Order is guaranteed within a partition, not across a whole topic.',
    ],
    sources: ['introduction', 'addTopic'],
    tryIt: 'Create a topic with 6 partitions on 3 brokers, then see on the Brokers tab (next to Topics) that each broker leads two of them.',
  },
  {
    id: 'replication-factor',
    term: 'Replication factor',
    body: [
      'The replication factor is how many copies of each partition the cluster keeps, counting the original. With replication factor 3, every partition lives on three different brokers.',
      'One copy of each partition is the leader and the rest are followers that copy from it. Leaders are spread across brokers so the work is shared.',
      'The replication factor cannot be larger than the number of brokers, because two copies on one broker would not protect against losing that broker.',
    ],
    sources: ['introduction', 'replication'],
    tryIt: 'On 3 brokers, try replication factor 4: Kafka refuses. Then try 3, open the brokers on the Brokers tab (next to Topics) and count the copies of `orders-0`.',
  },
  {
    id: 'isr',
    term: 'In-sync replicas (ISR)',
    body: [
      'The in-sync replicas are the copies of a partition that are fully caught up with its leader, the leader included. A follower that falls behind or whose broker stops is removed from the ISR, and added back once it has caught up.',
      'Only an in-sync replica can become leader. That is what makes an acknowledged record safe: every replica that could take over already has it.',
    ],
    sources: ['replication'],
    tryIt: 'Stop a broker and watch the ISR in each partition row shrink. Then open that broker on the Brokers tab (next to Topics) to see its replicas dashed.',
  },
  {
    id: 'broker-failure',
    term: 'Broker failure and leader election',
    body: [
      'When a broker stops, the controller removes it from every ISR. Each partition it led gets a new leader: the next in-sync replica. Producers and consumers find the new leader and carry on from the same offsets.',
      'If a partition loses all its in-sync replicas it goes offline: no reads, no writes. Kafka will not make an out-of-sync replica leader by default (`unclean.leader.election.enable=false`), because it could be missing records that were acknowledged. It waits for the last in-sync replica to come back.',
      'When a broker returns, its replicas catch up and rejoin the ISR, but leadership moves back to them only through preferred leader election, which Kafka runs on its own every few minutes.',
    ],
    sources: ['replication', 'uncleanLeader', 'brokerConfigs'],
    tryIt: 'Stop broker 1, then broker 2, then broker 3, and start broker 1 again. Partitions stay offline until the broker that was last in sync returns.',
  },
  {
    id: 'producer',
    term: 'Producer and partitioner',
    body: [
      'A producer writes records to a topic. It asks the cluster which broker leads each partition and sends every record straight to that leader.',
      'A record with a key goes to the partition chosen by hashing the key (murmur2, modulo the partition count), so the same key always lands on the same partition and stays in order. Records without a key are spread across partitions, a batch at a time.',
    ],
    sources: ['producerDesign', 'producerConfigs'],
    tryIt: 'Send records with one key, then with many keys, and watch which partition logs grow.',
  },
  {
    id: 'acks',
    term: 'acks and min.insync.replicas',
    body: [
      '`acks` is how long a producer waits before treating a record as sent: `acks=all` waits for every in-sync replica (the default), `acks=1` waits for the leader only, `acks=0` does not wait.',
      '`min.insync.replicas` is the smallest number of in-sync replicas a partition must have to accept an `acks=all` write. With fewer, the write is refused with `NOT_ENOUGH_REPLICAS`. `min.insync.replicas=1` accepts the write with only the leader in sync (the default), `min.insync.replicas=2` needs the leader and at least one follower, and a value equal to the replication factor needs every replica, so one broker down stops writes. It only applies to `acks=all`: with `acks=1` or `acks=0`, the leader accepts the write even when fewer replicas are in sync.',
      'With RF 3 and `min.insync.replicas=2`, writes survive one broker down and are refused with two down, rather than being kept on a single copy.',
    ],
    sources: ['availability', 'producerConfigs', 'topicConfigs'],
    tryIt: 'Create a topic with RF 3 and min ISR 2, stop two brokers, and send from an `acks=all` producer and an `acks=1` producer.',
  },
  {
    id: 'producer-failure',
    term: 'Producer failure',
    body: [
      'Brokers do not track producers, and producers belong to no group. A producer crashing changes nothing in the cluster: no leader moves, no rebalance happens, other producers keep writing and consumers keep reading.',
      'Records the brokers acknowledged are safe.',
    ],
    sources: ['producerDesign'],
    tryIt: 'Add two producers, crash one, and keep sending from the other.',
  },
  {
    id: 'consumer-group',
    term: 'Consumer and consumer group',
    body: [
      'A consumer is an application that reads records from a topic. It fetches them from each partition\'s leader in offset order and keeps track of how far it has read.',
      'A consumer group is a team of consumers that read a topic together, so the work is shared. Consumers that share a group id split a topic\'s partitions between them, and each partition is read by only one consumer in the group. A group can\'t use more consumers than there are partitions. Any extra consumers sit idle as spares.',
      'Different groups read the same topic independently. Each group sees every record and keeps its own offsets.',
    ],
    sources: ['introduction', 'consumerDesign'],
    tryIt: 'Create a group and add more consumers than the topic has partitions. Then create a second group.',
  },
  {
    id: 'offsets',
    term: 'Offsets, commits and lag',
    body: [
      'An offset is a record\'s number within its partition, counting from 0. The log end offset is the offset the next new record will get, so it grows every time a producer writes.',
      'A consumer\'s position is the offset of the next record it will read. The committed offset is how far the group has told Kafka it got. Kafka stores it for each group and partition, so whoever reads the partition next can carry on from there.',
      'With auto-commit (`enable.auto.commit=true`, the default), a poll first commits the position the consumer had already reached and then fetches new records. Real consumers commit at most every `auto.commit.interval.ms` (5 seconds). The simulator commits on every poll.',
      'Lag is the log end offset minus the committed offset, the number of records the group has not yet confirmed.',
      'When a consumer crashes, its partitions restart from the committed offset, so records it read after the last commit are delivered again. This is why a Kafka consumer delivers records at least once, and why processing should cope with duplicates.',
      '`auto.offset.reset` decides where a group starts on a partition it has no committed offset for. `earliest` starts at offset 0. `latest` (the default) starts at the log end offset and reads only records written after that.',
      'Here is an example. Partition `orders-0` holds 10 records with offsets 0 to 9, so its log end offset is 10. A new group starts reading it with `auto.offset.reset=earliest`, so it begins at offset 0. Its consumer has `max.poll.records=4`, so each poll returns up to 4 records.',
      'The first poll returns records 0 to 3, and the position moves to 4. The second poll first commits 4 and then returns records 4 to 7, and the position moves to 8. Lag is now 10 − 4 = 6.',
      'The consumer then crashes while it is processing records 4 to 7. Its replacement starts from the committed offset, 4, not from the position, 8, so records 4 to 7 are read a second time. Had the group used `latest`, it would have started at 10 and read none of the 10 records.',
    ],
    sources: ['consumerDesign', 'consumerConfigs', 'semantics'],
    tryIt: 'Create a group with `auto.offset.reset=earliest`, add a consumer and set its `max.poll.records` to 4. Send 10 records with one key, open the group on the Consumer groups tab, poll twice and watch Committed, Position and Lag in the group\'s table. Then crash the consumer, press Session timeout and add a new consumer: it starts again at offset 4.',
  },
  {
    id: 'consumption-rate',
    term: 'Consumption rate, batches and lag',
    body: [
      'A consumer works in a loop: poll, process what came back, poll again. One poll returns at most `max.poll.records` records (500 by default) across the consumer\'s partitions: that is its batch.',
      'How fast a group reads is set by how fast its consumers can process. If records arrive faster than the group\'s consumers can handle them together, lag grows by the difference every second; if they are faster, lag shrinks. Adding consumers helps only up to one per partition, and a partition that gets more traffic than one consumer can handle holds the group back however many consumers there are.',
      'Bigger batches mean fewer polls, but the committed offset trails further behind, so more records are read twice when a consumer fails.',
    ],
    sources: ['consumerConfigs', 'consumerDesign'],
    tryIt: 'Set the producer to 40/s and one consumer to 10/s, then Run 1 min and watch lag climb. Raise the consumer\'s rate, or add consumers, and run again.',
  },
  {
    id: 'max-poll-interval',
    term: 'max.poll.interval.ms',
    body: [
      '`max.poll.interval.ms` (5 minutes by default) is the longest a consumer may go between two polls. One that takes longer, usually because a batch is too big for how slowly it processes, is considered stuck: its client leaves the group and the group rebalances.',
      'It has not committed the batch it was working on, so those records go to other consumers and are read again. When it finally polls, it joins again, which is another rebalance. A consumer that keeps doing this causes a rebalance storm.',
    ],
    sources: ['consumerConfigs'],
    tryIt: 'In a group with max.poll.interval 20 s, give a consumer rate 3/s and max.poll.records 100, then Run 1 min.',
  },
  {
    id: 'rebalance',
    term: 'Rebalancing',
    body: [
      'A rebalance shares the partitions out again among a group\'s members. It happens when a consumer joins, leaves, or is declared dead.',
      'The assignment strategy decides who gets what. Range gives each consumer a block of consecutive partitions; round robin deals them out in turn; both are eager, so every member gives up all its partitions and stops reading during the rebalance. Cooperative sticky keeps as many partitions where they are as it can and only stops the ones that move.',
    ],
    sources: ['consumerConfigs', 'consumerDesign'],
    tryIt: 'Make two groups with 6 partitions and 3 consumers, one range and one cooperative sticky. Remove the same consumer from each and compare how many partitions moved.',
  },
  {
    id: 'consumer-failure',
    term: 'Consumer failure',
    body: [
      'A consumer that shuts down cleanly commits its offsets and leaves the group, which rebalances at once. Nothing is read twice.',
      'A consumer that crashes says nothing. The group only notices when its heartbeats stop for `session.timeout.ms` (45 seconds by default); until then its partitions are not read and lag grows. After the rebalance, the new owner starts from the last committed offset, so records the crashed consumer read but did not commit are delivered again. This is why Kafka consumers are at-least-once by default.',
    ],
    sources: ['consumerConfigs', 'semantics'],
    tryIt: 'Poll once, crash the consumer, then click Session timeout and read which records are delivered again.',
  },
]
