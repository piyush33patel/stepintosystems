import Link from 'next/link'
import './globals.css'

export const metadata = {
  title: { default: 'StepIntoSystems', template: '%s | StepIntoSystems' },
  description: 'Open up real systems, change something, and see why it behaves that way.',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="site-name">StepIntoSystems</Link>
        </header>
        <main className="site-main">{children}</main>
      </body>
    </html>
  )
}
