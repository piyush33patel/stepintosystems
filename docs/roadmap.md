# Roadmap

## Done

- Project foundation: routes, system list, checks and docs.
- Cosmos DB simulator, first version (ported from the earlier single-file version): shard key choice, single and bulk inserts, reads with routing and index plans, the 429 estimate, scaling with splits, scaling down with starved partitions, and a log of every step. Rules checked against the official docs and listed on the page.
- Light and dark theme with a toggle in the header.
- System pages split into tabs (Simulator, Concepts, Accuracy, Sources), each its own route, shown with the system's title in one thin fixed header. The simulator keeps its state across tabs. Cosmos DB has ten concepts, each sourced and linked to something to try.
- Cosmos DB example data is now a generic course-enrollment collection (see decision 12).
- Kafka simulator, first version: brokers, topics, partitions and replication factor; producers with keys and `acks`; consumer groups with range, round-robin and cooperative-sticky assignment, rebalancing, polling, commits and lag; broker failure with ISR and leader election, `min.insync.replicas`, offline partitions and preferred leader election; producer and consumer crashes, including session timeouts and records delivered again. Immutable engine (decision 14) with tests.
- Reading tabs shared by every system, and the Kafka simulator laid out like Cosmos DB's (decision 15).
- Kafka consumption rates: per-consumer processing rate and `max.poll.records`, per-producer send rate, and timed runs (10 s, 1 min, 10 min) with a lag-over-time chart, bottleneck notes, `max.poll.interval.ms` removals and rebalance storms, and session timeouts during runs. Fifteen concepts.
- Redis simulator, first version: a redis-cli line with about 45 commands, expiry, `maxmemory` with every eviction policy, cache traffic with a hit ratio chart, RDB and AOF, replication with partial and full resync, `WAIT`, and Redis Cluster with hash slots, `MOVED`, failover and resharding. Twenty concepts, each with a setup. Rules checked against the official docs.
- Shared simulator UI in `components/simulator/` (decision 17).

## Next: Cosmos DB, finishing version one

1. Review the simulator in use and fix what feels wrong or unclear.
2. Check the remaining unverified details: the starting partition count, MongoDB API index defaults (marked "Not checked" in Concepts), and error codes.
3. Set the status to Ready.

## After that

- Cosmos DB: step backwards and forwards through operations (needs an immutable engine, see decision 8).
- Cosmos DB: storage limits and splits caused by storage.

## Kafka, version one

1. Review the simulator in use and fix what feels wrong or unclear.
2. Check the rules and concepts against the docs (both files are marked as not yet checked).
3. Choose the next concepts (log retention and compaction, idempotent producer, adding partitions or brokers, rack awareness, the `acks=1` loss window) and build them.
4. Set the status to Ready.

## Redis, version one

1. Review the simulator in use and fix what feels wrong or unclear.
2. Choose the next concepts (transactions and Lua, pub/sub and streams, reading from replicas, Sentinel, network partitions) and build them.
3. Set the status to Ready.

## When it is needed

- Search and filtering on the home page, once the list is hard to scan.
