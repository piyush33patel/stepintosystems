'use client'

// The "On this tab" list beside the concept cards. It marks the concept being read
// (aria-current, styled in globals.css):
// - clicking an entry, or anywhere on a concept card, selects that concept and keeps it selected,
//   even when the card sits too low on the page to scroll to the top;
// - scrolling with the wheel, touch, keys or the scrollbar hands the selection back to the scroll position:
//   the selected concept is the last card whose top has passed the reading line.

import { useEffect, useRef, useState } from 'react'

const PREFIX = 'concept-'

/** items: [{ id, term, num }], where each card is a section with id `concept-<id>`. */
export default function ConceptToc({ items }) {
  const [active, setActive] = useState(null)
  // True after a click picked a concept, until the reader scrolls for themselves.
  const pinned = useRef(false)

  useEffect(() => {
    const ids = items.map((item) => item.id)
    const sections = () => ids.map((id) => document.getElementById(PREFIX + id)).filter(Boolean)
    let frame = 0

    function fromScroll() {
      frame = 0
      if (pinned.current) return
      const list = sections()
      if (list.length === 0) return
      const root = document.documentElement
      const atBottom = window.scrollY + window.innerHeight >= root.scrollHeight - 2
      if (atBottom && window.scrollY > 0) { setActive(ids[ids.length - 1]); return }
      const padding = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0
      const line = Math.max(padding + 16, window.innerHeight * 0.3)
      let current = list[0]
      for (const section of list) {
        if (section.getBoundingClientRect().top <= line) current = section
      }
      setActive(current.id.slice(PREFIX.length))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fromScroll) }

    function pick(id) {
      if (!ids.includes(id)) return
      pinned.current = true
      setActive(id)
    }
    function fromHash() {
      const hash = decodeURIComponent(window.location.hash.slice(1))
      if (hash.startsWith(PREFIX)) pick(hash.slice(PREFIX.length))
    }
    function onClick(event) {
      const card = event.target.closest?.(`section[id^="${PREFIX}"]`)
      if (card) pick(card.id.slice(PREFIX.length))
    }
    function release() {
      if (!pinned.current) return
      pinned.current = false
      schedule()
    }
    const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
    function onKey(event) {
      const editing = event.target.closest?.('input, textarea, select, [contenteditable="true"]')
      if (SCROLL_KEYS.has(event.key) && !editing) release()
    }
    // Dragging the page's scrollbar lands on <html> itself.
    const onPointer = (event) => { if (event.target === document.documentElement) release() }

    const initial = requestAnimationFrame(() => {
      if (window.location.hash) fromHash()
      if (!pinned.current) fromScroll()
    })
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    window.addEventListener('hashchange', fromHash)
    window.addEventListener('wheel', release, { passive: true })
    window.addEventListener('touchmove', release, { passive: true })
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    document.addEventListener('click', onClick)
    return () => {
      cancelAnimationFrame(initial)
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('hashchange', fromHash)
      window.removeEventListener('wheel', release)
      window.removeEventListener('touchmove', release)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('click', onClick)
    }
  }, [items])

  return (
    <nav className="concept-toc" aria-label="Concepts on this tab">
      <p className="toc-title">On this tab</p>
      <ol>
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${PREFIX}${item.id}`}
              aria-current={active === item.id ? 'location' : undefined}
              onClick={() => { pinned.current = true; setActive(item.id) }}
            >
              <span className="toc-num">{item.num}</span>{item.term}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}
