'use client'

// Tabs of a system page are routes: /systems/<slug>/<tab>/. SystemLayout renders both parts:
// TabNav in the site header, TabPanels around the page. Both read the active tab from the URL with
// useSelectedLayoutSegment, so they share no state.
//
// One tab can be kept alive (the simulator): the layout renders it once and TabPanels only hides it
// on other tabs. Layouts stay mounted across navigation between their child routes, so the
// simulator keeps its state while you read a concept and come back.

import Link from 'next/link'
import { useSelectedLayoutSegment } from 'next/navigation'
import { useEffect, useRef } from 'react'

/** Links to every tab; the active one is marked with aria-current. */
export function TabNav({ base, tabs, label }) {
  const active = useSelectedLayoutSegment()
  return (
    <nav className="system-tabs" aria-label={label}>
      {tabs.map((tab) => (
        <Link key={tab.id} href={`${base}/${tab.id}/`} aria-current={tab.id === active ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}

/** The kept-alive tab (hidden unless active), then the route's own page. */
export function TabPanels({ keepId, kept, children }) {
  const active = useSelectedLayoutSegment()
  const previous = useRef(active)

  // The kept tab's route renders nothing, so Next has no new element to scroll to: start each tab
  // at the top unless the URL names a place on the page (#concept-split).
  useEffect(() => {
    if (previous.current !== active && !window.location.hash) window.scrollTo({ top: 0, behavior: 'instant' })
    previous.current = active
  }, [active])

  // A plain <a href="#concept-split"> adds a history entry without the router's state, and Next
  // ignores Back to such an entry (the URL changes, the page does not). Copy the router's state onto
  // it. The jump itself stays native, so :target styles still apply.
  const routerState = useRef(null)
  useEffect(() => {
    if (window.history.state?.__NA) routerState.current = window.history.state
  })
  useEffect(() => {
    function onHashChange() {
      if (window.history.state?.__NA) routerState.current = window.history.state
      else if (routerState.current) window.history.replaceState(routerState.current, '', window.location.href)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return (
    <>
      {kept && <div className="system-panel" hidden={active !== keepId}>{kept}</div>}
      {children}
    </>
  )
}
