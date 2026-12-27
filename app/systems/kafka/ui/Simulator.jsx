'use client'

// The Kafka simulator: UI events -> engine -> explanation -> render. Same layout and behaviour as
// the Cosmos DB simulator: a setup card on top, then operations | stage | explanation and log.
//
// The engine never changes a cluster; each operation returns a new one. Every log entry keeps the
// cluster as it was after that step, so going back to an earlier state can be added later without
// changing the engine.
//
// "Open simulator" on a concept links here with ?try=<concept id>: the concept's setup (setups.js)
// replaces the simulator's state, and a banner says what to do next.

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState } from 'react'
import { useConfirm } from '@/components/ConfirmDialog'
import { concepts } from '../concepts.js'
import * as K from '../engine/index.js'
import meta from '../meta.js'
import { setups } from '../setups.js'
import { Rich, cx } from './bits.jsx'
import Controls from './Controls.jsx'
import Insight from './Insight.jsx'
import { Overview, Stage } from './Stage.jsx'

const MAX_LOG = 200
const EMPTY = { cluster: null, current: null, log: [], nextLogId: 1, session: 1 }
const DEFAULT_TOPIC = { name: 'orders', partitions: '6', replicationFactor: '3', minIsr: '2' }
const TOPIC_IDEAS = ['orders', 'payments', 'page-views', 'shipments', 'clicks', 'audit-log', 'signups', 'alerts']
const toInt = (value) => Number.parseInt(value, 10)
const freeTopicName = (cluster) => TOPIC_IDEAS.find((name) => !cluster || !K.findTopic(cluster, name)) ?? ''

export default function Simulator() {
  const [sim, setSim] = useState(EMPTY)
  const [insightTab, setInsightTab] = useState('explain')
  const [brokers, setBrokers] = useState('3')
  const [topicForm, setTopicForm] = useState(DEFAULT_TOPIC)
  const [selected, setSelected] = useState(null) // the topic the controls and stage show
  const [trying, setTrying] = useState(null) // { id, term, next, panel } while a concept's setup is shown
  const [confirm, confirmDialog] = useConfirm()
  const { cluster } = sim
  const topic = cluster && (K.findTopic(cluster, selected) ?? cluster.topics.at(-1) ?? null)

  /** Add one log entry and show it; `nextCluster` becomes the current cluster. */
  function commit(kind, view, { result = null, nextCluster = cluster } = {}) {
    const entry = { id: sim.nextLogId, kind, view, result, cluster: nextCluster }
    setSim({ ...sim, cluster: nextCluster, log: [...sim.log, entry].slice(-MAX_LOG), nextLogId: sim.nextLogId + 1, current: entry })
    setInsightTab('explain')
  }

  const showError = (title, message) => commit('error', K.explainError(title, message))

  /** A setting change (a rate, a batch size): applied to the cluster with no log entry, like the Cosmos DB cost settings. Returns an error for the edit dialog, or null. */
  function configure(result) {
    if (!result.ok) return result.error
    setSim({ ...sim, cluster: result.cluster })
    return null
  }

  /** Runs an engine result: an error is shown, otherwise the new cluster and its explanation are committed. Returns result.ok. */
  function run(kind, result, explain, errorTitle) {
    if (!result.ok) showError(errorTitle, result.error)
    else commit(kind, explain(result), { result, nextCluster: result.cluster })
    return result.ok
  }

  /**
   * For the add dialogs: like run, but an error is returned for the dialog to show instead of being
   * logged. `configured` applies the dialog's settings to the client that was just added.
   */
  function add(kind, result, explain, configured = (r) => r) {
    if (!result.ok) return result.error
    const settings = configured(result)
    if (!settings.ok) return settings.error
    const added = { ...result, cluster: settings.cluster }
    commit(kind, explain(added), { result: added, nextCluster: added.cluster })
    return null
  }

  // ---------------------------------------------------------------------------
  // Setup card: start the cluster, create topics, start over
  // ---------------------------------------------------------------------------

  function onStart(event) {
    event.preventDefault()
    run('cluster', K.createCluster({ brokers: toInt(brokers) }), (r) => K.explainCreateCluster(r.cluster), 'Cluster not started')
  }

  function onCreateTopic(event) {
    event.preventDefault()
    const result = K.createTopic(cluster, {
      name: topicForm.name.trim(),
      partitions: toInt(topicForm.partitions),
      replicationFactor: toInt(topicForm.replicationFactor),
      minIsr: toInt(topicForm.minIsr),
    })
    if (run('topic', result, (r) => K.explainCreateTopic(r.topic), 'Topic rejected')) {
      setSelected(result.topic.name)
      setTopicForm({ ...topicForm, name: freeTopicName(result.cluster) })
    }
  }

  async function onStartOver() {
    if (cluster.topics.length > 0 && !(await confirm({
      title: 'Start over?', message: 'The cluster, its topics, clients and the log are cleared.', confirmLabel: 'Start over', danger: true,
    }))) return
    setSim((s) => ({ ...EMPTY, session: s.session + 1 }))
    setTopicForm(DEFAULT_TOPIC)
    setSelected(null)
    setInsightTab('explain')
    setTrying(null)
  }

  /** Replaces everything with a concept's setup: its steps are logged, then a "Ready to try" entry. */
  async function loadSetup(id) {
    const setup = setups[id]
    const concept = concepts.find((c) => c.id === id)
    if (!setup || !concept) return
    if (cluster?.topics.length > 0 && !(await confirm({
      title: `Set up the simulator for "${concept.term}"?`,
      message: 'This replaces the current cluster, its clients and the log.',
      confirmLabel: 'Set it up',
    }))) return
    const built = K.runSetup(setup.steps)
    if (!built.ok) {
      showError('Setup failed', built.error)
      return
    }
    const log = built.entries.map((entry, i) => ({ id: i + 1, ...entry }))
    const view = K.explainSetup({ term: concept.term, entries: built.entries, settings: setup.settings })
    const ready = { id: log.length + 1, kind: 'setup', view, result: null, cluster: built.cluster }
    setSim((s) => ({ cluster: built.cluster, log: [...log, ready], nextLogId: ready.id + 1, current: ready, session: s.session + 1 }))
    setBrokers(setup.form?.brokers ?? '3')
    setTopicForm({ ...DEFAULT_TOPIC, name: freeTopicName(built.cluster), ...setup.form?.topic })
    setSelected(built.cluster?.topics.at(-1)?.name ?? null)
    setInsightTab('explain')
    setTrying({ id, term: concept.term, next: setup.next, panel: setup.panel, stage: setup.stage })
  }

  // ---------------------------------------------------------------------------
  // Operations from the controls panel
  // ---------------------------------------------------------------------------

  const actions = {
    error: showError,
    selectTopic: setSelected,

    addProducer: (acks, settings) => add('producer', K.addProducer(cluster, { topic: topic.name, acks }), (r) => K.explainAddProducer(r.producer),
      (r) => K.configureProducer(r.cluster, r.producer.id, settings)),
    produce: (id, batch) => run('produce', K.produce(cluster, id, batch), K.explainProduce, 'Send rejected'),
    configureProducer: (id, change) => configure(K.configureProducer(cluster, id, change)),
    setProducerUp: (id, up) => run(up ? 'producer-up' : 'producer-down', K.setProducerUp(cluster, id, up), K.explainProducerState, 'Producer unchanged'),

    addGroup: (form) => add('group', K.addGroup(cluster, { ...form, topic: topic.name }), (r) => K.explainAddGroup(r.group)),
    addConsumer: (groupId, settings) => add('rebalance', K.addConsumer(cluster, groupId), (r) => K.explainRebalance(r, r.cluster),
      (r) => K.configureConsumer(r.cluster, groupId, r.consumer.id, settings)),
    leaveConsumer: (groupId, id) => run('rebalance', K.leaveConsumer(cluster, groupId, id), (r) => K.explainRebalance(r, r.cluster), 'Consumer did not leave'),
    crashConsumer: (groupId, id) => run('crash', K.crashConsumer(cluster, groupId, id), K.explainCrashConsumer, 'Consumer did not crash'),
    configureConsumer: (groupId, id, change) => configure(K.configureConsumer(cluster, groupId, id, change)),
    configureGroup: (groupId, change) => configure(K.configureGroup(cluster, groupId, change)),
    expireSessions: (groupId) => run('rebalance', K.expireSessions(cluster, groupId), (r) => K.explainRebalance(r, r.cluster), 'Nothing timed out'),
    poll: (groupId, id) => run('poll', K.pollConsumer(cluster, groupId, id), (r) => K.explainPoll(r.group, [{ consumer: r.consumer, fetches: r.fetches }]), 'Poll failed'),
    pollGroup: (groupId) => run('poll', K.pollGroup(cluster, groupId), (r) => K.explainPoll(r.group, r.polls), 'Poll failed'),

    run: (seconds) => run('run', K.runFor(cluster, seconds), K.explainRun, 'Nothing to run'),

    stopBroker: (id) => run('broker-down', K.stopBroker(cluster, id), K.explainStopBroker, 'Broker not stopped'),
    startBroker: (id) => run('broker-up', K.startBroker(cluster, id), K.explainStartBroker, 'Broker not started'),
    electLeaders: () => run('election', K.electPreferredLeaders(cluster), K.explainElection, 'Election failed'),
  }

  const field = (key) => ({ value: topicForm[key], onChange: (e) => setTopicForm({ ...topicForm, [key]: e.target.value }) })
  // Highlights only describe the cluster as it is now, so a replayed older step shows none.
  const latest = sim.current && sim.current.id === sim.log.at(-1)?.id ? sim.current : null

  return (
    <div className={cx('sim')}>
      {/* Reading the URL makes this part render in the browser only, so it sits in its own Suspense. */}
      <Suspense fallback={null}><SetupFromUrl onSetup={loadSetup} /></Suspense>
      {confirmDialog}
      {/* One card: cluster setup on top, its stats below. The page header already names the system. */}
      <Overview cluster={cluster}>
        {!cluster ? (
          <form className={cx('setup-form')} aria-label="Start cluster" onSubmit={onStart}>
            <label>Brokers
              <input type="number" min={K.MIN_BROKERS} max={K.MAX_BROKERS} required value={brokers} onChange={(e) => setBrokers(e.target.value)} />
            </label>
            <button type="submit" className={cx('btn', 'primary')}>Start cluster</button>
          </form>
        ) : (
          <form className={cx('setup-form')} aria-label="Create topic" onSubmit={onCreateTopic}>
            <span className={cx('locked-key')}>Brokers <strong>{cluster.brokers.length}</strong></span>
            <label>Topic
              <input className={cx('wide')} type="text" maxLength={K.MAX_TOPIC_NAME} required {...field('name')} />
            </label>
            <label>Partitions
              <input type="number" min={1} max={K.MAX_PARTITIONS} required {...field('partitions')} />
            </label>
            {/* No max: a replication factor above the broker count reaches the engine, which explains why Kafka refuses it. */}
            <label>RF
              <input type="number" min={1} required {...field('replicationFactor')} />
            </label>
            <label>Min ISR
              <input type="number" min={1} required {...field('minIsr')} />
            </label>
            <button type="submit" className={cx('btn', 'primary')}>Create topic</button>
            <button type="button" className={cx('btn')} onClick={onStartOver}>Start over</button>
          </form>
        )}
      </Overview>

      {trying && (
        <section className={cx('try-banner')} aria-label="What to try">
          <div className={cx('try-text')}>
            <p className={cx('try-title')}><span className={cx('kind', 'kind-setup')}>TRY IT</span> {trying.term}</p>
            <p><Rich text={trying.next} /></p>
          </div>
          <div className={cx('try-actions')}>
            <Link className={cx('btn', 'small')} href={`/systems/${meta.slug}/concepts/#concept-${trying.id}`}>Back to the concept</Link>
            <button type="button" className={cx('btn', 'small')} onClick={() => setTrying(null)}>Dismiss</button>
          </div>
        </section>
      )}

      <div className={cx('workspace')}>
        <Controls key={sim.session} cluster={cluster} topic={topic} actions={actions} initialTab={trying?.panel} />
        <Stage key={`stage-${sim.session}`} cluster={cluster} topic={topic} current={latest} initialTab={trying?.stage} onSelectTopic={setSelected} />
        <Insight
          current={sim.current}
          log={sim.log}
          tab={insightTab}
          onTab={setInsightTab}
          onReplay={(entry) => { setSim({ ...sim, current: { ...entry, replay: true } }); setInsightTab('explain') }}
        />
      </div>
    </div>
  )
}

/**
 * Loads the setup named by ?try=<concept id>, then removes the parameter so Back, Forward or a
 * reload does not replace the simulator's state again. `handled` stops a second load of the same
 * request (React runs effects twice in development).
 */
function SetupFromUrl({ onSetup }) {
  const id = useSearchParams().get('try')
  const handled = useRef(null)
  useEffect(() => {
    if (!id) {
      handled.current = null
      return
    }
    if (handled.current === id) return
    handled.current = id
    onSetup(id)
    const url = new URL(window.location.href)
    url.searchParams.delete('try')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [id, onSetup])
  return null
}
