'use client'

// A short form in a dialog, for adding one thing. It looks like ConfirmDialog.jsx and is built the
// same way: a native <dialog> opened with showModal(), so the page behind it is inert, focus stays
// inside and Escape closes it.
//
//   {adding && (
//     <FormDialog title="Add a producer" submitLabel="Add producer" onSubmit={…} onClose={() => setAdding(false)}>
//       …fields…
//     </FormDialog>
//   )}
//
// onSubmit returns an error message to show in the dialog, which then stays open, or nothing when
// it worked. Render it only while it is open, so every opening starts with fresh fields.

import { useEffect, useId, useRef, useState } from 'react'

export default function FormDialog({ title, description, submitLabel, onSubmit, onClose, children }) {
  const ref = useRef(null)
  const titleId = useId()
  const descriptionId = useId()
  const [error, setError] = useState(null)

  // No cleanup, and open only once: see ConfirmDialog.jsx.
  useEffect(() => {
    if (!ref.current.open) ref.current.showModal()
  }, [])

  function submit(event) {
    event.preventDefault()
    const message = onSubmit()
    if (message) setError(message)
    else ref.current.close()
  }

  return (
    <dialog
      ref={ref}
      className="confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={onClose}
      // Mouse down, not click: selecting text and letting go outside the dialog must not close it.
      onMouseDown={(event) => {
        if (event.target !== ref.current) return
        event.preventDefault() // or the press takes the focus the closing dialog gives back
        ref.current.close()
      }}
    >
      <form className="confirm-body" onSubmit={submit}>
        <h2 id={titleId}>{title}</h2>
        {description && <p id={descriptionId}>{description}</p>}
        <div className="dialog-fields">{children}</div>
        <p className="dialog-error" role="alert">{error}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-btn" onClick={() => ref.current.close()}>Cancel</button>
          <button type="submit" className="confirm-btn primary">{submitLabel}</button>
        </div>
      </form>
    </dialog>
  )
}
