import SystemPage from '@/components/SystemPage'
import meta from './meta.js'
import { sources } from './sources.js'

export const metadata = { title: meta.title, description: meta.summary }

const experiments = [
  'Choose a partition key and see how items spread across logical and physical partitions.',
  'Skew the workload towards one key and look for a hot partition.',
  'Scale the RUs up, then back down, and compare what each partition gets.',
  'Insert one item and follow it step by step.',
]

export default function CosmosDbPage() {
  return (
    <SystemPage meta={meta} sources={sources}>
      <section>
        <h2>Planned experiments</h2>
        <ol>
          {experiments.map((experiment) => <li key={experiment}>{experiment}</li>)}
        </ol>
      </section>
    </SystemPage>
  )
}
