const meta = {
  slug: 'kafka',
  title: 'Apache Kafka',
  area: 'Messaging',
  summary: 'Create topics, produce and consume through consumer groups, then stop brokers and crash clients to see how Kafka recovers.',
  status: 'building',
  // Each tab is a route with a folder of the same name: /systems/kafka/<id>/. The first is the default.
  tabs: [
    { id: 'simulator', label: 'Simulator' },
    { id: 'concepts', label: 'Concepts' },
    { id: 'accuracy', label: 'Accuracy' },
    { id: 'sources', label: 'Sources' },
  ],
}

export default meta
