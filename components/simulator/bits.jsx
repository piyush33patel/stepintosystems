'use client'

// Small parts every simulator is made of. Their look is in simulator.module.css.

import { createContext, use, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import shared from './simulator.module.css'

/**
 * Makes a system's cx, which turns names into class names: cx('card', isHot && 'state-hot').
 * Each name gives the class of the shared CSS module and the class of the system's own module
 * (`own`), so a system can add to or change the shared look by using the same name.
 */
export const makeCx = (own = {}) => (...names) => names.filter(Boolean)
  .map((name) => [shared[name], own[name]].filter(Boolean).join(' ') || name).join(' ')

const CxContext = createContext(makeCx())
/** The cx of the simulator a shared part is used in. */
export const useCx = () => use(CxContext)

/** The root of a simulator. `cx` comes from makeCx; the shared parts inside use it too. */
export function SimulatorRoot({ cx, children }) {
  return <CxContext value={cx}><div className={cx('sim')}>{children}</div></CxContext>
}

/** Text from the engine, where `backticks` mark code. */
export function Rich({ text }) {
  return String(text).split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
}

/**
 * "?" bubble: shows on hover or keyboard focus, so labels stay short.
 * The bubble is rendered into document.body (a portal) and placed with position: fixed from the
 * icon's screen position. Inside the panel it would be clipped by overflow: auto and painted under
 * the stage, because the sticky panel is its own stacking context. It flips above the icon near
 * the bottom of the window and is kept inside the window's left and right edges.
 * Screen readers get the text from a hidden copy next to the icon (aria-describedby).
 */
export function Tip({ text, about }) {
  const cx = useCx()
  const id = useId()
  const anchor = useRef(null)
  const bubble = useRef(null)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    if (!open) return undefined
    const place = () => {
      const icon = anchor.current?.getBoundingClientRect()
      const box = bubble.current
      if (!icon || !box) return
      const gap = 6
      const margin = 8
      const width = box.offsetWidth
      const height = box.offsetHeight
      const viewWidth = document.documentElement.clientWidth
      const viewHeight = window.innerHeight
      const left = Math.max(margin, Math.min(icon.left, viewWidth - width - margin))
      const below = icon.bottom + gap
      const above = icon.top - gap - height
      const top = below + height > viewHeight - margin && above >= margin ? above : below
      box.style.left = `${left}px`
      box.style.top = `${top}px`
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  return (
    <span
      ref={anchor}
      className={cx('tip')}
      tabIndex={0}
      aria-label={`More info about ${about}`}
      aria-describedby={id}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => { if (document.activeElement !== anchor.current) setOpen(false) }}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(event) => { if (event.key === 'Escape') { setOpen(false); event.currentTarget.blur() } }}
    >
      ?
      <span className={cx('sr-only')} id={id}>{text}</span>
      {open && createPortal(
        <span ref={bubble} className={cx('tip-text')} aria-hidden="true">{text}</span>,
        document.body,
      )}
    </span>
  )
}

/**
 * WAI-ARIA tabs (arrow keys, Home and End). Controlled: the parent holds the selected id.
 * tabs: [{ id, label, content }]
 */
export function Tabs({ label, tabs, selected, onSelect }) {
  const cx = useCx()
  const base = useId()
  const tabId = (id) => `${base}-tab-${id}`
  const panelId = (id) => `${base}-panel-${id}`

  function onKeyDown(event, index) {
    const moves = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }
    if (!(event.key in moves)) return
    event.preventDefault()
    const next = tabs[(moves[event.key] + tabs.length) % tabs.length]
    onSelect(next.id)
    document.getElementById(tabId(next.id))?.focus()
  }

  return (
    <>
      <div className={cx('tabs')} role="tablist" aria-label={label}>
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabId(tab.id)}
            aria-controls={panelId(tab.id)}
            aria-selected={tab.id === selected}
            tabIndex={tab.id === selected ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <section key={tab.id} role="tabpanel" id={panelId(tab.id)} aria-labelledby={tabId(tab.id)} hidden={tab.id !== selected}>
          {tab.content}
        </section>
      ))}
    </>
  )
}

const WRAP_CELL_AT = 18

/** table: { caption, columns, rows: [[cell]], rowClasses? } */
export function DataTable({ table }) {
  const cx = useCx()
  return (
    <div className={cx('table-wrap')}>
      <table>
        <caption>{table.caption}</caption>
        <thead>
          <tr>{table.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i} className={cx(table.rowClasses?.[i])}>
              {row.map((value, j) => (
                <td key={j} className={String(value).length > WRAP_CELL_AT ? cx('wrap') : undefined}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Badge({ tone, children }) {
  const cx = useCx()
  return <span className={cx('badge', tone)}>{children}</span>
}

// ---------------------------------------------------------------------------
// Lists in the controls panel
// ---------------------------------------------------------------------------

/** What a tab lists, with the button that adds one. */
export function ListHead({ title, count, addLabel, onAdd }) {
  const cx = useCx()
  return (
    <div className={cx('list-head')}>
      <h3>{title} {count > 0 && <span className={cx('count')}>{count}</span>}</h3>
      <button type="button" className={cx('btn', 'small', 'primary')} aria-haspopup="dialog" onClick={onAdd}>{addLabel}</button>
    </div>
  )
}

/** State for a dialog's fields: field('rate') gives the value and onChange of one input. */
export function useFields(initial) {
  const [form, setForm] = useState(initial)
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) })
  return [form, field]
}

/** The gear next to a name: opens its settings in a dialog. Hovering shows them (`summary`). */
export function SettingsButton({ about, summary, disabled, onClick }) {
  const cx = useCx()
  return (
    <button type="button" className={cx('icon-btn')} aria-label={`Settings of ${about}`} title={summary} aria-haspopup="dialog" disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.8 1.17V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-2.9-1.08l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0-1.17-2.8H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.08-2.9l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 2.8-1.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 2.9 1.08l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0 1.17 2.8H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  )
}

// ---------------------------------------------------------------------------
// Stage: sections of rows that open on click
// ---------------------------------------------------------------------------

/** Which cards of a section are open: { isOpen(name), setCard(name, open) }. */
const FoldContext = createContext(null)

/**
 * A stage section whose title folds it. Hidden, not removed, so its cards stay as they were.
 * Inside a tab, leave the title out: the tab names the section, and `lead` goes before the hint.
 * cards: the names of its cards, so one button can open or close them all.
 * openHint: replaces the hint while any card is open.
 */
export function Section({ title, lead, hint, openHint = hint, cards, children }) {
  const cx = useCx()
  const [shown, setShown] = useState(true)
  const [openCards, setOpenCards] = useState(() => new Set())
  const id = useId()
  const anyOpen = shown && cards.some((name) => openCards.has(name))
  const allOpen = shown && cards.every((name) => openCards.has(name))

  function setCard(name, open) {
    setOpenCards((before) => {
      if (before.has(name) === open) return before
      const after = new Set(before)
      if (open) after.add(name)
      else after.delete(name)
      return after
    })
  }
  function onToggleAll() {
    setShown(true)
    for (const name of cards) setCard(name, !allOpen)
  }

  return (
    <div className={cx('stage-sect')}>
      <div className={cx('stage-head')}>
        {title ? (
          <h2>
            <button type="button" id={`${id}-title`} className={cx('fold-title')} aria-expanded={shown} aria-controls={id} onClick={() => setShown(!shown)}>{title}</button>{' '}
            <span className={cx('hint')}>{anyOpen ? openHint : hint}</span>
          </h2>
        ) : (
          <div className={cx('stage-lead')}>{lead}<span className={cx('hint')}>{anyOpen ? openHint : hint}</span></div>
        )}
        {cards.length > 1 && (
          <button type="button" className={cx('fold-all')} aria-describedby={title && `${id}-title`} onClick={onToggleAll}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      <div id={id} className={cx('fold-list')} hidden={!shown}>
        <FoldContext value={{ isOpen: (name) => openCards.has(name), setCard }}>{children}</FoldContext>
      </div>
    </div>
  )
}

/**
 * One thing on the stage as a thin row: its name, a badge and its key facts. The rest is rendered
 * only while the row is open, which keeps long lists fast.
 */
export function FoldCard({ name, badge, facts, states, style, children }) {
  const cx = useCx()
  const { isOpen, setCard } = use(FoldContext)
  return (
    <details className={cx('card', 'fold', ...states)} style={style} open={isOpen(name)} onToggle={(e) => setCard(name, e.currentTarget.open)}>
      <summary>
        <span className={cx('pid')}>{name}</span>
        {badge}
        <span className={cx('facts')}>{facts.filter(Boolean).map((fact, i) => <span key={i}>{fact}</span>)}</span>
      </summary>
      {isOpen(name) && <div className={cx('fold-body')}>{children}</div>}
    </details>
  )
}

/** Things without a fixed colour get one in the order they were created; the palette is t0 to t7 in the CSS module. */
export const colorClass = (index) => `t${index % 8}`
