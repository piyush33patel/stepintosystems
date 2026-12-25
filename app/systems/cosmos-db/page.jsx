import { redirect } from 'next/navigation'
import meta from './meta.js'

// /systems/cosmos-db/ has no content of its own: it opens the first tab.
export default function CosmosDbPage() {
  redirect(`/systems/${meta.slug}/${meta.tabs[0].id}/`)
}
