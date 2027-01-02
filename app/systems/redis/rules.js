// What the simulator relies on, split into rules that official documentation supports and places
// where it simplifies. Source ids refer to sources.js. Checked against the docs on 2027-01-02.

export const documented = [
  {
    text: 'Requests are served one after the other by a single thread, so a command never sees another one half done.',
    sources: ['latency'],
  },
  {
    text: 'Each key holds one value of one type. A command for another type gives `WRONGTYPE`, except `SET`, which overwrites. Removing the last element of a list, set, sorted set or hash deletes the key.',
    sources: ['keys'],
  },
  {
    text: '`SET` discards the time to live unless `KEEPTTL` is given. `INCR`, `LPUSH`, `HSET` and others that change a value leave it alone. Expiry is stored as an absolute time, so it goes on while the server is down.',
    sources: ['set', 'expire'],
  },
  {
    text: 'Expired keys are deleted on access, and in the background by testing random keys that have a time to live. The default effort tries to keep expired keys below ten percent.',
    sources: ['expire', 'redisConf'],
  },
  {
    text: 'Masters expire and evict keys and send replicas a `DEL`. Replicas do neither on their own.',
    sources: ['replication', 'redisConf'],
  },
  {
    text: 'Over `maxmemory`, Redis evicts by the chosen policy. With `noeviction`, or a `volatile-` policy and no key with a time to live, commands that add data fail and reads still work.',
    sources: ['eviction'],
  },
  {
    text: 'LRU, LRM, LFU and `volatile-ttl` pick the best of `maxmemory-samples` random keys (default 5). The LFU counter starts at 5, grows with probability 1/(counter × 10 + 1) and drops by one per minute.',
    sources: ['eviction', 'redisConf'],
  },
  {
    text: 'The default save points are 3600 s and 1 change, 300 s and 100 changes, and 60 s and 10,000 changes.',
    sources: ['redisConf', 'persistence'],
  },
  {
    text: '`appendfsync` is `always`, `everysec` (the default, which can lose about a second) or `no` (Linux normally flushes within 30 s). With both AOF and RDB on, a restart loads the AOF.',
    sources: ['persistence'],
  },
  {
    text: 'Replication is asynchronous. `WAIT` returns how many replicas confirmed the client\'s earlier writes. It does not make Redis strongly consistent.',
    sources: ['replication', 'wait'],
  },
  {
    text: 'A replica that reconnects gets only what it missed if that is still in the backlog (1 MB by default) and it shares the master\'s history, and a full copy otherwise. After a failover, replicas of the old master can still resync partially. A replica that restarted from an AOF cannot.',
    sources: ['replication', 'redisConf'],
  },
  {
    text: 'A master without persistence that restarts comes back empty, and its replicas then lose their data too.',
    sources: ['replication'],
  },
  {
    text: 'A key\'s slot is CRC16 modulo 16384, and only the text between the first `{` and the next `}` counts if there is any. The simulator matches the slots and the CRC16 value given in the docs.',
    sources: ['clusterSpec', 'keys'],
  },
  {
    text: 'In a cluster, commands with several keys need them all in one slot. A node that does not own a slot answers `MOVED` with the owner\'s address, and clients are advised to refresh their whole map.',
    sources: ['multiKey', 'clusterSpec'],
  },
  {
    text: 'A master is failed over when a majority of masters cannot reach it for the node timeout (15 s by default). The replica with the highest offset asks first for the votes of a majority. A cluster needs at least three masters.',
    sources: ['clusterSpec', 'scaling', 'redisConf'],
  },
  {
    text: 'By default a cluster refuses all commands when any slot is not served.',
    sources: ['redisConf', 'scaling'],
  },
]

export const simplified = [
  'Memory counts only keys and values: about 50 bytes for each key (close to what `MEMORY USAGE` reports for short strings in Redis 7.2), 16 for an expiry and 16 for each element, plus the text itself. Real Redis rounds to allocator sizes, packs small collections tightly, and also counts buffers and its own structures.',
  'Limits are tiny (1 MB instead of gigabytes), so that a few thousand keys are enough to fill a server. The percentages hold up, the absolute numbers do not.',
  'A working replica has every write at once. The gap that makes asynchronous replication lose writes is normally very short. Here you open it by cutting a replica off.',
  'Typing commands takes no time. The clock only moves when you run it, so with `everysec` everything since the last run is not on disk yet.',
  'The client starts out knowing only node-1, so that you can see a `MOVED` reply. Most client libraries fetch the slot map when they connect. The Load tab always sends to the right node.',
  'Commands go to masters only. Reading from replicas (`READONLY`) is not modelled.',
  'Redis also keeps a pool of good eviction candidates between evictions, which brings it closer to true LRU. The simulator samples afresh each time. Real LRU clocks have a resolution of a second, while the simulator knows the exact order.',
  'The LFU probability in the source code counts from the starting value of 5, which the formula in `redis.conf` leaves out. The simulator follows the code, which gives the values in the documented table.',
  'Background expiry runs 10 times a second, tests 20 keys at a time and repeats while more than a tenth had expired. The 20 and the exact rule come from the source code, not the docs, and the limit on its CPU time is left out.',
  'Snapshots, AOF rewrites, resyncs, elections and slot moves are instant. While a real slot moves, clients can also get `ASK` replies. Failover takes exactly the node timeout here, and in reality a second or two more.',
  'A node is either up or down for everyone. Network partitions, where two sides see different things, are not modelled, and neither is a master that refuses writes because it is cut off from the majority.',
  'A replica can take over however long it has been cut off. Real ones refuse after a while (`cluster-replica-validity-factor`). Spare replicas do not move to masters that have none (replica migration).',
  'Redis Sentinel is not modelled. On a single server you promote a replica by hand, and the old master then returns as its replica, as Sentinel would arrange.',
  'Left out: transactions, Lua scripts, pipelines, pub/sub, streams and the newer data types, client-side caching, the `SHUTDOWN` that saves first, and protecting keys from eviction (`BLESS`).',
  'The texts of the `OOM`, `CROSSSLOT` and `CLUSTERDOWN` errors come from the Redis source code.',
  'The simulator holds up to 6 masters with 2 replicas each and 20,000 keys, and runs up to 200 requests per second for 10 minutes at a time.',
]
