# Architecture

A static Next.js site. There is no server, database or account system.

```
app/
  layout.jsx            the html frame and the script that applies a saved theme
  page.jsx              list of systems
  globals.css           shared colours (light and dark) and basic elements
  systems/
    cosmos-db/          one folder per system
      meta.js           title, area, summary, status, and the tabs
      sources.js        official documentation, by id
      layout.jsx        the frame shared by every tab; renders the simulator
      page.jsx          /systems/cosmos-db/, which redirects to the first tab
      simulator/        /systems/cosmos-db/simulator/ (its page is empty; see below)
      concepts/         /systems/cosmos-db/concepts/
      accuracy/         /systems/cosmos-db/accuracy/
      sources/          /systems/cosmos-db/sources/
components/             UI used by every system page
lib/
  systems.js            the list of systems
  statuses.js           allowed status values
docs/
```

Next.js only turns `page.jsx` (and `layout.jsx`) into routes, so a system's other files can sit beside them safely.

## A system page

Every page starts with `components/SiteHeader.jsx`: one thin bar, fixed to the top, with the site name on the left and the theme toggle on the right. Pages render it themselves rather than the root layout, so a system page can put its own things in it. Its height is `--header-h` in `globals.css`; anything sticky (the simulator's side panels, anchor targets) sits below it.

Each tab of a system is its own route: `/systems/cosmos-db/simulator/`, `/concepts/`, `/accuracy/`, `/sources/`. The tabs are listed in the system's `meta.js` (`{ id, label }`), and each id has a folder of the same name with a `page.jsx`; `npm test` checks this. The system's bare address redirects to the first tab.

The system's `layout.jsx` renders `components/SystemLayout.jsx`, which puts the system's title and the tab links in the header bar (`StepIntoSystems / Azure Cosmos DB  Simulator Concepts …`). The route's page fills the space below. The area, status badge and summary appear only on the home page. On narrow screens the tabs move to a second row of the same bar.

The simulator is the one tab that is not rendered by its route. `SystemLayout` takes it as `keep` and renders it itself, and `simulator/page.jsx` returns nothing. Next.js keeps a layout mounted while you move between its child routes, so the simulator stays mounted, only hidden on other tabs, and keeps its state while you read a concept and come back. A full page load still starts it fresh.

`components/SystemTabs.jsx` has the two client parts: `TabNav` (the links, the active one marked `aria-current="page"`) and `TabPanels` (shows or hides the kept tab). Both read the active tab with `useSelectedLayoutSegment`, so they share no state. `TabPanels` also scrolls to the top when the tab changes, and fixes one Next.js gap: a plain `#concept-split` link adds a history entry the router would ignore on Back, so it copies the router's state onto that entry.

Links within a page, like the concepts list, scroll smoothly (`scroll-behavior: smooth` in `app/globals.css`, off for people who ask for reduced motion). The `data-scroll-behavior="smooth"` attribute on `<html>` tells Next to turn this off during route changes, so switching tabs still jumps straight to the top.

Reading tabs (Concepts, Accuracy, Sources) are built from `components/DocParts.jsx`: `DocHead` (count line, title, intro), `Text` (backticks become code), `DocLink`, `SourceChips`, and `SourcesDoc` (the whole Sources tab). Their styles are the `.doc` rules in `globals.css`, so a new system's reading tabs look the same without new CSS. Links to official docs open in a new tab, so the simulator keeps its state.

## Light and dark

The site is light unless the toggle in the header (`components/ThemeToggle.jsx`) picks dark. The choice is stored in `localStorage` under `theme` and applied as `<html data-theme>`, which sets `color-scheme`. Every colour is written as `light-dark(light, dark)`, so it follows `color-scheme` with no per-theme rules. A system's CSS module should use the same pattern and build on the site tokens in `app/globals.css` (`--bg`, `--surface`, `--text`, `--muted`, `--border`, `--accent`) so it matches the reading tabs: green accent, thin-bordered 12px cards. Partition colours and status colours (written, read, throttled) stay their own. Colours it keeps fixed on purpose (dark code panels, for example) stay the same in both themes.

A small inline script in `layout.jsx` applies the saved choice while the HTML is still being parsed, so a dark choice does not flash light on load. The operating system's setting is ignored.

## Inside a system

A system with a simulator has two more parts. Cosmos DB is the working example:

```
app/systems/cosmos-db/
  concepts.js           the ideas behind the simulator, each with sources and a "Try it" step
  rules.js              what the docs support, with source ids, and where it simplifies
  engine/               the rules of the system: plain JavaScript, no React
    index.js            re-exports everything the UI needs
    hash.js             hashing and hash-range helpers
    collection.js       partitions, inserts, indexes, scaling and splits
    planner.js          read routing and a small query planner
    throttle.js         the 429 (rate limit) estimate
    generator.js        seeded test data
    explain.js          turns results into steps, notes and tables for the UI
    engine.test.js      tests, run by npm test
  ui/                   React components and one CSS module
    Simulator.jsx       state and actions; the only component the page imports
```

The tab pages stay server components. `layout.jsx` hands `ui/Simulator.jsx` (a client component) to `SystemLayout`; `concepts/page.jsx` reads `concepts.js`, `accuracy/page.jsx` reads `rules.js`, and both link to `sources.js`.

### How the Cosmos DB engine works

Engine functions take the collection, change it in place, and return a result describing what happened:

```js
const result = insert(coll, doc)          // coll now holds the document
const view = explainInsert(coll, doc, result)
```

The UI keeps the collection in React state and adds a log entry (kind, result, explanation) after each operation, which re-renders the page from the collection as it is now. The engine never imports React, and the UI never changes the collection itself: even a cost change goes through `setCost` in the engine.

The log can replay an explanation, but not an earlier state of the collection. See decision 8.

### Sources and simplifications

Each documented rule in `rules.js` names the `sources.js` entries behind it. Everything else the simulator does is listed there as a simplification, and the Accuracy tab shows both lists.

Each concept in `concepts.js` also names its sources. A statement the checked docs do not cover goes in the concept's `assumed` field and is shown as "Not checked".

## The first design, kept for reference

The plan before any engine existed was `const { state: next, events } = step(state, action)`: immutable, with a source on every event. The Cosmos DB engine does not follow it (decision 8). It is still a reasonable shape for a new system written from scratch.
