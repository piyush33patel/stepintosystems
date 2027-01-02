'use client'

// Values over time: one 2px line per series on one axis, end labels, a crosshair with a tooltip
// (pointer or arrow keys), and a table view. Series colours are the first four validated slots.

import { useState } from 'react'
import { fmtDuration, fmtInt as fmt } from '@/lib/format'
import { DataTable, useCx } from './bits'
import styles from './LineChart.module.css'

const W = 420
const H = 160
const M = { top: 10, right: 92, bottom: 22, left: 44 }
const css = (...names) => names.map((name) => styles[name]).join(' ')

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

/**
 * chart: { title, unit, series: [{ name, points: [{ t, value }] }], seriesName, omitted?, max? }.
 * t is in seconds. seriesName is what one line stands for ("group"). max fixes the top of the axis.
 */
export default function LineChart({ chart }) {
  const cx = useCx()
  const [hover, setHover] = useState(null)
  const times = chart.series[0].points.map((p) => p.t)
  const maxT = times.at(-1) || 1
  const top = chart.max ?? niceMax(Math.max(...chart.series.flatMap((s) => s.points.map((p) => p.value))))
  const x = (t) => M.left + (t / maxT) * (W - M.left - M.right)
  const y = (v) => M.top + (1 - v / top) * (H - M.top - M.bottom)
  const ticks = [0, top / 2, top]
  const ends = spread(chart.series.map((s) => y(s.points.at(-1).value)), 12, M.top, H - M.bottom)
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
    <section className={css('chart')} aria-label={chart.title}>
      <div className={css('lc-head')}>
        <h4>{chart.title} <span className={cx('hint')}>({chart.unit})</span></h4>
        {chart.series.length > 1 && (
          <ul className={css('chart-legend')} aria-label={`One line per ${chart.seriesName}`}>
            {chart.series.map((s, i) => <li key={s.name}><span className={css('legend-swatch', `s${i + 1}`)} aria-hidden="true" />{s.name}</li>)}
          </ul>
        )}
      </div>
      <div className={css('chart-wrap')}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0}
          aria-label={`${chart.title}. Use the arrow keys to read values, or open the table below.`}
          onPointerMove={pick} onPointerLeave={() => setHover(null)} onKeyDown={onKeyDown} onBlur={() => setHover(null)}>
          {ticks.map((v) => (
            <g key={v} className={css('grid')}>
              <line x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} />
              <text x={M.left - 6} y={y(v)} dy="0.32em" textAnchor="end">{fmt(v)}</text>
            </g>
          ))}
          {[0, maxT / 2, maxT].map((t) => (
            <text key={t} className={css('axis-label')} x={x(t)} y={H - 6} textAnchor={t === 0 ? 'start' : t === maxT ? 'end' : 'middle'}>{fmtDuration(t)}</text>
          ))}
          {chart.series.map((s, i) => (
            <g key={s.name} className={css(`s${i + 1}`)}>
              <polyline className={css('series-line')} points={s.points.map((p) => `${x(p.t)},${y(p.value)}`).join(' ')} />
              <circle className={css('series-end')} cx={x(s.points.at(-1).t)} cy={y(s.points.at(-1).value)} r={4} />
              <text className={css('end-label')} x={W - M.right + 8} y={ends[i]} dy="0.32em">{s.name} {fmt(s.points.at(-1).value)}</text>
            </g>
          ))}
          {index !== null && (
            <g className={css('crosshair')}>
              <line x1={x(times[index])} x2={x(times[index])} y1={M.top} y2={H - M.bottom} />
              {chart.series.map((s, i) => <circle key={s.name} className={css(`s${i + 1}`)} cx={x(times[index])} cy={y(s.points[index].value)} r={4} />)}
            </g>
          )}
          <rect className={css('hit')} x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} />
        </svg>
        {index !== null && (
          <div className={css('chart-tip')} role="status" style={{ left: `${(x(times[index]) / W) * 100}%` }}>
            <strong>{fmtDuration(times[index])}</strong>
            {chart.series.map((s, i) => (
              <span key={s.name}><span className={css('legend-swatch', `s${i + 1}`)} aria-hidden="true" />{s.name}: {fmt(s.points[index].value)}</span>
            ))}
          </div>
        )}
      </div>
      {chart.omitted > 0 && <p className={cx('more')}>+ {chart.omitted} more {chart.seriesName}(s) not drawn.</p>}
      <details className={css('chart-table')}>
        <summary>Show as table</summary>
        <DataTable table={{
          caption: `${chart.title} (${chart.unit})`,
          columns: ['Time', ...chart.series.map((s) => s.name)],
          rows: times.map((t, i) => [fmtDuration(t), ...chart.series.map((s) => fmt(s.points[i].value))]),
        }} />
      </details>
    </section>
  )
}
