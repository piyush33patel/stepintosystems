# Architecture

A static Next.js site. There is no server, database or account system.

```
app/
  layout.jsx            site header and page frame
  page.jsx              list of systems
  globals.css           shared colours and basic elements
  systems/
    cosmos-db/          one folder per system, and its route
      meta.js           title, area, summary, status
      sources.js        official documentation, by id
      page.jsx          the route: /systems/cosmos-db/
components/             UI used by every system page
lib/
  systems.js            the list of systems
  statuses.js           allowed status values
docs/
```

Next.js only turns `page.jsx` into a route, so a system's other files can sit beside it safely.

## Inside a system

When a simulator is built, its folder gains two more parts:

- `engine/`: the rules of the system, in plain JavaScript, with tests beside them.
- `ui/`: React components and CSS modules. Interactive ones start with `'use client'`.

The engine never imports React or anything from `ui/`. It takes the current state and an action, and returns the new state plus a list of events:

```js
const { state: next, events } = step(state, action)
```

It does not change the state it was given, and the same input always gives the same output. That makes it testable and lets the UI step backwards and forwards.

Each event says what happened, why, and which entry in `sources.js` supports it. An event with no source is marked as an assumption, and the UI shows that.

No engine exists yet, so treat this as the starting design and correct it when the Cosmos DB engine is built.
