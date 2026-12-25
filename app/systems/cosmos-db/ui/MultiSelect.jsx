'use client'

// Multi-select combobox (Read tab "Values"): pick several values from the data, each becoming a chip;
// type to filter; type a value that is not in the data and press Enter (or a comma) to add it anyway.
// Keyboard: Down/Up move, Enter toggles the highlighted value (or adds the typed text),
// Backspace on an empty box removes the last chip, Esc closes.

import { useEffect, useId, useRef, useState } from 'react'
import { cx } from './bits.jsx'

const MAX_SHOWN = 50 // the list is a picker, not a data dump: type to narrow beyond this
const PLACEHOLDER = 'Pick or type values'
const byNatural = (a, b) => a.localeCompare(b, undefined, { numeric: true })

export default function MultiSelect({ labelId, values, onChange, getOptions, disabled }) {
  const id = useId()
  const inputRef = useRef(null)
  const listRef = useRef(null)
  const [typed, setTyped] = useState('')
  const [options, setOptions] = useState(null) // null = closed
  const [active, setActive] = useState(-1)

  const isOpen = options !== null
  const query = typed.trim().toLowerCase()
  const matches = isOpen ? (query ? options.filter((v) => v.toLowerCase().includes(query)) : options) : []
  const shown = matches.slice(0, MAX_SHOWN)
  const activeIndex = Math.min(active, shown.length - 1)

  useEffect(() => {
    if (activeIndex >= 0) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  function open() {
    if (isOpen || disabled) return
    setOptions([...new Set(getOptions().map(String))].sort(byNatural))
    setActive(-1)
  }

  function close() {
    setOptions(null)
    setActive(-1)
  }

  const toggle = (value) => onChange(values.includes(value) ? values.filter((v) => v !== value) : [...values, value])

  /** Typed text -> chips (commas separate several). */
  function commitTyped(text = typed, rest = '') {
    const tokens = text.split(',').map((t) => t.trim()).filter(Boolean)
    setTyped(rest)
    const fresh = [...new Set(tokens.filter((t) => !values.includes(t)))]
    if (fresh.length) onChange([...values, ...fresh])
  }

  function move(step) {
    if (!isOpen) { open(); return }
    if (!shown.length) return
    setActive(activeIndex < 0 && step < 0 ? shown.length - 1 : Math.max(0, Math.min(shown.length - 1, activeIndex + step)))
  }

  function onKeyDown(event) {
    const text = typed.trim()
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); move(1); break
      case 'ArrowUp': event.preventDefault(); move(-1); break
      case 'Enter': {
        if (!isOpen && !text) return // nothing to pick: let Enter submit the form
        event.preventDefault()
        if (activeIndex >= 0 && shown[activeIndex] !== undefined) toggle(shown[activeIndex])
        else if (isOpen && options.includes(text)) { setTyped(''); toggle(text) }
        else commitTyped()
        break
      }
      case 'Escape':
        if (isOpen) { event.preventDefault(); event.stopPropagation(); close() }
        break
      case 'Backspace':
        if (!typed && values.length) toggle(values[values.length - 1])
        break
      default:
    }
  }

  function onInput(event) {
    const value = event.target.value
    const lastComma = value.lastIndexOf(',')
    if (lastComma >= 0) commitTyped(value.slice(0, lastComma), value.slice(lastComma + 1)) // also handles pasting "a, b, c"
    else setTyped(value)
    setActive(-1)
    open()
  }

  function onBlur(event) {
    if (event.currentTarget.contains(event.relatedTarget)) return
    commitTyped()
    close()
  }

  const notes = []
  if (isOpen && matches.length > MAX_SHOWN) notes.push(`Showing ${MAX_SHOWN} of ${matches.length}. Type to narrow.`)
  if (isOpen && !matches.length) {
    notes.push(query ? `No match. Press Enter to add "${typed.trim()}".` : 'No values in the data yet. Type one and press Enter.')
  }

  return (
    <div className={cx('ms')} onBlur={onBlur}>
      <div
        className={cx('ms-control')}
        onClick={(event) => {
          const remove = event.target.closest('[data-remove]')
          if (remove) toggle(values[Number(remove.dataset.remove)])
          inputRef.current?.focus()
          if (!remove) open()
        }}
      >
        <ul className={cx('ms-chips')} aria-label="Selected values">
          {values.map((value, i) => (
            <li key={value} className={cx('ms-chip')}>
              <span title={value}>{value}</span>
              <button type="button" className={cx('ms-chip-x')} data-remove={i} aria-label={`Remove ${value}`} disabled={disabled}>&times;</button>
            </li>
          ))}
        </ul>
        <input
          ref={inputRef}
          className={cx('ms-input')}
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-labelledby={labelId}
          aria-activedescendant={activeIndex >= 0 ? `${id}-o${activeIndex}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={values.length ? '' : PLACEHOLDER}
          value={typed}
          disabled={disabled}
          onChange={onInput}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul
        ref={listRef}
        className={cx('ms-list')}
        id={`${id}-list`}
        role="listbox"
        aria-multiselectable="true"
        aria-labelledby={labelId}
        hidden={!isOpen}
        // Keep focus in the input so the list stays open for more picks.
        onMouseDown={(event) => {
          event.preventDefault()
          const option = event.target.closest('[role="option"]')
          if (option) toggle(shown[Number(option.dataset.i)])
        }}
      >
        {shown.map((value, i) => (
          <li
            key={value}
            role="option"
            id={`${id}-o${i}`}
            data-i={i}
            data-active={i === activeIndex}
            className={cx('ms-option', i === activeIndex && 'active')}
            aria-selected={values.includes(value)}
          >
            <span className={cx('ms-check')} aria-hidden="true" />
            <span className={cx('ms-text')} title={value}>{value}</span>
          </li>
        ))}
        {notes.map((note) => <li key={note} className={cx('ms-note')} role="presentation">{note}</li>)}
      </ul>
    </div>
  )
}
