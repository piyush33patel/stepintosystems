// Building blocks for a system's reading tabs (Concepts, Accuracy, Sources). Styles: .doc in globals.css.
// Every system renders its reading tabs with ConceptsDoc, AccuracyDoc and SourcesDoc, so they look and
// behave the same everywhere.

import Link from 'next/link'
import ConceptToc from './ConceptToc'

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

const pad = (n) => String(n).padStart(2, '0')

/**
 * The whole Concepts tab. Each concept: { id, term, body: [text], note?, assumed?, tryIt, sources: [id] }.
 * `setups` lists the concept ids the simulator can set up: their link adds ?try=<id>, and the
 * simulator loads that concept's setup.
 */
export function ConceptsDoc({ meta, concepts, sources, setups = [] }) {
  return (
    <div className="doc">
      <DocHead eyebrow={`${concepts.length} concepts`} title="Concepts">
        The ideas the simulator is built on, in the order you meet them. Each one says where to see it.
      </DocHead>
      <div className="concepts-layout">
        <ConceptToc items={concepts.map((c, i) => ({ id: c.id, term: c.term, num: pad(i + 1) }))} />
        <div className="concept-list">
          {concepts.map((c, i) => (
            <section key={c.id} id={`concept-${c.id}`} className="doc-card concept" aria-labelledby={`concept-${c.id}-title`}>
              <header className="concept-head">
                <span className="concept-num" aria-hidden="true">{pad(i + 1)}</span>
                <h3 id={`concept-${c.id}-title`}>{c.term}</h3>
              </header>
              <div className="concept-body">
                {c.body.map((text) => <p key={text}><Text>{text}</Text></p>)}
                {c.note && <p className="concept-note"><Text>{c.note}</Text></p>}
              </div>
              {c.assumed && (
                <p className="callout warn"><span className="callout-label">Not checked</span><Text>{c.assumed}</Text></p>
              )}
              <div className="concept-try">
                <p><span className="callout-label">Try it</span><Text>{c.tryIt}</Text></p>
                <Link href={`/systems/${meta.slug}/simulator/${setups.includes(c.id) ? `?try=${c.id}` : ''}`} className="try-link">Open simulator &rarr;</Link>
              </div>
              <div className="concept-sources">
                <span>Sources</span>
                <SourceChips sources={sources} ids={c.sources} />
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The whole Accuracy tab: documented rules ({ text, sources: [id] }) beside the simplifications (text). */
export function AccuracyDoc({ documented, simplified, sources }) {
  return (
    <div className="doc">
      <DocHead eyebrow={`${documented.length} documented · ${simplified.length} simplified`} title="Accuracy">
        What the simulator takes from the official documentation, and where it knowingly simplifies.
      </DocHead>
      <div className="accuracy-grid">
        <section className="doc-card rule-card documented" aria-labelledby="rules-documented">
          <header className="rule-card-head">
            <span className="rule-icon" aria-hidden="true">&#10003;</span>
            <div>
              <h3 id="rules-documented">What the documentation supports</h3>
              <p>Each rule links to the page that states it.</p>
            </div>
          </header>
          <ul className="rule-list">
            {documented.map((rule) => (
              <li key={rule.text}>
                <div className="rule-text">
                  <p><Text>{rule.text}</Text></p>
                  <SourceChips sources={sources} ids={rule.sources} />
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="doc-card rule-card simplified" aria-labelledby="rules-simplified">
          <header className="rule-card-head">
            <span className="rule-icon" aria-hidden="true">&#8776;</span>
            <div>
              <h3 id="rules-simplified">Where the simulator simplifies</h3>
              <p>Known differences from a real account. Keep them in mind when reading the numbers.</p>
            </div>
          </header>
          <ul className="rule-list">
            {simplified.map((text) => <li key={text}><div className="rule-text"><p><Text>{text}</Text></p></div></li>)}
          </ul>
        </section>
      </div>
    </div>
  )
}
