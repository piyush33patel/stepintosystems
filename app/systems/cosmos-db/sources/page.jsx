import { SourcesDoc } from '@/components/DocParts'
import { tabTitle } from '@/components/SystemLayout'
import meta from '../meta.js'
import { sources } from '../sources.js'

export const metadata = { title: tabTitle(meta, 'sources') }

export default function SourcesPage() {
  return <SourcesDoc sources={sources} />
}
