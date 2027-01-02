'use client'

// The Redis simulator: UI events -> engine -> explanation -> render. Same layout and behaviour as
// the other simulators: a setup card on top, then operations | stage | explanation and log.
//
// The engine never changes a state; each operation returns a new one. Log entries keep only their
// explanation, not the state after the step: with thousands of keys, 200 states would take hundreds
// of megabytes.
//
// "Open simulator" on a concept links here with ?try=<concept id>: the concept's setup (setups.js)
// replaces the simulator's state, and a banner says what to do next.

import { useState } from 'react'
import { useConfirm } from '@/components/ConfirmDialog'
import { SimulatorRoot } from '@/components/simulator/bits'
import Insight from '@/components/simulator/Insight'
import { SetupFromUrl, TryBanner } from '@/components/simulator/TryIt'
import { concepts } from '../concepts.js'
import * as R from '../engine/index.js'
import meta from '../meta.js'
import { setups } from '../setups.js'
import Controls from './Controls.jsx'
import { cx } from './cx.js'
import { Overview, Stage } from './Stage.jsx'

const MAX_LOG = 200
const EMPTY = { redis: null, current: null, log: [], nextLogId: 1, session: 1 }
const DEFAULT_SIZE = { masters: '3', replicas: '1' }
const KIND_LABELS = {
  start: 'START', command: 'COMMAND', config: 'SETTINGS', fill: 'WRITE KEYS', run: 'RUN', save: 'SNAPSHOT', link: 'LINK',
  crash: 'CRASH', restart: 'RESTART', promote: 'PROMOTE', grow: 'ADD MASTER', reshard: 'RESHARD', setup: 'SETUP', error: 'REJECTED',
}

export default function Simulator() {
  const [sim, setSim] = useState(EMPTY)
  const [insightTab, setInsightTab] = useState('explain')
  const [size, setSize] = useState(DEFAULT_SIZE)
  const [trying, setTrying] = useState(null) // { id, term, next, panel, stage, form } while a concept's setup is shown
  const [confirm, confirmDialog] = useConfirm()
  const { redis } = sim

  /** Add one log entry and show it; `next` becomes the current state. */
  function commit(kind, view, { result = null, next = redis } = {}) {
    const entry = { id: sim.nextLogId, kind, view }
    setSim({ ...sim, redis: next, log: [...sim.log, entry].slice(-MAX_LOG), nextLogId: sim.nextLogId + 1, current: { ...entry, result } })
    setInsightTab('explain')
  }

  const showError = (title, message) => commit('error', R.explainError(title, message))

  /** Runs an engine result: an error is shown, otherwise the new state and its explanation are committed. Returns result.ok. */
  function run(kind, result, explain, errorTitle) {
    if (!result.ok) showError(errorTitle, result.error)
    else commit(kind, explain(result), { result, next: result.state })
    return result.ok
  }

  // ---------------------------------------------------------------------------
  // Setup card: start Redis, start over, load a concept's setup
  // ---------------------------------------------------------------------------

  function onStart(event) {
    event.preventDefault()
    run('start', R.createServer({ masters: Number(size.masters), replicas: Number(size.replicas) }), (r) => R.explainCreate(r.state), 'Redis not started')
  }

  const hasKeys = redis?.nodes.some((n) => n.data.size > 0)

  async function onStartOver() {
    if (hasKeys && !(await confirm({
      title: 'Start over?', message: 'The servers, all keys and the log are cleared.', confirmLabel: 'Start over', danger: true,
    }))) return
    setSim((s) => ({ ...EMPTY, session: s.session + 1 }))
    setInsightTab('explain')
    setTrying(null)
  }

  /** Replaces everything with a concept's setup: its steps are logged, then a "Ready to try" entry. */
  async function loadSetup(id) {
    const setup = setups[id]
    const concept = concepts.find((c) => c.id === id)
    if (!setup || !concept) return
    if (hasKeys && !(await confirm({
      title: `Set up the simulator for "${concept.term}"?`,
      message: 'This replaces the current servers, all keys and the log.',
      confirmLabel: 'Set it up',
    }))) return
    const built = R.runSetup(setup.steps)
    if (!built.ok) {
      showError('Setup failed', built.error)
      return
    }
    const log = built.entries.map(({ kind, view }, i) => ({ id: i + 1, kind, view }))
    const view = R.explainSetup({ term: concept.term, entries: built.entries, settings: setup.settings })
    const ready = { id: log.length + 1, kind: 'setup', view }
    setSim((s) => ({ redis: built.state, log: [...log, ready], nextLogId: ready.id + 1, current: ready, session: s.session + 1 }))
    setSize({ masters: String(built.state.shards.length), replicas: String(built.state.replicasPerMaster) })
    setInsightTab('explain')
    setTrying({ id, term: concept.term, next: setup.next, panel: setup.panel, stage: setup.stage, form: setup.form })
  }

  // ---------------------------------------------------------------------------
  // Operations from the controls panel
  // ---------------------------------------------------------------------------

  const actions = {
    command: (line) => run('command', R.execute(redis, line), R.explainCommand, 'Command not sent'),
    fill: (form) => run('fill', R.fill(redis, form), R.explainFill, 'Nothing written'),
    /** A setting of later runs: applied with no log entry. Returns an error for the edit dialog, or null. */
    setTraffic(change) {
      const result = R.setTraffic(redis, change)
      if (!result.ok) return result.error
      setSim({ ...sim, redis: result.state })
      return null
    },
    run: (seconds) => run('run', R.runFor(redis, seconds), R.explainRun, 'Nothing to run'),
    nodeTimeout: () => run('run', R.runFor(redis, R.NODE_TIMEOUT_MS / 1000, { requests: false }), R.explainRun, 'Nothing to run'),
    configure: (change) => run('config', R.configure(redis, change, R.makeRoom), R.explainConfig, 'Settings not changed'),
    crash: (id) => run('crash', R.crashNode(redis, id), R.explainCrash, 'Node did not crash'),
    restart: (id) => run('restart', R.restartNode(redis, id), R.explainRestart, 'Node not restarted'),
    setLink: (id, linked) => run('link', R.setLink(redis, id, linked), R.explainLink, 'Link unchanged'),
    promote: (id) => run('promote', R.promoteReplica(redis, id), R.explainPromote, 'Replica not promoted'),
    save: () => run('save', R.saveNow(redis), R.explainSave, 'Nothing saved'),
    addShard: () => run('grow', R.addShard(redis), R.explainAddShard, 'Master not added'),
    reshard: () => run('reshard', R.reshard(redis, R.keySlot), R.explainReshard, 'No slots moved'),
  }

  // Highlights only describe Redis as it is now, so a replayed older step shows none.
  const latest = sim.current?.id === sim.log.at(-1)?.id ? sim.current : null

  return (
    <SimulatorRoot cx={cx}>
      <SetupFromUrl onSetup={loadSetup} />
      {confirmDialog}
      <Overview redis={redis} current={latest}>
        {!redis ? (
          <form className={cx('setup-form')} aria-label="Start Redis" onSubmit={onStart}>
            <label>Masters
              <select value={size.masters} onChange={(e) => setSize({ ...size, masters: e.target.value })}>
                <option value="1">1 (single server)</option>
                {R.CLUSTER_MASTERS.map((n) => <option key={n} value={n}>{n} (cluster)</option>)}
              </select>
            </label>
            <label>Replicas per master
              <select value={size.replicas} onChange={(e) => setSize({ ...size, replicas: e.target.value })}>
                {Array.from({ length: R.MAX_REPLICAS + 1 }, (_, n) => <option key={n}>{n}</option>)}
              </select>
            </label>
            <button type="submit" className={cx('btn', 'primary')}>Start Redis</button>
          </form>
        ) : (
          <div className={cx('setup-form')}>
            <span className={cx('locked-key')}>Masters <strong>{redis.shards.length}</strong></span>
            <span className={cx('locked-key')}>Replicas per master <strong>{redis.replicasPerMaster}</strong></span>
            <button type="button" className={cx('btn')} onClick={onStartOver}>Start over</button>
          </div>
        )}
      </Overview>

      <TryBanner meta={meta} trying={trying} onDismiss={() => setTrying(null)} />

      <div className={cx('workspace')}>
        <Controls key={sim.session} redis={redis} actions={actions} initialTab={trying?.panel} form={trying?.form} />
        <Stage key={`stage-${sim.session}`} redis={redis} current={latest} initialTab={trying?.stage} />
        <Insight
          current={sim.current}
          log={sim.log}
          tab={insightTab}
          onTab={setInsightTab}
          kindLabels={KIND_LABELS}
          renderLead={(current) => current.view.cli && <Console cli={current.view.cli} />}
          onReplay={(entry) => { setSim({ ...sim, current: { ...entry, replay: true } }); setInsightTab('explain') }}
        />
      </div>
    </SimulatorRoot>
  )
}

/** The command and its reply as redis-cli prints them. */
function Console({ cli }) {
  return (
    <pre className={cx('console')} tabIndex={0} aria-label="What redis-cli prints">
      <span><span className={cx('prompt')}>{cli.prompt}</span> {cli.line}</span>
      {cli.redirects.map((text) => <span key={text} className={cx('redirect')}>{text}</span>)}
      {cli.reply.map((text, i) => <span key={i} className={cx(cli.failed && 'failed')}>{text}</span>)}
    </pre>
  )
}
