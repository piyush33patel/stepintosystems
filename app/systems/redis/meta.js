const meta = {
  slug: 'redis',
  title: 'Redis',
  area: 'In-memory data store',
  summary: 'Run real commands, fill up memory to see keys expire and get evicted, then crash servers to see what disk, replicas and Redis Cluster save.',
  status: 'building',
  // Each tab is a route with a folder of the same name: /systems/redis/<id>/. The first is the default.
  tabs: [
    { id: 'simulator', label: 'Simulator' },
    { id: 'concepts', label: 'Concepts' },
    { id: 'accuracy', label: 'Accuracy' },
    { id: 'sources', label: 'Sources' },
  ],
}

export default meta
