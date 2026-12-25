import Link from 'next/link'
import { DocHead, SourceChips, Text } from '@/components/DocParts'
import { tabTitle } from '@/components/SystemLayout'
import { concepts } from '../concepts.js'
import meta from '../meta.js'
import { sources } from '../sources.js'

export const metadata = { title: tabTitle(meta, 'concepts') }

const pad = (n) => String(n).padStart(2, '0')

export default function ConceptsPage() {
  return (
    <div className="doc">
      <DocHead eyebrow={`${concepts.length} concepts`} title="Concepts">
        The ideas the simulator is built on, in the order you meet them. Each one says where to see it.
      </DocHead>
      <div className="concepts-layout">
        <nav className="concept-toc" aria-label="Concepts on this tab">
          <p className="toc-title">On this tab</p>
          <ol>
            {concepts.map((c, i) => (
              <li key={c.id}><a href={`#concept-${c.id}`}><span className="toc-num">{pad(i + 1)}</span>{c.term}</a></li>
            ))}
          </ol>
        </nav>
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
                <Link href={`/systems/${meta.slug}/simulator/`} className="try-link">Open simulator &rarr;</Link>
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
