'use client'

// "What just happened" and "Log" as tabs. Picking a log entry replays its explanation; it does not
// restore the simulator to that point.

import { DataTable, Rich, Tabs, useCx } from './bits'
import LineChart from './LineChart'

/**
 * kindLabels: the label of each kind of operation. renderLead(current): what a system shows between
 * the title and the explanation, such as a command's reply.
 */
export default function Insight({ current, log, tab, onTab, onReplay, kindLabels, renderLead }) {
  const cx = useCx()
  const tabs = [
    { id: 'explain', label: 'What just happened', content: <Explanation current={current} kindLabels={kindLabels} renderLead={renderLead} /> },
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

function Explanation({ current, kindLabels, renderLead }) {
  const cx = useCx()
  if (!current?.view) return <div aria-live="polite"><p className={cx('empty')}>Each operation is explained here, step by step.</p></div>
  const { view } = current
  return (
    <div aria-live="polite">
      <div className={cx('insp-head')}>
        <div>
          <span className={cx('kind', `kind-${current.kind}`)}>{kindLabels[current.kind]}</span>
          {current.replay && <span className={cx('pill')}>replay</span>}
          <h3><Rich text={view.title} /></h3>
        </div>
      </div>
      {renderLead?.(current)}
      {view.chart && <LineChart chart={view.chart} />}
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
  const cx = useCx()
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
