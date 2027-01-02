'use client'

// "Open simulator" on a concept links to the simulator with ?try=<concept id>. SetupFromUrl hands
// that id to the simulator, which loads the concept's setup, and TryBanner says what to do next.

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef } from 'react'
import { Rich, useCx } from './bits'

/** Calls onSetup with the concept id in the URL. Reading the URL makes this part render in the browser only, so it sits in its own Suspense. */
export function SetupFromUrl({ onSetup }) {
  return <Suspense fallback={null}><ReadUrl onSetup={onSetup} /></Suspense>
}

/**
 * Removes the parameter once it is handled, so Back, Forward or a reload does not replace the
 * simulator's state again. `handled` stops a second load of the same request (React runs effects
 * twice in development).
 */
function ReadUrl({ onSetup }) {
  const id = useSearchParams().get('try')
  const handled = useRef(null)
  useEffect(() => {
    if (!id) {
      handled.current = null
      return
    }
    if (handled.current === id) return
    handled.current = id
    onSetup(id)
    const url = new URL(window.location.href)
    url.searchParams.delete('try')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [id, onSetup])
  return null
}

/** trying: { id, term, next } of the concept being tried, or null. */
export function TryBanner({ meta, trying, onDismiss }) {
  const cx = useCx()
  if (!trying) return null
  return (
    <section className={cx('try-banner')} aria-label="What to try">
      <div className={cx('try-text')}>
        <p className={cx('try-title')}><span className={cx('kind', 'kind-setup')}>TRY IT</span> {trying.term}</p>
        <p><Rich text={trying.next} /></p>
      </div>
      <div className={cx('try-actions')}>
        <Link className={cx('btn', 'small')} href={`/systems/${meta.slug}/concepts/#concept-${trying.id}`}>Back to the concept</Link>
        <button type="button" className={cx('btn', 'small')} onClick={onDismiss}>Dismiss</button>
      </div>
    </section>
  )
}
