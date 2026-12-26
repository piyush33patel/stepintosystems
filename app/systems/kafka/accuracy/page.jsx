import { AccuracyDoc } from '@/components/DocParts'
import { tabTitle } from '@/components/SystemLayout'
import meta from '../meta.js'
import { documented, simplified } from '../rules.js'
import { sources } from '../sources.js'

export const metadata = { title: tabTitle(meta, 'accuracy') }

export default function AccuracyPage() {
  return <AccuracyDoc documented={documented} simplified={simplified} sources={sources} />
}
