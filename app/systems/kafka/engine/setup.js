// Ready-made setups: a list of steps run through the same engine calls and explanations as the
// buttons in the simulator, so a setup leaves the cluster and log exactly as clicking would.
// The setups themselves (one per concept) are in ../setups.js.
//
// step = [op, args]. Ops that change settings (rates, batch sizes) add no log entry, as in the UI.

import { createCluster, createTopic } from './cluster.js'
import { addConsumer, addGroup, configureConsumer } from './consumers.js'
import { explainCreateCluster, explainCreateTopic } from './explain.js'
import { explainAddGroup, explainAddProducer, explainProduce, explainRebalance } from './explain-clients.js'
import { addProducer, configureProducer, produce } from './producers.js'

const OPS = {
  cluster: { kind: 'cluster', run: (_, a) => createCluster(a), explain: (r) => explainCreateCluster(r.cluster) },
  topic: { kind: 'topic', run: createTopic, explain: (r) => explainCreateTopic(r.topic) },
  producer: { kind: 'producer', run: addProducer, explain: (r) => explainAddProducer(r.producer) },
  produce: { kind: 'produce', run: (c, { producer, ...batch }) => produce(c, producer, batch), explain: explainProduce },
  group: { kind: 'group', run: addGroup, explain: (r) => explainAddGroup(r.group) },
  consumer: { kind: 'rebalance', run: (c, { group }) => addConsumer(c, group), explain: (r) => explainRebalance(r, r.cluster) },
  configureProducer: { run: (c, { producer, ...change }) => configureProducer(c, producer, change) },
  configureConsumer: { run: (c, { group, consumer, ...change }) => configureConsumer(c, group, consumer, change) },
}

/**
 * Runs a setup's steps from an empty simulator. Returns { ok, cluster, entries } where entries are
 * log entries without ids ({ kind, view, result, cluster }), or { ok: false, error } naming the step.
 */
export function runSetup(steps) {
  let cluster = null
  const entries = []
  for (const [i, [op, args]] of steps.entries()) {
    const spec = OPS[op]
    if (!spec) return { ok: false, error: `Step ${i + 1}: unknown step "${op}".` }
    const result = spec.run(cluster, args)
    if (!result.ok) return { ok: false, error: `Step ${i + 1} (${op}): ${result.error}` }
    cluster = result.cluster
    if (spec.explain) entries.push({ kind: spec.kind, view: spec.explain(result), result, cluster })
  }
  return { ok: true, cluster, entries }
}

/** The last log entry of a setup: what was set up, one step per line. What to do next is in the banner. */
export function explainSetup({ term, entries, settings = [] }) {
  const done = entries.length ? 'Everything below was set up for you, and each step is also in the log.' : 'The simulator was cleared for you.'
  return {
    title: `Ready to try: ${term}`,
    steps: [...entries.map((e) => e.view.title), ...settings],
    notes: [{ level: 'info', text: `${done} What to do next is shown above the simulator.` }],
  }
}
