import { ConceptsDoc } from '@/components/DocParts'
import { tabTitle } from '@/components/SystemLayout'
import { concepts } from '../concepts.js'
import meta from '../meta.js'
import { sources } from '../sources.js'

export const metadata = { title: tabTitle(meta, 'concepts') }

export default function ConceptsPage() {
  return <ConceptsDoc meta={meta} concepts={concepts} sources={sources} />
}
