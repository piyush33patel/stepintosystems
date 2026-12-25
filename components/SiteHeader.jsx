import Link from 'next/link'
import ThemeToggle from './ThemeToggle'

// The thin bar fixed to the top of every page: site name, then whatever the page adds (a system
// page adds its title and tabs), then the theme toggle. Pages render it themselves so each can fill it.
export default function SiteHeader({ children }) {
  return (
    <header className="site-header">
      <Link href="/" className="site-name">StepIntoSystems</Link>
      {children}
      <ThemeToggle />
    </header>
  )
}
