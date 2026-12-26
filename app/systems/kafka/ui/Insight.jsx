'use client'

// "What just happened" and "Log" as tabs, the same panel as the Cosmos DB simulator's.
// Picking a log entry replays its explanation; it does not restore the cluster to that point.

import { useState } from 'react'
import { fmtDuration } from '../engine/index.js'
import { DataTable, Rich, Tabs, cx } from './bits.jsx'

const KIND_LABEL = {
  cluster: 'CLUSTER', topic: 'TOPIC', producer: 'PRODUCER', produce: 'PRODUCE', 'producer-down': 'PRODUCER DOWN',
  'producer-up': 'PRODUCER UP', group: 'GROUP', rebalance: 'REBALANCE', crash: 'CONSUMER CRASH', poll: 'POLL',
  'broker-down': 'BROKER DOWN', 'broker-up': 'BROKER UP', election: 'ELECTION', run: 'RUN', setup: 'SETUP', error: 'REJECTED',
}

export default function Insight({ current, log, tab, onTab, onReplay }) {
  const tabs = [
    { id: 'explain', label: 'What just happened', content: <Explanation current={current} /> },
    {
      id: 'log',
      label: <>Log <span className={cx('count')}>{log.length}</span></>,
      content: <Log log={log} onReplay={onReplay} />,
    },
  ]
  return (
    <aside className={cx('panel', 'insight')} aria-label="Explanation and log">
      <Tabs label="Explanation or log" tabs={tabs} selected={tab} onSelect={onTab} />
    </aside>
  )
}

function Explanation({ current }) {
  if (!current?.view) return <div aria-live="polite"><p className={cx('empty')}>Each operation is explained here, step by step.</p></div>
  const { view } = current
  return (
    <div aria-live="polite">
      <div className={cx('insp-head')}>
        <div>
          <span className={cx('kind', `kind-${current.kind}`)}>{KIND_LABEL[current.kind]}</span>
          {current.replay && <span className={cx('pill')}>replay</span>}
          <h3><Rich text={view.title} /></h3>
        </div>
      </div>
      {view.chart && <LagChart chart={view.chart} />}
      {(view.notes ?? []).map((note, i) => (
        <p key={i} className={cx('note', note.level)}>
          <strong>{note.level === 'warn' ? 'Watch out:' : 'Note:'}</strong><Rich text={note.text} />
        </p>
      ))}
      {view.steps.length > 0 && (
        <ol className={cx('steps')}>
          {view.steps.map((step, i) => <li key={i}><Rich text={step} /></li>)}
        </ol>
      )}
      {(view.tables ?? []).map((table, i) => <DataTable key={i} table={table} />)}
    </div>
  )
}

function Log({ log, onReplay }) {
  return (
    <>
      <p className={cx('hint')}>Newest first. Pick an entry to replay its explanation.</p>
      <ol className={cx('log')} reversed>
        {log.slice().reverse().map((entry) => (
          <li key={entry.id}>
            <button type="button" onClick={() => onReplay(entry)}>
              <Rich text={entry.view.title} />
              {entry.kind === 'error' && <> <span className={cx('pill', 'pill-bad')}>rejected</span></>}
            </button>
          </li>
        ))}
      </ol>
    </>
  )
}

// ---------------------------------------------------------------------------
// Lag over time: one 2px line per group on one axis, end labels, a crosshair with a tooltip
// (pointer or arrow keys), and a table view. Series colours are the first four validated slots.
// ---------------------------------------------------------------------------

const W = 420
const H = 160
const M = { top: 10, right: 92, bottom: 22, left: 44 }
const fmt = (n) => Math.round(n).toLocaleString('en-US')

/** A round axis maximum: 1, 2 or 5 times a power of ten, at least `max`. */
function niceMax(max) {
  if (max <= 0) return 10
  const step = 10 ** Math.floor(Math.log10(max))
  return [1, 2, 5, 10].map((m) => m * step).find((v) => v >= max)
}

/** Spreads end labels so they are at least `gap` apart, keeping their order. */
function spread(ys, gap, min, max) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0])
  for (let k = 1; k < order.length; k++) order[k][0] = Math.max(order[k][0], order[k - 1][0] + gap)
  const over = order.length ? order.at(-1)[0] - max : 0
  if (over > 0) for (const o of order) o[0] = Math.max(min, o[0] - over)
  const out = []
  for (const [y, i] of order) out[i] = y
  return out
}

function LagChart({ chart }) {
  const [hover, setHover] = useState(null)
  const times = chart.series[0].points.map((p) => p.t)
  const maxT = times.at(-1) || 1
  const top = niceMax(Math.max(...chart.series.flatMap((s) => s.points.map((p) => p.lag))))
  const x = (t) => M.left + (t / maxT) * (W - M.left - M.right)
  const y = (v) => M.top + (1 - v / top) * (H - M.top - M.bottom)
  const ticks = [0, top / 2, top]
  const ends = spread(chart.series.map((s) => y(s.points.at(-1).lag)), 12, M.top, H - M.bottom)
  const index = hover ?? null

  function pick(event) {
    const box = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - box.left) / box.width) * W
    const t = ((px - M.left) / (W - M.left - M.right)) * maxT
    let best = 0
    times.forEach((tt, i) => { if (Math.abs(tt - t) < Math.abs(times[best] - t)) best = i })
    setHover(best)
  }
  function onKeyDown(event) {
    const moves = { ArrowRight: 1, ArrowLeft: -1 }
    if (!(event.key in moves)) return
    event.preventDefault()
    setHover(Math.min(times.length - 1, Math.max(0, (index ?? times.length - 1) + moves[event.key])))
  }

  return (
    <section className={cx('lag-chart')} aria-label={chart.title}>
      <div className={cx('lc-head')}>
        <h4>{chart.title} <span className={cx('hint')}>({chart.unit})</span></h4>
        {chart.series.length > 1 && (
          <ul className={cx('chart-legend')} aria-label="Groups">
            {chart.series.map((s, i) => <li key={s.name}><span className={cx('legend-swatch', `s${i + 1}`)} aria-hidden="true" />{s.name}</li>)}
          </ul>
        )}
      </div>
      <div className={cx('chart-wrap')}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0}
          aria-label={`${chart.title}. Use the arrow keys to read values, or open the table below.`}
          onPointerMove={pick} onPointerLeave={() => setHover(null)} onKeyDown={onKeyDown} onBlur={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v} className={cx('grid')}>
              <line x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} />
              <text x={M.left - 6} y={y(v)} dy="0.32em" textAnchor="end">{fmt(v)}</text>
            </g>
          ))}
          {[0, maxT / 2, maxT].map((t) => (
            <text key={t} className={cx('axis-label')} x={x(t)} y={H - 6} textAnchor={t === 0 ? 'start' : t === maxT ? 'end' : 'middle'}>{fmtDuration(t)}</text>
          ))}
          {chart.series.map((s, i) => (
            <g key={s.name} className={cx(`s${i + 1}`)}>
              <polyline className={cx('series-line')} points={s.points.map((p) => `${x(p.t)},${y(p.lag)}`).join(' ')} />
              <circle className={cx('series-end')} cx={x(s.points.at(-1).t)} cy={y(s.points.at(-1).lag)} r={4} />
              <text className={cx('end-label')} x={W - M.right + 8} y={ends[i]} dy="0.32em">{s.name} {fmt(s.points.at(-1).lag)}</text>
            </g>
          ))}
          {index !== null && (
            <g className={cx('crosshair')}>
              <line x1={x(times[index])} x2={x(times[index])} y1={M.top} y2={H - M.bottom} />
              {chart.series.map((s, i) => <circle key={s.name} className={cx(`s${i + 1}`)} cx={x(times[index])} cy={y(s.points[index].lag)} r={4} />)}
            </g>
          )}
          <rect className={cx('hit')} x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} />
        </svg>
        {index !== null && (
          <div className={cx('chart-tip')} role="status" style={{ left: `${(x(times[index]) / W) * 100}%` }}>
            <strong>{fmtDuration(times[index])}</strong>
            {chart.series.map((s, i) => (
              <span key={s.name}><span className={cx('legend-swatch', `s${i + 1}`)} aria-hidden="true" />{s.name}: {fmt(s.points[index].lag)}</span>
            ))}
          </div>
        )}
      </div>
      {chart.omitted > 0 && <p className={cx('more')}>+ {chart.omitted} more group(s) not drawn.</p>}
      <details className={cx('chart-table')}>
        <summary>Show as table</summary>
        <DataTable table={{
          caption: `${chart.title} (${chart.unit})`,
          columns: ['Time', ...chart.series.map((s) => s.name)],
          rows: times.map((t, i) => [fmtDuration(t), ...chart.series.map((s) => fmt(s.points[i].lag))]),
        }} />
      </details>
    </section>
  )
}

