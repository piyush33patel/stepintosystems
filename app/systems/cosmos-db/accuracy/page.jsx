import { DocHead, SourceChips, Text } from '@/components/DocParts'
import { tabTitle } from '@/components/SystemLayout'
import meta from '../meta.js'
import { documented, simplified } from '../rules.js'
import { sources } from '../sources.js'

export const metadata = { title: tabTitle(meta, 'accuracy') }

export default function AccuracyPage() {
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
