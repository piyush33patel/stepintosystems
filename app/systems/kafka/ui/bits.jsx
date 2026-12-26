'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import styles from './simulator.module.css'

/** Class names from the CSS module: cx('card', isHot && 'state-hot'). */
export const cx = (...names) => names.filter(Boolean).map((name) => styles[name] ?? name).join(' ')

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
  return <span className={cx('badge', tone)}>{children}</span>
}

/** Topics and producers get colours in the order they were created; the palette is t0 to t7 in the CSS module. */
export const colorClass = (index) => `t${index % 8}`
