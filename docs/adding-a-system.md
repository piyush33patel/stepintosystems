# Adding a system

1. Create `app/systems/<slug>/`. The folder name becomes the address.
2. Add `meta.js` with `slug`, `title`, `area`, `summary`, `status` and `tabs`. The slug must match the folder name. Status is `planned`, `building` or `ready`. `tabs` lists `{ id, label }`; the first is the default.
3. Add `sources.js` with links to official documentation.
4. Add the routes:
   - `layout.jsx` renders `SystemLayout` with the meta, plus `keep={{ id: 'simulator', content: <Simulator /> }}` if the system has a simulator.
   - `page.jsx` redirects to the first tab.
   - One folder per tab with a `page.jsx`. The simulator's page returns nothing, because the layout renders it. `concepts/page.jsx` renders `ConceptsDoc`, `accuracy/page.jsx` renders `AccuracyDoc` and `sources/page.jsx` renders `SourcesDoc`, all from `components/DocParts.jsx`, so every system's reading tabs are the same. Give each page a title with `tabTitle(meta, id)`.
5. Import the meta file in `lib/systems.js` and add it to the list.
6. Run `npm test`. It fails if a folder is not listed, a tab has no folder, or something else is missing.

Use `app/systems/cosmos-db/` as the example.

## Building the simulator

1. Write down the rules you want to show, each with its source. Mark the rest as assumptions.
2. Build `engine/` and test each rule.
3. Build `ui/` on top of it, with the same layout as the other simulators: a setup card with stats on top, then a workspace of operations (tabs) | stage | "What just happened" and "Log" tabs. Build it from the parts in `components/simulator/`, put only what is new in the system's own CSS module, and give explanations the same shape: `{ title, steps, notes, tables }`. Redis is the example that uses all the shared parts.
4. Write `concepts.js`: the ideas the simulator shows, each with sources and where to try it. Optionally add `setups.js`, so "Open simulator" sets up each concept (see Kafka, Redis and docs/architecture.md).
5. List what the docs support and where the simulator simplifies in `rules.js`, then set the status to `ready`.
6. Update the roadmap, and the decisions if you made any.
