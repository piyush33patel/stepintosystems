'use client'

// The site's own confirm dialog, in place of window.confirm, so it matches the site in both themes.
//
//   const [confirm, confirmDialog] = useConfirm()
//   if (!(await confirm({ title: 'Start over?', message: '…', confirmLabel: 'Start over', danger: true }))) return
//   … and render {confirmDialog} somewhere in the component.
//
// It is a native <dialog> opened with showModal(): it sits in the browser's top layer (nothing can
// paint over it), makes the rest of the page inert, traps focus and closes on Escape. Focus starts
// on Cancel, the safe choice, and returns to where it was when the dialog closes. Styles:
// .confirm-dialog in app/globals.css.

import { useCallback, useEffect, useId, useRef, useState } from 'react'

/** Returns [confirm, dialog]: confirm(options) resolves true (confirmed) or false (cancelled). */
export function useConfirm() {
  const [request, setRequest] = useState(null)
  const confirm = useCallback((options) => new Promise((resolve) => setRequest({ ...options, resolve })), [])
  const dialog = request && (
    <ConfirmDialog
      {...request}
      onClose={(confirmed) => {
        request.resolve(confirmed)
        setRequest(null)
      }}
    />
  )
  return [confirm, dialog]
}

function ConfirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false, onClose }) {
  const ref = useRef(null)
  const titleId = useId()
  const messageId = useId()

  // No cleanup: unmounting removes the element, and with it the modal. (React runs effects twice in
  // development, so open only once.)
  useEffect(() => {
    if (!ref.current.open) ref.current.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onClose={() => onClose(ref.current.returnValue === 'confirm')}
      // The dialog has no padding of its own, so a click on the dialog itself is on the backdrop.
      onClick={(event) => { if (event.target === ref.current) ref.current.close('cancel') }}
    >
      <form method="dialog" className="confirm-body">
        <h2 id={titleId}>{title}</h2>
        {message && <p id={messageId}>{message}</p>}
        <div className="confirm-actions">
          <button type="submit" value="cancel" className="confirm-btn">{cancelLabel}</button>
          <button type="submit" value="confirm" className={`confirm-btn ${danger ? 'danger' : 'primary'}`}>{confirmLabel}</button>
        </div>
      </form>
    </dialog>
  )
}
