'use client'

import { DataTable, Rich, Tabs } from '@/components/simulator/bits'
import * as S from '../engine/index.js'
import { cx } from './cx.js'

const KIND_LABEL = { create: 'CREATE', insert: 'INSERT', bulk: 'BULK INSERT', read: 'READ', scale: 'SCALE', split: 'SPLIT', index: 'INDEX', error: 'REJECTED' }
const CHART_ROWS = 8
const VERDICT = { throttled: '429 rate limited', near: 'near limit', ok: 'within budget' }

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
          <h3>{view.title}</h3>
        </div>
        {current.ru > 0 && <div className={cx('ru-chip')}><b>{S.fmtNum(current.ru)}</b><span>RU</span></div>}
      </div>
      <LoadChart load={current.result?.load} />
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
      <Results docs={view.results} total={current.result?.totalReturned} />
    </div>
  )
}

function Results({ docs, total }) {
  if (!docs?.length) return null
  const caption = `Returned documents${total > docs.length ? ` (first ${docs.length} of ${S.fmtInt(total)})` : ''}`
  const rows = docs.map((d) => [d.studentId, d.courseName, d.status])
  return <DataTable table={{ caption, columns: ['studentId', 'courseName', 'status'], rows }} />
}

/**
 * Horizontal bars of RU/s demand per partition with the budget drawn as a line.
 * The axis stretches past the budget (up to 4x) so overflow shows as a red tail.
 */
function LoadChart({ load }) {
  if (!load?.rows.length) return null
  const axis = Math.max(1.25, Math.min(load.rows[0].utilization, 4))
  const at = (fraction) => (Math.min(fraction, axis) / axis) * 100
  const rate = (n) => `${S.fmtInt(Math.floor(n))} ${load.unit}`
  const rest = load.rows.length - CHART_ROWS
  const fact = (label, value) => <div><dt>{label}</dt><dd>{value}</dd></div>
  return (
    <section className={cx('load-chart', `status-${load.status}`)} aria-label="Rate limit check">
      <div className={cx('lc-head')}>
        <h4>Rate limit check</h4>
        <span className={cx('verdict', `verdict-${load.status}`)}>{VERDICT[load.status]}</span>
      </div>
      <p className={cx('lc-sub')}>At {rate(load.rate)}. Each partition&apos;s budget is {S.fmtInt(load.budget)} RU/s (the line).</p>
      <div className={cx('lc-plot')} style={{ '--limit': at(1) / 100 }}>
        <ul className={cx('lc-rows')}>
          {load.rows.slice(0, CHART_ROWS).map((row) => (
            <li key={row.partitionId} className={cx(`lc-${row.status}`)}>
              <span className={cx('lc-name')}>P{row.partitionId}</span>
              <span className={cx('lc-bar')} aria-hidden="true">
                <span className={cx('lc-fill')} style={{ width: `${at(Math.min(row.utilization, 1))}%` }} />
                {row.utilization > 1 && (
                  <span className={cx('lc-over')} style={{ left: `${at(1)}%`, width: `${at(row.utilization) - at(1)}%` }} />
                )}
              </span>
              <span className={cx('lc-val')}>{S.fmtInt(row.demand)} RU/s <small>{S.fmtInt(row.utilization * 100)}%</small></span>
            </li>
          ))}
        </ul>
        <span className={cx('lc-limit')} aria-hidden="true" />
      </div>
      {rest > 0 && (
        <p className={cx('more')}>+ {rest} more partition(s), each at {S.fmtInt(load.rows[CHART_ROWS].utilization * 100)}% or less</p>
      )}
      <dl className={cx('lc-facts')}>
        {fact('429s start above', rate(load.maxRate))}
        {fact('Even spread would allow', rate(load.evenMaxRate))}
        {load.ceilingRate !== null && fact('Ceiling, even with max RU/s', rate(load.ceilingRate))}
      </dl>
    </section>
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
              {entry.view.title}
              {entry.ru > 0 && <span className={cx('ru')}> ({S.fmtNum(entry.ru)} RU)</span>}
              {entry.result?.load?.status === 'throttled' && <> <span className={cx('pill', 'pill-429')}>429</span></>}
            </button>
          </li>
        ))}
      </ol>
    </>
  )
}
