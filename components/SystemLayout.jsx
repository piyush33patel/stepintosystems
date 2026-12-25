import SiteHeader from './SiteHeader'
import { TabNav, TabPanels } from './SystemTabs'

// The frame around every system, used by its layout.jsx. The system's title and tab links go in the
// fixed site header; each tab is a route (/systems/<slug>/<tab>/) whose page fills the space below.
// `keep` is one tab rendered here instead of by its route ({ id, content }), so it stays mounted
// and keeps its state across tabs: the simulator. The status badge and summary are home-page only.
export default function SystemLayout({ meta, keep, children }) {
  return (
    <>
      <SiteHeader>
        <span className="header-system">
          <span className="header-sep" aria-hidden="true">/</span>
          <h1 className="header-title">{meta.title}</h1>
        </span>
        <TabNav base={`/systems/${meta.slug}`} tabs={meta.tabs} label={`${meta.title} sections`} />
      </SiteHeader>
      <main className="site-main system-main">
        <TabPanels keepId={keep?.id} kept={keep?.content}>{children}</TabPanels>
      </main>
    </>
  )
}

/** Browser title for one tab: "Concepts · Azure Cosmos DB" (the root layout adds the site name). */
export function tabTitle(meta, id) {
  const tab = meta.tabs.find((t) => t.id === id)
  return `${tab.label} · ${meta.title}`
}
