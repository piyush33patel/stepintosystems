// Building blocks for a system's reading tabs (Concepts, Accuracy, Sources). Styles: .doc in globals.css.

/** Heading for a reading tab: a short count line, the title and one intro sentence. */
export function DocHead({ eyebrow, title, children }) {
  return (
    <header className="doc-head">
      {eyebrow && <p className="doc-eyebrow">{eyebrow}</p>}
      <h2>{title}</h2>
      {children && <p className="doc-intro">{children}</p>}
    </header>
  )
}

/** Text that marks code with backticks: `like this`. */
export function Text({ children }) {
  return children.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
}

const EXTERNAL = (
  <svg className="external-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
    <path d="M6 3h7v7M13 3 5.5 10.5M11 9.5V13H3V5h3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

/** Links to official docs open in a new tab, so the simulator keeps its state. */
export function DocLink({ href, className, children }) {
  return (
    <a href={href} className={className} target="_blank" rel="noreferrer">
      {children}
      {EXTERNAL}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

/** The sources behind one concept or rule, as small chips. `sources` maps id -> { title, url }. */
export function SourceChips({ sources, ids }) {
  return (
    <ul className="source-chips" aria-label="Sources">
      {ids.map((id) => (
        <li key={id}><DocLink href={sources[id].url} className="source-chip">{sources[id].title}</DocLink></li>
      ))}
    </ul>
  )
}

const DOC_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" focusable="false">
    <path d="M4 1.75h5.5L12.5 4.75v9.5h-8.5zM9.25 1.75v3.25h3.25M6.25 8h4M6.25 10.75h4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
)

/** The site a source lives on, such as "learn.microsoft.com". The card title names the page. */
const siteOf = (url) => new URL(url).hostname

/** The whole Sources tab: one card per page in a system's sources.js. */
export function SourcesDoc({ sources }) {
  return (
    <div className="doc">
      <DocHead eyebrow={`${Object.keys(sources).length} pages`} title="Sources">
        The official documentation this system was checked against. Links open in a new tab.
      </DocHead>
      <ul className="source-grid">
        {Object.entries(sources).map(([id, source]) => (
          <li key={id} id={`source-${id}`}>
            <DocLink href={source.url} className="doc-card source-card">
              <span className="source-doc-icon" aria-hidden="true">{DOC_ICON}</span>
              <span className="source-body">
                <span className="source-title">{source.title}</span>
                <span className="source-url" title={source.url}>{siteOf(source.url)}</span>
              </span>
            </DocLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
