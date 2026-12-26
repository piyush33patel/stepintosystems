// Official documentation behind this system. Rules and concepts refer to these ids.
const docs = 'https://kafka.apache.org/documentation'

export const sources = {
  introduction: { title: 'Introduction: main concepts and terminology', url: `${docs}/#intro_concepts_and_terms` },
  replication: { title: 'Design: replication', url: `${docs}/#replication` },
  uncleanLeader: { title: 'Design: unclean leader election', url: `${docs}/#design_uncleanleader` },
  availability: { title: 'Design: availability and durability guarantees', url: `${docs}/#design_ha` },
  producerDesign: { title: 'Design: the producer', url: `${docs}/#theproducer` },
  consumerDesign: { title: 'Design: the consumer', url: `${docs}/#theconsumer` },
  semantics: { title: 'Design: message delivery semantics', url: `${docs}/#semantics` },
  addTopic: { title: 'Operations: adding and removing topics', url: `${docs}/#basic_ops_add_topic` },
  brokerConfigs: { title: 'Broker configs', url: `${docs}/#brokerconfigs` },
  topicConfigs: { title: 'Topic configs', url: `${docs}/#topicconfigs` },
  producerConfigs: { title: 'Producer configs', url: `${docs}/#producerconfigs` },
  consumerConfigs: { title: 'Consumer configs', url: `${docs}/#consumerconfigs` },
}
