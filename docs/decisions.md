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
