import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { STATUSES } from './statuses.js'
import { systems } from './systems.js'

const systemsDir = new URL('../app/systems/', import.meta.url)

test('every system folder is listed exactly once, under its own slug', () => {
  const folders = readdirSync(systemsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  assert.deepEqual(systems.map((system) => system.slug).sort(), folders.sort())
})

for (const system of systems) {
  test(`${system.slug} has a page, complete meta and valid sources`, async () => {
    assert.ok(existsSync(new URL(`${system.slug}/page.jsx`, systemsDir)), 'page.jsx is missing')
    assert.ok(existsSync(new URL(`${system.slug}/layout.jsx`, systemsDir)), 'layout.jsx is missing')
    assert.ok(system.tabs?.length > 0, 'meta.tabs is empty')
    for (const tab of system.tabs) {
      assert.ok(tab.id && tab.label, 'every tab needs an id and a label')
      assert.ok(existsSync(new URL(`${system.slug}/${tab.id}/page.jsx`, systemsDir)), `tab ${tab.id} has no ${tab.id}/page.jsx`)
    }
    for (const field of ['title', 'area', 'summary']) {
      assert.ok(system[field], `meta.${field} is missing`)
    }
    assert.ok(Object.hasOwn(STATUSES, system.status), `unknown status: ${system.status}`)

    const { sources } = await import(new URL(`${system.slug}/sources.js`, systemsDir))
    assert.ok(Object.keys(sources).length > 0, 'no sources listed')
    for (const [id, source] of Object.entries(sources)) {
      assert.ok(source.title, `source ${id} has no title`)
      assert.equal(new URL(source.url).protocol, 'https:', `source ${id} needs an https URL`)
    }
  })
}
