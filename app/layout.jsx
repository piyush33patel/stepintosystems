import './globals.css'

export const metadata = {
  title: { default: 'StepIntoSystems', template: '%s | StepIntoSystems' },
  description: 'Open up real systems, change something, and see why it behaves that way.',
}

// Runs while the HTML is parsed, before first paint, so a saved dark theme never flashes light.
// The page defaults to light; only a choice made with the toggle changes it.
const applySavedTheme = `try{var t=localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}`

// Each page renders components/SiteHeader.jsx itself, because a system page puts its tabs in it.
export default function RootLayout({ children }) {
  return (
    // The script above may change data-theme before React hydrates; that difference is expected.
    <html lang="en" data-theme="light" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: applySavedTheme }} />
      </head>
      <body>{children}</body>
    </html>
  )
}
