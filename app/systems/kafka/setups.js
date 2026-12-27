// One ready-made setup per concept. "Open simulator" on the Concepts tab runs it, so only the thing
// the concept's "Try it" is about is left to do. Keys are concept ids (concepts.js).
//
//   steps     run through engine/setup.js, from an empty simulator; each one is logged
//   form      pre-fills the setup card: { brokers } before the cluster starts, { topic } after
//   panel     the operations tab to open: produce, consume, run or brokers
//   stage     the tab to open in the middle: brokers (when left out), topics or groups
//   settings  changes the log does not show (rates, batch sizes), stated in the explanation
//   next      what to do now, shown above the simulator until dismissed
//
// engine.test.js runs every setup and checks the state each `next` relies on.

const cluster = ['cluster', { brokers: 3 }]
const orders = (change = {}) => ['topic', { name: 'orders', partitions: 6, replicationFactor: 3, minIsr: 2, ...change }]
const producer = (acks = 'all') => ['producer', { topic: 'orders', acks }]
const group = (id, change = {}) => ['group', { id, topic: 'orders', offsetReset: 'earliest', ...change }]
const consumer = (groupId) => ['consumer', { group: groupId }]

export const setups = {
  broker: {
    steps: [],
    form: { brokers: '3' },
    next: 'Pick a broker count and press Start cluster. Each row that appears is one broker.',
  },
  topic: {
    steps: [cluster],
    form: { topic: { name: 'orders' } },
    next: 'Press Create topic. Then open a broker on the Brokers tab (next to Topics) to see the partitions of `orders` it holds, all in one colour.',
  },
  partition: {
    steps: [cluster],
    form: { topic: { name: 'orders', partitions: '6', replicationFactor: '3' } },
    next: 'Press Create topic, then check on the Brokers tab (next to Topics) that each broker leads two of the 6 partitions.',
  },
  'replication-factor': {
    steps: [cluster],
    form: { topic: { name: 'orders', replicationFactor: '4' } },
    next: 'Press Create topic: Kafka refuses replication factor 4 on 3 brokers. Set RF to 3, create the topic again, then open the brokers on the Brokers tab (next to Topics) and count the copies of `orders-0`.',
  },
  isr: {
    steps: [cluster, orders()],
    panel: 'brokers',
    stage: 'topics',
    next: 'Stop a broker and watch the ISR in each partition row shrink. Then open that broker on the Brokers tab (next to Topics) to see its replicas dashed.',
  },
  'broker-failure': {
    steps: [cluster, orders()],
    panel: 'brokers',
    stage: 'topics',
    next: 'Stop broker 1, then broker 2, then broker 3, and start broker 1 again. Partitions stay offline until the broker that was last in sync returns.',
  },
  producer: {
    steps: [cluster, orders(), producer()],
    panel: 'produce',
    stage: 'topics',
    next: 'Open the settings of `producer-1` (the gear), pick one key, save and press Send. Then switch to many keys and Send again. Watch which partition logs grow.',
  },
  acks: {
    steps: [cluster, orders({ partitions: 3 }), producer('all'), producer('1')],
    panel: 'brokers',
    stage: 'topics',
    next: 'Stop two brokers, then on the Produce tab send from `producer-1` (`acks=all`) and from `producer-2` (`acks=1`). The first is refused, the second is written to the leader alone.',
  },
  'producer-failure': {
    steps: [cluster, orders({ partitions: 3 }), producer(), producer(), group('billing'), consumer('billing')],
    panel: 'produce',
    stage: 'groups',
    next: 'Crash `producer-1`, then keep sending from `producer-2`. No leader moves and the group does not rebalance.',
  },
  'consumer-group': {
    steps: [
      cluster, orders({ partitions: 3 }), producer(), ['produce', { producer: 'producer-1', count: 12 }],
      group('billing'), consumer('billing'), consumer('billing'), consumer('billing'),
    ],
    panel: 'consume',
    stage: 'groups',
    next: 'Add a consumer to `billing`. The fourth consumer gets no partition and sits idle as a spare. Then create a second group, add one consumer and press Poll all: it reads all 12 records again.',
  },
  offsets: {
    steps: [
      cluster, orders({ partitions: 1 }), producer(), ['produce', { producer: 'producer-1', count: 10, keyMode: 'fixed', key: 'user-1' }],
      group('billing'), consumer('billing'), ['configureConsumer', { group: 'billing', consumer: 'consumer-1', maxPollRecords: 4 }],
    ],
    panel: 'consume',
    stage: 'groups',
    settings: ['`consumer-1` has `max.poll.records=4`, so each poll returns up to 4 records.'],
    next: 'Open `billing` on the Consumer groups tab, then poll `consumer-1` twice and watch Committed, Position and Lag in the group\'s table. Then crash it, press Session timeout and add a new consumer: it starts again at offset 4.',
  },
  'consumption-rate': {
    steps: [
      cluster, orders({ partitions: 3 }), producer(), ['configureProducer', { producer: 'producer-1', rate: 40 }],
      group('billing'), consumer('billing'), ['configureConsumer', { group: 'billing', consumer: 'consumer-1', rate: 10 }],
    ],
    panel: 'run',
    stage: 'groups',
    settings: ['`producer-1` sends 40 records/s in runs.', '`consumer-1` processes 10 records/s.'],
    next: 'Press Run 1 min and watch the lag climb by about 30 records a second. Then open the settings of `consumer-1` (the gear) in the Consume tab and raise its rate, or add consumers, and run again.',
  },
  'max-poll-interval': {
    steps: [
      cluster, orders({ partitions: 3 }), producer(),
      group('billing', { maxPollIntervalMs: 20000 }), consumer('billing'),
      ['configureConsumer', { group: 'billing', consumer: 'consumer-1', rate: 3, maxPollRecords: 100 }],
    ],
    panel: 'run',
    stage: 'groups',
    settings: [
      '`billing` has `max.poll.interval.ms` of 20 s.',
      '`consumer-1` processes 3 records/s with `max.poll.records=100`, so a full batch takes about 33 s.',
      '`producer-1` sends 20 records/s in runs.',
    ],
    next: 'Press Run 1 min. Once a full batch takes longer than 20 s, `consumer-1` is removed from the group and rejoins after it finishes.',
  },
  rebalance: {
    steps: [
      cluster, orders(),
      group('billing', { strategy: 'range' }), consumer('billing'), consumer('billing'), consumer('billing'),
      group('analytics', { strategy: 'cooperative-sticky' }), consumer('analytics'), consumer('analytics'), consumer('analytics'),
    ],
    panel: 'consume',
    stage: 'groups',
    next: 'Press Leave on `consumer-1` in `billing` (range), then on `consumer-4` in `analytics` (cooperative sticky). Compare how many partitions moved in each rebalance.',
  },
  'consumer-failure': {
    steps: [
      cluster, orders({ partitions: 3 }), producer(), ['produce', { producer: 'producer-1', count: 12 }],
      group('billing'), consumer('billing'), consumer('billing'),
    ],
    panel: 'consume',
    stage: 'groups',
    next: 'Press Poll on `consumer-1`, then Crash it, then press Session timeout. Read which records `consumer-2` gets again.',
  },
}
