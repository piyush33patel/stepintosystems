// Official documentation behind this system. Rules and concepts refer to these ids.
const docs = 'https://redis.io/docs/latest'

export const sources = {
  keys: { title: 'Keys and values', url: `${docs}/develop/using-commands/keyspace/` },
  dataTypes: { title: 'Redis data types', url: `${docs}/develop/data-types/` },
  multiKey: { title: 'Multi-key operations', url: `${docs}/develop/using-commands/multi-key-operations/` },
  latency: { title: 'Diagnosing latency issues: single-threaded nature of Redis', url: `${docs}/operate/oss_and_stack/management/optimization/latency/` },
  incr: { title: 'INCR command', url: `${docs}/commands/incr/` },
  set: { title: 'SET command', url: `${docs}/commands/set/` },
  expire: { title: 'EXPIRE command: how Redis expires keys', url: `${docs}/commands/expire/` },
  wait: { title: 'WAIT command', url: `${docs}/commands/wait/` },
  memoryUsage: { title: 'MEMORY USAGE command', url: `${docs}/commands/memory-usage/` },
  eviction: { title: 'Key eviction', url: `${docs}/develop/reference/eviction/` },
  persistence: { title: 'Redis persistence', url: `${docs}/operate/oss_and_stack/management/persistence/` },
  replication: { title: 'Redis replication', url: `${docs}/operate/oss_and_stack/management/replication/` },
  scaling: { title: 'Scale with Redis Cluster', url: `${docs}/operate/oss_and_stack/management/scaling/` },
  clusterSpec: { title: 'Redis Cluster specification', url: `${docs}/operate/oss_and_stack/reference/cluster-spec/` },
  redisConf: { title: 'redis.conf: every setting with its default', url: 'https://github.com/redis/redis/blob/unstable/redis.conf' },
}
