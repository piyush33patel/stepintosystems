// Official documentation behind this system. Engine rules refer to these ids.
const docs = 'https://learn.microsoft.com/en-us/azure/cosmos-db'

export const sources = {
  partitioning: { title: 'Partitioning and horizontal scaling', url: `${docs}/partitioning` },
  requestUnits: { title: 'Request Units', url: `${docs}/request-units` },
  setThroughput: { title: 'Provision throughput for containers and databases', url: `${docs}/set-throughput` },
  scalingThroughput: {
    title: 'Best practices for scaling provisioned throughput',
    url: `${docs}/scaling-provisioned-throughput-best-practices`,
  },
  merge: { title: 'Merge partitions', url: `${docs}/merge` },
  limits: { title: 'Service quotas and default limits', url: `${docs}/concepts-limits` },
}
