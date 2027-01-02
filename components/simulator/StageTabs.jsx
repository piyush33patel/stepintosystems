'use client'

// The stage as a panel of tabs, for a system that shows more than one kind of thing.

import { useState } from 'react'
import { Tabs, useCx } from './bits'

/**
 * The open tab, and which other tabs the latest operation changed (they get a dot until opened).
 * A new operation keeps the open tab if it changed something there, and otherwise opens the tab it
 * did change, so its effect is always on screen.
 */
function useStageTab(current, changes, initial) {
  const [view, setView] = useState({ tab: initial, changed: [], seen: null })
  if (current && current.id !== view.seen) {
    const changed = changes[current.kind] ?? []
    const tab = changed.length === 0 || changed.includes(view.tab) ? view.tab : changed[0]
    setView({ tab, changed: changed.filter((t) => t !== tab), seen: current.id })
  }
  const onSelect = (tab) => setView((v) => ({ ...v, tab, changed: v.changed.filter((t) => t !== tab) }))
  return [view, onSelect]
}

/**
 * tabs: [{ id, name, count, content }]. current: the latest log entry, or null.
 * changes: the tabs each kind of operation changes, the main one first. Other kinds change none.
 */
export default function StageTabs({ label, tabs, current, changes, initialTab }) {
  const cx = useCx()
  const [view, onSelect] = useStageTab(current, changes, initialTab)
  const labelled = tabs.map((tab) => ({
    id: tab.id,
    label: (
      <>
        {tab.name} <span className={cx('count')}>{tab.count}</span>
        {view.changed.includes(tab.id) && <span className={cx('tab-dot')} title="Changed by the latest operation"><span className={cx('sr-only')}>, changed</span></span>}
      </>
    ),
    content: tab.content,
  }))
  return (
    <section className={cx('panel', 'stage', 'stage-panel')} aria-label={label}>
      <Tabs label={label} tabs={labelled} selected={view.tab} onSelect={onSelect} />
    </section>
  )
}
