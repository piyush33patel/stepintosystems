'use client'

// The Cosmos DB partition simulator: UI events -> engine -> explanation -> render.
// The engine changes the collection in place; every operation then stores a new log entry in
// React state, which re-renders the page from the collection as it is now.

import { useState } from 'react'
import { useConfirm } from '@/components/ConfirmDialog'
import * as S from '../engine/index.js'
import { cx } from './bits.jsx'
import Controls from './Controls.jsx'
import Insight from './Insight.jsx'
import { COMPACT_AT, Overview, PartitionGrid } from './Partitions.jsx'

const MAX_LOG = 200
const SHARD_KEYS = [
  ['courseName', 'courseName'],
  ['studentId', 'studentId'],
  ['_id', '_id (studentId_courseName)'],
  ['status', 'status'],
  ['', 'Unsharded (no shard key)'],
]
const EMPTY = { coll: null, current: null, log: [], nextLogId: 1, session: 1 }

export default function Simulator() {
  const [sim, setSim] = useState(EMPTY)
  const [costModel, setCostModel] = useState({ ...S.DEFAULT_COST_MODEL })
  const [view, setView] = useState({ logical: true, indexes: false })
  const [insightTab, setInsightTab] = useState('explain')
  const [setup, setSetup] = useState({ shardKey: 'courseName', ru: '40000' })
  const [scaleRu, setScaleRu] = useState('')
  const [confirm, confirmDialog] = useConfirm()
  const { coll } = sim

  /** Add entries to the log; `show` picks which one the explanation panel displays. */
  function commit(entries, { nextColl = coll, show = entries.length - 1 } = {}) {
    let id = sim.nextLogId
    const added = entries.map((entry) => ({ ru: 0, ...entry, id: id++ }))
    setSim({ ...sim, coll: nextColl, log: [...sim.log, ...added].slice(-MAX_LOG), nextLogId: id, current: added[show] })
    setInsightTab('explain')
  }

  const showError = (title, message) => commit([{ kind: 'error', result: null, view: S.explainError(title, message) }])

  /** Rate for the 429 check, or null (and an error shown) when it is out of range. */
  function readRate(value) {
    const rate = Number.parseInt(value, 10)
    if (Number.isFinite(rate) && rate >= 1 && rate <= S.MAX_RATE) return rate
    showError('Invalid rate', `Rate must be a whole number from 1 to ${S.fmtInt(S.MAX_RATE)} per second.`)
    return null
  }

  // ---------------------------------------------------------------------------
  // Create, scale, start over
  // ---------------------------------------------------------------------------

  function onCreate(event) {
    event.preventDefault()
    const result = S.createCollection({ shardKey: setup.shardKey || null, ru: Number.parseInt(setup.ru, 10), costModel })
    if (!result.ok) return showError('Create rejected', result.error)
    setScaleRu(String(result.collection.ru))
    commit([{ kind: 'create', result, view: S.explainCreate(result.collection) }], { nextColl: result.collection })
  }

  function onScale(event) {
    event.preventDefault()
    const wasCompact = coll.partitions.length >= COMPACT_AT
    const result = S.scale(coll, Number.parseInt(scaleRu, 10))
    if (!result.ok) return showError('Scale rejected', result.error)
    if (!wasCompact && coll.partitions.length >= COMPACT_AT) setView({ logical: false, indexes: false })
    // The scale summary is what's shown; each split follows it in the log (chronological order).
    commit([
      { kind: 'scale', result, view: S.explainScale(coll, result) },
      ...result.splits.map((split, i) => ({ kind: 'split', result: split, view: S.explainSplit(split, i + 1, result.splits) })),
    ], { show: 0 })
  }

  async function onStartOver() {
    if (coll.docCount > 0 && !(await confirm({
      title: 'Start over?', message: 'The collection, its documents and the log are cleared.', confirmLabel: 'Start over', danger: true,
    }))) return
    setSim((s) => ({ ...EMPTY, session: s.session + 1 }))
    setView({ logical: true, indexes: false })
    setInsightTab('explain')
  }

  // ---------------------------------------------------------------------------
  // Operations from the controls panel
  // ---------------------------------------------------------------------------

  const actions = {
    error: showError,

    insert(doc) {
      const result = S.insert(coll, doc)
      commit([{ kind: 'insert', result, view: S.explainInsert(coll, doc, result), ru: result.ok ? result.ru : 0 }])
    },

    bulk(label, generated, rateText) {
      if (!generated.ok) return showError('Invalid bulk settings', generated.error)
      const rate = readRate(rateText)
      if (rate === null) return
      const result = S.insertMany(coll, generated.docs)
      result.load = S.bulkLoad(coll, result, rate)
      const view = S.withLoad(coll, S.explainBulk(coll, label, result, generated.notes), result.load)
      commit([{ kind: 'bulk', result, view, ru: result.totalRu }])
    },

    read(raw, rateText) {
      const rate = readRate(rateText)
      if (rate === null) return
      const result = S.runQuery(coll, raw)
      if (!result.ok) return showError('Invalid filter', result.error)
      result.load = S.readLoad(coll, result, rate)
      commit([{ kind: 'read', result, view: S.withLoad(coll, S.explainRead(coll, result), result.load), ru: result.totalRu }])
    },

    addIndex(fields) {
      const result = S.addIndex(coll, fields)
      if (!result.ok) return showError('Index rejected', result.error)
      commit([{ kind: 'index', result, view: S.explainIndex(coll, result.index) }])
    },

    addSuggestedIndexes() {
      const added = [['studentId', 'courseName'], ['courseName']]
        .map((fields) => S.addIndex(coll, fields))
        .filter((r) => r.ok)
      if (!added.length) return showError('Nothing to add', 'The suggested indexes already exist (or the shard key index covers them).')
      commit(added.map((r) => ({ kind: 'index', result: r, view: S.explainIndex(coll, r.index) })))
    },

    setCost(key, value) {
      setCostModel({ ...costModel, [key]: value })
      if (coll) S.setCost(coll, key, value)
    },
  }

  return (
    <div className={cx('sim')}>
      {confirmDialog}
      {/* One card: collection setup on top, its stats and hash space below. The page header already names the system. */}
      <Overview coll={coll} current={sim.current}>
        {!coll ? (
          <form className={cx('setup-form')} aria-label="Create collection" onSubmit={onCreate}>
            <label>Shard key
              <select value={setup.shardKey} onChange={(e) => setSetup({ ...setup, shardKey: e.target.value })}>
                {SHARD_KEYS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>RU/s
              <input type="number" min={S.MIN_RU} max={S.MAX_RU} step={S.RU_STEP} required
                value={setup.ru} onChange={(e) => setSetup({ ...setup, ru: e.target.value })} />
            </label>
            <button type="submit" className={cx('btn', 'primary')}>Create collection</button>
          </form>
        ) : (
          <form className={cx('setup-form')} aria-label="Scale throughput" onSubmit={onScale}>
            <span className={cx('locked-key')}>Shard key <strong>{S.keyLabel(coll)}</strong> <span className={cx('pill', 'pill-lock')}>locked</span></span>
            <label>RU/s
              <input type="number" min={S.MIN_RU} max={coll.shardKey === null ? S.MAX_RU_PER_PARTITION : S.MAX_RU} step={S.RU_STEP} required
                value={scaleRu} onChange={(e) => setScaleRu(e.target.value)} />
            </label>
            <button type="submit" className={cx('btn', 'primary')}>Scale</button>
            <span className={cx('setup-hint')}>
              min {S.fmtInt(S.minRu(coll.highestRu))} RU/s{coll.shardKey === null ? ', max 10,000 (unsharded)' : ''}
            </span>
            <button type="button" className={cx('btn')} onClick={onStartOver}>Start over</button>
          </form>
        )}
      </Overview>

      <div className={cx('workspace')}>
        <Controls key={sim.session} coll={coll} costModel={costModel} actions={actions} />
        <PartitionGrid coll={coll} current={sim.current} view={view} onViewChange={(change) => setView({ ...view, ...change })} />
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
