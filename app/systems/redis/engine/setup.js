// Ready-made setups: a list of steps run through the same engine calls and explanations as the
// buttons in the simulator, so a setup leaves the servers and log exactly as clicking would.
// The setups themselves (one per concept) are in ../setups.js.
//
// step = [op, args]. Traffic settings add no log entry, as in the UI.

import { execute } from './client.js'
import { addShard, configure, crashNode, createServer, saveNow, setLink } from './cluster.js'
import { makeRoom } from './commands.js'
import { explainCommand, info } from './explain.js'
import { explainAddShard, explainConfig, explainCrash, explainCreate, explainLink, explainSave } from './explain-cluster.js'
import { explainFill, explainRun } from './explain-load.js'
import { fill, runFor, setTraffic } from './load.js'

const OPS = {
  start: { kind: 'start', run: (_, a) => createServer(a), explain: (r) => explainCreate(r.state) },
  command: { kind: 'command', run: execute, explain: explainCommand },
  config: { kind: 'config', run: (s, a) => configure(s, a, makeRoom), explain: explainConfig },
  fill: { kind: 'fill', run: fill, explain: explainFill },
  run: { kind: 'run', run: (s, seconds) => runFor(s, seconds), explain: explainRun },
  save: { kind: 'save', run: saveNow, explain: explainSave },
  link: { kind: 'link', run: (s, { node, linked }) => setLink(s, node, linked), explain: explainLink },
  crash: { kind: 'crash', run: crashNode, explain: explainCrash },
  addShard: { kind: 'grow', run: addShard, explain: explainAddShard },
  traffic: { run: setTraffic },
}

/**
 * Runs a setup's steps from an empty simulator. Returns { ok, state, entries } where entries are
 * log entries without ids ({ kind, view, result, state }), or { ok: false, error } naming the step.
 */
export function runSetup(steps) {
  let state = null
  const entries = []
  for (const [i, [op, args]] of steps.entries()) {
    const spec = OPS[op]
    if (!spec) return { ok: false, error: `Step ${i + 1}: unknown step "${op}".` }
    const result = spec.run(state, args)
    if (!result.ok) return { ok: false, error: `Step ${i + 1} (${op}): ${result.error}` }
    state = result.state
    if (spec.explain) entries.push({ kind: spec.kind, view: spec.explain(result), result, state })
  }
  return { ok: true, state, entries }
}

/** The last log entry of a setup: what was set up, one step per line. What to do next is in the banner. */
export function explainSetup({ term, entries, settings = [] }) {
  const done = entries.length ? 'Everything below was set up for you, and each step is also in the log.' : 'The simulator was cleared for you.'
  return {
    title: `Ready to try: ${term}`,
    steps: [...entries.map((e) => e.view.title), ...settings],
    notes: [info(`${done} What to do next is shown above the simulator.`)],
  }
}
