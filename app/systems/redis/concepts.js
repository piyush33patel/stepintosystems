// The ideas behind the simulator, in the order you meet them. Each one cites sources.js ids and says
// where to see it in the simulator. `assumed` marks a statement the checked docs do not cover.
// Checked against the docs on 2027-01-02.

export const concepts = [
  {
    id: 'keys',
    term: 'Keys and values in memory',
    body: [
      'Redis stores key-value pairs. A key is a name you choose, such as `user:1`. The colon has no meaning to Redis: it is a convention for grouping keys.',
      'All the data is kept in memory. That makes reads and writes very fast, and it is the reason for most of what follows: memory is limited, and it is empty after a crash.',
    ],
    sources: ['keys', 'persistence'],
    tryIt: 'Run `SET user:1 Ada` and then `GET user:1`. Open the key on the Keys tab.',
  },
  {
    id: 'data-types',
    term: 'Data types',
    body: [
      'A value is not only text. It can be a string, a hash (fields and values), a list, a set or a sorted set, and each type has its own commands. Redis has more types, such as streams, that the simulator leaves out.',
      'You never create an empty list or set first. The first element creates the key, and removing the last element deletes it.',
      'A command for one type used on a key of another gives a `WRONGTYPE` error. `SET` is the exception: it overwrites whatever was there.',
    ],
    sources: ['dataTypes', 'keys'],
    tryIt: 'Add scores to a sorted set with `ZADD`, read them in order with `ZRANGE`, then try `GET` on the same key.',
  },
  {
    id: 'atomic',
    term: 'One command at a time',
    body: [
      'Redis serves all requests with a single thread, one after the other. While a command runs, no other client\'s command runs, so each one is atomic.',
      'This is why `INCR` is safe for counters. If two clients each read 10, add 1 and write 11, one increment is lost. Two `INCR` commands always give 12.',
      'The other side of it: one slow command makes every client wait. The documentation of each command states its cost, such as O(1) or O(N).',
    ],
    sources: ['latency', 'incr'],
    tryIt: 'Run `DECR stock` a few times, and read the cost of each command under "What just happened".',
  },
  {
    id: 'ttl',
    term: 'Time to live',
    body: [
      'A key can have a time to live (TTL). When it runs out, the key is deleted. Set it with `SET key value EX seconds`, or on an existing key with `EXPIRE`.',
      'Changing a value with `INCR`, `HSET` or `LPUSH` leaves the TTL as it was. A plain `SET` replaces the value and discards the TTL, which is an easy mistake to make. `KEEPTTL` keeps it.',
      'Redis stores the moment of expiry, not a countdown. Time goes on even while the server is down.',
    ],
    sources: ['expire', 'set'],
    tryIt: 'Run `SET session:42 token EX 10`, check `TTL session:42`, let 10 seconds pass and run `GET session:42`.',
  },
  {
    id: 'expired-keys',
    term: 'How expired keys are removed',
    body: [
      'Redis does not delete every key at the exact moment it expires. It removes expired keys in two ways.',
      'On access: when a command touches an expired key, Redis deletes it and answers as if it were not there. So you never read expired data.',
      'In the background: Redis keeps testing a few random keys that have a TTL, and deletes the expired ones. By default it tries to keep expired keys below about ten percent of them, so some stay in memory for a while.',
      'Only the master expires keys. It sends its replicas a `DEL` for each one.',
    ],
    sources: ['expire', 'redisConf', 'replication'],
    tryIt: 'Write some keys with a short TTL and some with a long one, let the short ones run out, and see how many are still in memory.',
  },
  {
    id: 'maxmemory',
    term: 'maxmemory',
    body: [
      '`maxmemory` limits the memory for data. The default is 0, which means no limit on 64-bit systems.',
      'Redis checks the limit when a command comes in. If it is over, it evicts keys, or refuses the command if its policy does not allow eviction.',
      'The default policy is `noeviction`. At the limit, commands that add data fail with an `OOM` error, while reads still work.',
    ],
    sources: ['eviction', 'redisConf'],
    tryIt: 'With a 1 MB limit and `noeviction`, write 2,000 keys of 1 KB.',
  },
  {
    id: 'eviction',
    term: 'Eviction policies',
    body: [
      'An eviction policy decides which keys go when memory is full. Its name has two parts: which keys may go, and how to choose.',
      '`allkeys-` policies can evict any key. `volatile-` policies only evict keys that have a TTL, and act like `noeviction` when there are none.',
      'The choice is `lru` (unused for longest), `lfu` (used least often), `lrm` (written longest ago, since Redis 8.6), `random`, or `ttl` (least time left, `volatile-` only). The docs call `allkeys-lru` a good default for a cache.',
    ],
    sources: ['eviction'],
    tryIt: 'Fill the memory, read one old key, then write more. The key you read stays while older ones go.',
  },
  {
    id: 'sampling',
    term: 'LRU and LFU are approximate',
    body: [
      'Finding the one least recently used key would take extra memory. Instead Redis looks at a few random keys, 5 by default (`maxmemory-samples`), and evicts the best candidate among them.',
      'LFU keeps an 8-bit counter per key. It goes up with a probability that shrinks as the counter grows, so it can stand for about a million uses, and it drops by one for each minute that passes.',
      'LRU can throw out a popular key because of a burst of keys that are used once. LFU notices that they were used only once.',
    ],
    sources: ['eviction', 'redisConf'],
    tryIt: 'Run the same traffic with `allkeys-random`, `allkeys-lru` and `allkeys-lfu`, and compare the hit ratio.',
  },
  {
    id: 'cache-aside',
    term: 'Redis as a cache',
    body: [
      'A common use of Redis is in front of a slower database. The application asks Redis first. On a hit it is done. On a miss it reads the database and stores the result in Redis for next time. This pattern is called cache-aside.',
      'The hit ratio is the share of requests answered by Redis. Every miss costs a database query, so going from 90% to 95% halves the load on the database.',
      'A TTL limits how old cached data can get. A shorter one gives fresher data and more misses.',
    ],
    assumed: 'The term "cache-aside" and the steps of the pattern are general knowledge, not taken from the pages listed here. The hit ratio is.',
    sources: ['eviction'],
    tryIt: 'Run a minute of traffic on an empty cache and watch the hit ratio climb. Then set a TTL of 5 seconds and run again.',
  },
  {
    id: 'rdb',
    term: 'RDB snapshots',
    body: [
      'An RDB file is a copy of the whole dataset at one moment. Redis makes one in the background: it forks, and the child process writes the file while the parent goes on serving clients.',
      'By default it saves after an hour with at least 1 change, after 5 minutes with at least 100, or after 1 minute with at least 10,000. `BGSAVE` saves one now.',
      'After a crash, everything written since the last snapshot is gone. In return, the file is compact and loads quickly.',
    ],
    sources: ['persistence', 'redisConf'],
    tryIt: 'Save a snapshot, write one more key, then crash and restart the server.',
  },
  {
    id: 'aof',
    term: 'Append-only file (AOF)',
    body: [
      'With `appendonly yes`, Redis adds every change to a log, and replays it after a restart. It is off by default.',
      '`appendfsync` decides when the log is really on disk: `always` (before each reply, safe and slow), `everysec` (the default, which can lose about a second) or `no` (when the operating system decides, on Linux normally within 30 seconds).',
      'The log is rewritten in the background now and then, so it holds only what is needed to rebuild the data. If both AOF and RDB are on, Redis loads the AOF, because it is the more complete one.',
    ],
    sources: ['persistence'],
    tryIt: 'With `everysec`, write a key and crash the server before a second has passed. Then do it again with `always`.',
  },
  {
    id: 'replication',
    term: 'Replication',
    body: [
      'A replica is a copy of a master. The master streams every change to it. Replicas can take over when the master fails, and they can also serve reads.',
      'Each change moves the replication offset on by its size in bytes. By comparing offsets, a replica that was cut off can ask for just the part it missed: a partial resync.',
      'That works only while the missed part is still in the master\'s backlog, 1 MB by default. Otherwise the replica drops its data and copies everything: a full resync.',
    ],
    sources: ['replication', 'redisConf'],
    tryIt: 'Cut a replica off, write a few keys, and connect it again. Then repeat it with 2,000 keys of 1 KB.',
  },
  {
    id: 'empty-master',
    term: 'The empty master',
    body: [
      'A replica copies its master, whatever the master holds. If a master without persistence crashes and restarts quickly, it comes back empty. Its replicas then copy the empty dataset, and the last good copy is gone.',
      'So the docs advise to turn persistence on for masters and replicas, or to make sure that a crashed master does not restart by itself.',
    ],
    sources: ['replication'],
    tryIt: 'With persistence off, crash a master and restart it before its replica takes over.',
  },
  {
    id: 'async-replication',
    term: 'Writes that get lost, and WAIT',
    body: [
      'Replication is asynchronous. The master replies `OK` before its replicas have the write. If it crashes at that moment and a replica takes over, the write is lost, although the client was told it was done.',
      '`WAIT numreplicas timeout` lets a client check. It waits until that many replicas have confirmed the client\'s earlier writes, or until the timeout, and returns how many did.',
      '`WAIT` makes a loss much less likely but not impossible, and it does not undo a write that too few replicas confirmed.',
    ],
    sources: ['replication', 'wait', 'clusterSpec'],
    tryIt: 'Cut off a replica, write a key, ask with `WAIT 1 100`, then crash the master and let the replica take over.',
  },
  {
    id: 'hash-slots',
    term: 'Hash slots',
    body: [
      'Redis Cluster splits the keys over several masters. It does not assign keys to servers directly. Each key belongs to one of 16384 hash slots, CRC16 of the key modulo 16384, and each master owns some of the slots.',
      'With slots in between, the cluster can grow by moving slots. No key has to be hashed again.',
      'A master with its replicas is called a shard.',
    ],
    sources: ['clusterSpec', 'scaling'],
    tryIt: 'Write 1,000 keys and compare how many each shard got.',
  },
  {
    id: 'hash-tags',
    term: 'Hash tags and CROSSSLOT',
    body: [
      'In a cluster, a command with several keys works only if all the keys are in the same slot. Otherwise it fails with a `CROSSSLOT` error.',
      'A hash tag puts keys together. If a key contains `{...}`, only the text between the braces is hashed, so `{user:1}:cart` and `{user:1}:orders` share a slot.',
      'Use tags with care. Too many keys with the same tag all land on one shard, and a slot cannot be split.',
    ],
    sources: ['clusterSpec', 'multiKey', 'keys'],
    tryIt: 'Run `SINTER group:1 group:2`, then `SINTER {group}:1 {group}:2`.',
  },
  {
    id: 'moved',
    term: 'MOVED and the client\'s map',
    body: [
      'A cluster has no proxy. A client may ask any node, and a node that does not own the slot answers `MOVED`, with the slot and the address of the owner.',
      'Clients do not want to be redirected every time, so they keep a map of slots to nodes. After a `MOVED` they usually fetch the whole map again, because often more than one slot has moved.',
    ],
    sources: ['clusterSpec'],
    tryIt: 'Run a command for a key on another node, then run it again. Only the first one is redirected.',
  },
  {
    id: 'failover',
    term: 'Failover',
    body: [
      'The nodes of a cluster keep pinging each other. When most masters cannot reach a master for the node timeout (15 seconds by default), they mark it as failed.',
      'Its replicas then ask the other masters for votes. The replica with the most data asks first, so it usually wins. It needs votes from a majority of the masters, and that is why a cluster needs at least three.',
      'When the old master returns, it becomes a replica of the new one.',
    ],
    sources: ['clusterSpec', 'scaling', 'redisConf'],
    tryIt: 'Crash a master, try to read one of its keys, then let the node timeout pass and try again.',
  },
  {
    id: 'cluster-down',
    term: 'When the cluster stops',
    body: [
      'If a master fails and no replica can take over, nobody serves its slots. By default the whole cluster then refuses commands with `CLUSTERDOWN`, also for keys on healthy masters. `cluster-require-full-coverage no` changes that.',
      'The cluster also stops when half of its masters or more are down at once. There is no majority left to elect anyone, even if every replica is fine.',
    ],
    sources: ['clusterSpec', 'scaling', 'redisConf'],
    tryIt: 'In a cluster without replicas, crash one master and let the node timeout pass. Then read a key from another master.',
  },
  {
    id: 'resharding',
    term: 'Adding a master',
    body: [
      'A new master starts with no slots, and so with no keys. Moving slots to it is called resharding. The keys move along with their slots.',
      'The cluster keeps working while slots move. A client with the old map gets a `MOVED` reply and updates its map.',
    ],
    sources: ['scaling', 'clusterSpec'],
    tryIt: 'Add a master, rebalance the slots, and then read a key that moved.',
  },
]
