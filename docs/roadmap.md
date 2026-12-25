# Roadmap

## Done

- Project foundation: routes, system list, checks and docs.

## Next: Cosmos DB, version one

1. Check the partitioning, RU, split and merge rules against the official documentation.
2. Build and test the engine.
3. Choose a partition key and see how data spreads.
4. Skew the workload and find a hot partition.
5. Scale the RUs up and down, and compare what each partition gets.

## After that

- Cosmos DB: step-by-step insertion.
- Kafka.

## When it is needed

- Search and filtering on the home page, once the list is hard to scan.
- Shared simulator controls, once a second system needs the same ones.
