import StatusBadge from './StatusBadge'

// The frame around every system: heading at the top, sources at the bottom.
// Everything in between belongs to the system itself.
export default function SystemPage({ meta, sources, children }) {
  return (
    <article>
      <header className="system-header">
        <span className="system-card-top">
          <span className="system-area">{meta.area}</span>
          <StatusBadge status={meta.status} />
        </span>
        <h1>{meta.title}</h1>
        <p className="lead">{meta.summary}</p>
      </header>

      {children}

      <section className="sources">
        <h2>Sources</h2>
        <ul>
          {Object.entries(sources).map(([id, source]) => (
            <li key={id} id={`source-${id}`}>
              <a href={source.url}>{source.title}</a>
            </li>
          ))}
        </ul>
      </section>
    </article>
  )
}
