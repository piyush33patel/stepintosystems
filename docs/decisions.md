# Decisions

Add new decisions at the end. If one is replaced, say so here instead of deleting it.

## 1. Build it for personal use (2026-12-26)

The first purpose is for the author to understand systems deeply. Audience, advertising and earning questions are set aside.

Consequence: the author is often learning the topic, so personal review alone cannot catch every mistake. See decision 5.

## 2. Next.js, React and JavaScript (2026-12-26)

Next.js gives each system its own route and separately loaded code without extra setup, which matters if this grows to hundreds of systems. React with Vite was considered: it is simpler, but routing and code loading need setting up by hand.

The project uses JavaScript, not TypeScript. Tests on the simulator logic cover part of what type checking would have caught.

## 3. Static site, no backend (2026-12-26)

Simulators run entirely in the browser. `next build` writes plain files to `out/`.

## 4. One self-contained folder per system (2026-12-26)

A system keeps its logic, UI, explanations and sources together. Code moves to a shared folder only when a second system needs it, so the first system does not turn into a framework.

## 5. Simulator logic is separate from the UI, sourced and tested (2026-12-26)

The rules are plain JavaScript with no React. They can be tested against official documentation and the screen can be redesigned without touching them.

## 6. Cosmos DB first (2026-12-26)

Version one covers partition keys, data spread, a skewed workload, and scaling RUs up and down. Step-by-step insertion follows, then Kafka.

## 7. Node's built-in test runner (2026-12-26)

The simulator logic is plain JavaScript, so `node --test` is enough and adds no dependency.

## 8. Cosmos DB simulator ported from an existing single-file version (2026-12-26)

The author had already built a working Cosmos DB partition simulator as one HTML file. Its logic was moved into `engine/` almost unchanged and its UI was rewritten as React components, instead of starting again from the `step(state, action)` design in the architecture document.

That engine changes the collection in place and returns a result for each operation. Rewriting it to be immutable was put off: it works, it now has tests, and copying thousands of documents on every operation would cost effort with nothing visible to show for it yet.

Consequences: the log replays explanations, not earlier states, so there is no stepping backwards yet. Sources are attached to rules in `rules.js`, not to each event.

Wording that the docs contradicted was fixed during the port: scaling down does not merge partitions on its own, but a manual merge feature exists (in preview), so "partitions never merge" was wrong.

## 9. Light by default, with a toggle (2026-12-26)

The site used to follow the operating system's colour setting, which made it dark on the author's machine. It now starts light and the header has a toggle; the choice is remembered in the browser.

Colours stay as `light-dark()` pairs driven by `color-scheme`, so adding the toggle changed no system's CSS. Because the site is static, the saved choice is applied by an inline script before first paint, not read from a cookie on a server.

## 10. System pages are split into tabs (2026-12-26)

The hash part of this decision is replaced by decision 13: tabs are now routes.

A system page had the simulator, the rules and the sources one after another on a long page. It now has tabs: the simulator first, then concepts, accuracy (documented and simplified) and sources. Each tab is reachable by a URL hash.

Tabs are client-side panels on one route, not separate routes, so the simulator keeps its state when you read a concept and come back. The cost is that every tab's content loads with the page, which is small text next to the simulator.

## 11. One thin fixed header holds the system's title and tabs (2026-12-26)

The heading of a system page (area, status, title, summary) and the tab row took up about half the screen above the simulator. They are now one fixed bar: site name, system title, tabs, theme toggle. The summary and status stay on the home page only.

The header moved out of the root layout into a `SiteHeader` component each page renders, because the layout cannot receive a page's tabs. The tab bar and the panels are separate components linked by the URL hash, so no shared state crosses from the header into the page.

## 12. The Cosmos DB example is course enrollments (2026-12-26)

The first version used a document shape from a work project, with that project's names, ids, class name and internal references. It is now a generic example with the same shape: one document per student in a course.

```
{ _id: "20410877_Data Structures", studentId: "20410877", courseName: "Data Structures", status: "ENROLLED" }
```

The shape is what the lessons need. `studentId` is a string of eight digits with many values (hundreds of thousands in a real school). `courseName` is a real course name from a fixed list of 100, so it has few values. Sharding on `courseName` makes a popular course a hot partition, sharding on `studentId` spreads writes but sends reads by course to every partition, and `status` has only three values. Because the list holds 100 names, the bulk actions accept at most 100 unique courses. One example was chosen over a picker of several; a picker can come later if it earns its place.

## 13. Each tab is a route, not a hash (2026-12-26)

Tabs used to be hashes on one page (`/systems/cosmos-db/#concepts`). They are now routes (`/systems/cosmos-db/concepts/`), which read better and give each tab its own browser title.

Decision 10 used hashes so the simulator would keep its state across tabs. Routes keep that: the simulator is rendered by the system's layout, which Next.js keeps mounted while you move between its child routes, and is only hidden on other tabs. The simulator route's own page is empty.

Costs: each system needs one small folder per tab, and the bare system address redirects to the first tab. In the static build that redirect runs in the browser, so it needs JavaScript. Old hash links such as `#concepts` now just open the Simulator.

