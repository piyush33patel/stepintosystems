const meta = {
  slug: 'cosmos-db',
  title: 'Azure Cosmos DB',
  area: 'Databases',
  summary: 'Choose a partition key, skew the workload, scale the RUs, and see what happens to each partition.',
  status: 'building',
  // Each tab is a route with a folder of the same name: /systems/cosmos-db/<id>/. The first is the default.
  tabs: [
    { id: 'simulator', label: 'Simulator' },
    { id: 'concepts', label: 'Concepts' },
    { id: 'accuracy', label: 'Accuracy' },
    { id: 'sources', label: 'Sources' },
  ],
}

export default meta
