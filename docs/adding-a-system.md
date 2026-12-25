# Adding a system

1. Create `app/systems/<slug>/`. The folder name becomes the address.
2. Add `meta.js` with `slug`, `title`, `area`, `summary` and `status`. The slug must match the folder name. Status is `planned`, `building` or `ready`.
3. Add `sources.js` with links to official documentation.
4. Add `page.jsx` and wrap its content in `SystemPage`.
5. Import the meta file in `lib/systems.js` and add it to the list.
6. Run `npm test`. It fails if a folder is not listed or something is missing.

Use `app/systems/cosmos-db/` as the example.

## Building the simulator

1. Write down the rules you want to show, each with its source. Mark the rest as assumptions.
2. Build `engine/` and test each rule.
3. Build `ui/` on top of it.
4. Label simplifications on screen, then set the status to `ready`.
5. Update the roadmap, and the decisions if you made any.
