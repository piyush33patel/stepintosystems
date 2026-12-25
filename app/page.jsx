import Link from 'next/link'
import StatusBadge from '@/components/StatusBadge'
import { systems } from '@/lib/systems'

export default function HomePage() {
  return (
    <>
      <h1>Step into a system</h1>
      <p className="lead">Change something, watch what happens, and find out why.</p>
      <ul className="system-list">
        {systems.map((system) => (
          <li key={system.slug}>
            <Link href={`/systems/${system.slug}`} className="system-card">
              <span className="system-card-top">
                <span className="system-area">{system.area}</span>
                <StatusBadge status={system.status} />
              </span>
              <span className="system-title">{system.title}</span>
              <span className="system-summary">{system.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
