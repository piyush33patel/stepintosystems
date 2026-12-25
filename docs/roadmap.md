# Roadmap

## Done

- Project foundation: routes, system list, checks and docs.
- Cosmos DB simulator, first version (ported from the earlier single-file version): shard key choice, single and bulk inserts, reads with routing and index plans, the 429 estimate, scaling with splits, scaling down with starved partitions, and a log of every step. Rules checked against the official docs and listed on the page.
- Light and dark theme with a toggle in the header.
- System pages split into tabs (Simulator, Concepts, Accuracy, Sources), each its own route, shown with the system's title in one thin fixed header. The simulator keeps its state across tabs. Cosmos DB has ten concepts, each sourced and linked to something to try.
- Cosmos DB example data is now a generic course-enrollment collection (see decision 12).

## Next: Cosmos DB, finishing version one

1. Review the simulator in use and fix what feels wrong or unclear.
2. Check the remaining unverified details: the starting partition count, MongoDB API index defaults (marked "Not checked" in Concepts), and error codes.
3. Set the status to Ready.

## After that

- Cosmos DB: step backwards and forwards through operations (needs an immutable engine, see decision 8).
- Cosmos DB: storage limits and splits caused by storage.
- Kafka.

## When it is needed

- Search and filtering on the home page, once the list is hard to scan.
- Shared simulator controls, once a second system needs the same ones.
