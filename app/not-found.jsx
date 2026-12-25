import Link from 'next/link'

export const metadata = { title: 'Page not found' }

export default function NotFound() {
  return (
    <>
      <h1>Page not found</h1>
      <p className="lead">There is no system at this address.</p>
      <Link href="/">See all systems</Link>
    </>
  )
}
