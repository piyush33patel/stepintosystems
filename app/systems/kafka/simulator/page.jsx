import { tabTitle } from '@/components/SystemLayout'
import meta from '../meta.js'

export const metadata = { title: tabTitle(meta, 'simulator') }

// The simulator itself is rendered by ../layout.jsx, so it stays mounted while you visit other tabs.
export default function SimulatorPage() {
  return null
}
