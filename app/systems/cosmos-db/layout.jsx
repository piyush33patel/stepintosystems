import SystemLayout from '@/components/SystemLayout'
import meta from './meta.js'
import Simulator from './ui/Simulator.jsx'

export const metadata = { description: meta.summary }

export default function CosmosDbLayout({ children }) {
  return (
    <SystemLayout meta={meta} keep={{ id: 'simulator', content: <Simulator /> }}>
      {children}
    </SystemLayout>
  )
}
