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

Reading tabs (Concepts, Accuracy, Sources) are whole components in `components/DocParts.jsx`: `ConceptsDoc`, `AccuracyDoc` and `SourcesDoc`. Each system's tab page only passes in its own `concepts.js`, `rules.js` and `sources.js`, so the tabs cannot drift apart between systems. The file also has the smaller parts they are made of: `DocHead` (count line, title, intro), `Text` (backticks become code), `DocLink` and `SourceChips`. Their styles are the `.doc` rules in `globals.css`, so a new system's reading tabs look the same without new CSS. Links to official docs open in a new tab, so the simulator keeps its state.

The Concepts tab's "On this tab" list is the one client part, `components/ConceptToc.jsx`. It marks the concept being read with `aria-current`. A click on an entry or a card selects that concept and keeps it selected, even near the bottom of the page where the card cannot scroll to the top. Scrolling with the wheel, touch, keys or the scrollbar then hands the selection back to the scroll position.

A system can set up its simulator for each concept. Kafka does: `setups.js` lists, per concept id, the engine steps that build what the concept's "Try it" needs, what to pre-fill and what to do next. `ConceptsDoc` takes the ids as `setups` and adds `?try=<id>` to those concepts' "Open simulator" links. The simulator reads the parameter in a small component inside its own `Suspense` (so the rest still prerenders), confirms before replacing a cluster that has topics, runs the steps through `engine/setup.js` (the same engine calls and explanations as the buttons, each one logged), shows a banner with the next step, and removes the parameter with `history.replaceState` so Back or a reload does not run it again. `engine.test.js` runs every setup and checks the outcome each next step promises. Systems that pass no `setups` (Cosmos DB) keep plain links.

Confirmations use `components/ConfirmDialog.jsx`, never `window.confirm`: `const [confirm, confirmDialog] = useConfirm()`, then `if (!(await confirm({ title, message, confirmLabel, danger })))`. It is a native `<dialog>` opened with `showModal()`, so it sits above everything, makes the page behind it inert, closes on Escape or a backdrop click, and starts on Cancel. Styles are `.confirm-dialog` in `globals.css`, so both simulators share it.

Adding something with a few settings uses `components/FormDialog.jsx`, a form in the same kind of dialog. `onSubmit` returns an error message, which the dialog shows while staying open, or nothing. In Kafka the Produce and Consume tabs only list what is set up; producers, groups and consumers are added and edited this way, so each one takes a few short lines, with a gear next to its name for the settings. In Cosmos DB indexes are added this way, and a gear sets the course or student a bulk scenario writes to. Do not use a `Tip` inside a dialog: its bubble is rendered into `document.body`, under the dialog. Use a `<small>` line instead.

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

## Simulators share one layout

Every simulator has the same frame: a setup card with stats on top, then a workspace of three columns: operations in tabs, the stage, and the "What just happened" and "Log" tabs. Explanations have the same shape everywhere (`{ title, steps, notes, tables }`, shown under a kind label), and the log replays them, newest first. Each system keeps its own copy of `ui/bits.jsx` and of the shared sections of its CSS module; the Kafka module says which rules are shared. See decision 15.

On the stage, every broker, partition and consumer group in Kafka and every physical partition in Cosmos DB is a thin row (`FoldCard` in `ui/bits.jsx`, a native `<details>`) that shows its key facts and opens for the rest, which is rendered only while open. All rows start closed, a section's title folds the whole section, and its "Expand all" button opens or closes every row in it. Text that tells the reader to look inside a row should say to open it first.

Kafka's stage has a tab each for brokers, topics and consumer groups, so its sections have no titles. An operation keeps the open tab if it changed something there and otherwise opens the tab it did change (`CHANGES` in `ui/Stage.jsx`); other changed tabs get a dot until opened. A concept setup picks its tab with `stage`. Cosmos DB has one kind of row, so it needs no tabs.

Text sizes follow one scale in both simulators: section titles 1.05 to 1.1rem, names 0.86 to 0.9rem, numbers 0.95 to 1.15rem, labels and facts 0.7 to 0.78rem, with no all-caps labels except the operation kind ("BROKER DOWN"). Buttons come in three sizes: `.btn`, `.btn.small` in the controls panel, and `.btn.mini` for stopping or removing something.

### How the Kafka engine works

Kafka's engine never changes a cluster: each operation returns `{ ok, cluster, ... }` with a new cluster that shares unchanged parts with the old one (decision 14). `cluster.js` holds brokers, topics, replica placement, broker failure and leader election; `producers.js` and `consumers.js` hold clients, partitioning, groups, assignment strategies, rebalances and offsets; `murmur2.js` is Kafka's key hash; `traffic.js` lets simulated time pass (producers send at their rates, consumers poll and process batches at theirs, and slow batches or expired sessions trigger rebalances); `explain.js`, `explain-clients.js` and `explain-traffic.js` turn results into views. Each log entry keeps the cluster after its step.

A partition's log is `{ records, length }`. Logs only grow, so every saved state shares one records array and sees only its first `length` records; appending to the newest state pushes onto that array, and appending to an older one copies it first (decision 16). Read records with `readLog`, never `log.records` directly.

Rates and batch sizes change with `configureProducer`, `configureConsumer` and `configureGroup`. The UI applies them without a log entry, as Cosmos DB does with its cost settings.

## The first design, kept for reference

The plan before any engine existed was `const { state: next, events } = step(state, action)`: immutable, with a source on every event. The Cosmos DB engine does not follow it (decision 8). It is still a reasonable shape for a new system written from scratch.
