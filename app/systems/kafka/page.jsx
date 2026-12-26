import { redirect } from 'next/navigation'
import meta from './meta.js'

// /systems/kafka/ has no content of its own: it opens the first tab.
export default function KafkaPage() {
  redirect(`/systems/${meta.slug}/${meta.tabs[0].id}/`)
}
