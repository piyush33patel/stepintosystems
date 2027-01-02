// One ready-made setup per concept. "Open simulator" on the Concepts tab runs it, so only the thing
// the concept's "Try it" is about is left to do. Keys are concept ids (concepts.js).
//
//   steps     run through engine/setup.js, from an empty simulator; each one is logged
//   form      pre-fills { command } on the Commands tab or { fill } on the Load tab
//   panel     the operations tab to open: commands (when left out), load, nodes or settings
//   stage     the tab to open in the middle: nodes (when left out) or keys
//   settings  changes the log does not show (traffic), stated in the explanation
//   next      what to do now, shown above the simulator until dismissed
//
// engine.test.js runs every setup and checks the state each `next` relies on.

const KB = 1024
const single = (change = {}) => ['start', { masters: 1, replicas: 0, ...change }]
const cluster = (change = {}) => ['start', { masters: 3, replicas: 1, ...change }]
const run = (line) => ['command', line]
const fill = (prefix, count, ttl = 0) => ['fill', { prefix, count, valueSize: KB, ttl }]

export const setups = {
  keys: {
    steps: [single()],
    form: { command: 'SET user:1 Ada' },
    stage: 'keys',
    next: 'Run `SET user:1 Ada`, then `GET user:1`. Open the key on the Keys tab to see its size and when it was used.',
  },
  'data-types': {
    steps: [single(), run('HSET user:1 name Ada city London'), run('ZADD scores 120 ada 95 bob')],
    form: { command: 'ZADD scores 130 cleo' },
    stage: 'keys',
    next: 'Run `ZADD scores 130 cleo`, then `ZRANGE scores 0 -1 REV WITHSCORES`: Cleo is first. Then run `GET scores` to see a `WRONGTYPE` error.',
  },
  atomic: {
    steps: [single(), run('SET stock 10')],
    form: { command: 'DECR stock' },
    stage: 'keys',
    next: 'Run `DECR stock` twice. Each one reads, subtracts and stores in a single step, so two customers can never both get the last item.',
  },
  ttl: {
    steps: [single()],
    form: { command: 'SET session:42 token EX 10' },
    stage: 'keys',
    next: 'Run `SET session:42 token EX 10`, then `TTL session:42`. Press Run 10 s on the Load tab and run `GET session:42`: it is gone.',
  },
  'expired-keys': {
    steps: [single(), fill('long:', 4000, 3600), fill('short:', 4000, 10)],
    panel: 'load',
    next: 'Press Run 10 s. All 4,000 `short:` keys expire, but not all of them are removed right away: read how many are still in memory. Press Run 10 s again and the background check has caught up with most of them.',
  },
  maxmemory: {
    steps: [single({ maxmemory: 1024 * KB })],
    panel: 'load',
    form: { fill: { prefix: 'page:', count: 2000, valueSize: KB, ttl: 0 } },
    next: 'Press Write keys. About half of the 2,000 keys fit, and the rest is refused with `OOM`. Then try `SET a 1` and `GET page:1` on the Commands tab: only the read works.',
  },
  eviction: {
    steps: [single({ maxmemory: 1024 * KB, policy: 'allkeys-lru' }), fill('page:', 900), run('GET page:1')],
    panel: 'load',
    form: { fill: { prefix: 'page:', count: 500, valueSize: KB, ttl: 0 } },
    next: 'Press Write keys to add 500 more than fit. Then run `EXISTS page:1`: it is the oldest key, but it was read just now, so it stayed. Most of the keys around it, such as `page:2` to `page:9`, are gone.',
  },
  sampling: {
    steps: [single({ maxmemory: 200 * KB, policy: 'allkeys-random' }), ['traffic', { rate: 200, items: 1000, popularity: 'skewed', valueSize: KB, ttl: 0 }]],
    panel: 'load',
    settings: ['In runs, an application asks for 200 pages a second. There are 1,000 pages of 1 KB, and fewer than 200 fit in memory.'],
    next: 'Press Run 10 min and note the hit ratio. Then change the policy on the Settings tab to `allkeys-lru` and run again, and then to `allkeys-lfu`. Random is worst and LFU is best for this traffic.',
  },
  'cache-aside': {
    steps: [single(), ['traffic', { rate: 100, items: 1000, popularity: 'skewed', valueSize: KB, ttl: 60 }]],
    panel: 'load',
    settings: ['In runs, an application asks for 100 pages a second out of 1,000, some far more often than others. Cached pages live for 60 seconds.'],
    next: 'Press Run 1 min and watch the hit ratio climb as the cache fills. Run it once more. Then set the time to live of the pages to 5 seconds and run again: the hit ratio drops as the pages that were stored for longer run out.',
  },
  rdb: {
    steps: [single(), run('SET order:1 paid')],
    panel: 'nodes',
    next: 'Press Save snapshot. Run `SET order:2 paid` on the Commands tab, then crash `node-1` and restart it. `order:1` is back and `order:2` is lost.',
  },
  aof: {
    steps: [single({ aof: true }), run('SET order:1 paid'), ['run', 1]],
    form: { command: 'SET order:2 paid' },
    next: 'Run `SET order:2 paid`, then crash `node-1` on the Nodes tab at once and restart it. `order:2` had not been synced and is lost. Set `appendfsync` to `always` on the Settings tab and try again: nothing is lost.',
  },
  replication: {
    steps: [['start', { masters: 1, replicas: 2 }], run('SET user:1 Ada')],
    panel: 'nodes',
    next: 'Press Cut off on `node-2`. Write a few keys and see it fall behind `node-3`. Connect it again: it gets only what it missed. Repeat this with 2,000 keys from the Load tab, more than the 1 MB backlog holds, and it copies everything.',
  },
  'empty-master': {
    steps: [cluster({ save: false }), run('SET user:1 Ada')],
    panel: 'nodes',
    next: 'Crash `node-2`, the master that holds `user:1`, and restart it right away. It comes back empty and its replica `node-5` copies that. Then try `GET user:1`.',
  },
  'async-replication': {
    steps: [cluster(), run('SET user:1 Ada'), ['link', { node: 5, linked: false }]],
    form: { command: 'SET user:1 Grace' },
    next: '`node-5` is cut off from its master `node-2`. Run `SET user:1 Grace`: the reply is `OK`. Run `WAIT 1 100`: 0 replicas have it. Then crash `node-2`, press Node timeout on the Nodes tab, and run `GET user:1`.',
  },
  'hash-slots': {
    steps: [cluster()],
    panel: 'load',
    form: { fill: { prefix: 'user:', count: 1000, valueSize: 100, ttl: 0 } },
    next: 'Press Write keys, and compare how many of the 1,000 keys each shard got. Then run `CLUSTER KEYSLOT user:1` on the Commands tab.',
  },
  'hash-tags': {
    steps: [cluster(), run('SADD group:1 ada bob'), run('SADD group:2 bob cleo'), run('SADD {group}:1 ada bob'), run('SADD {group}:2 bob cleo')],
    form: { command: 'SINTER group:1 group:2' },
    stage: 'keys',
    next: 'Run `SINTER group:1 group:2`: a `CROSSSLOT` error. Then run `SINTER {group}:1 {group}:2`: both keys are in one slot, so it works.',
  },
  moved: {
    steps: [cluster()],
    form: { command: 'SET user:1 Ada' },
    next: 'Run `SET user:1 Ada`. The client asks `node-1`, which answers `MOVED`. Then run `GET user:1`: now it goes straight to `node-2`.',
  },
  failover: {
    steps: [cluster(), run('SET user:1 Ada')],
    panel: 'nodes',
    next: 'Crash `node-2`, the master that holds `user:1`, and run `GET user:1`: it fails. Press Node timeout on the Nodes tab. `node-5` takes over, and the read works. Then restart `node-2` and see what it has become.',
  },
  'cluster-down': {
    steps: [cluster({ replicas: 0 }), run('SET user:1 Ada')],
    panel: 'nodes',
    next: 'Crash `node-1` and run `GET user:1`, which is on `node-2`: it still works. Then press Node timeout on the Nodes tab and run it again: the whole cluster refuses.',
  },
  resharding: {
    steps: [cluster(), fill('user:', 900), run('GET user:2'), ['addShard']],
    panel: 'nodes',
    form: { command: 'GET user:2' },
    next: 'Press Rebalance slots. Each master gives some of its slots, with their keys, to the new `node-7`. Then run `GET user:2`, a key that moved: the client still has the old map and is redirected.',
  },
}
