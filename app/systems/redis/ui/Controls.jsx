'use client'

// The operations panel, laid out like the other simulators': tabs, then one card per thing you can
// do. Commands is a redis-cli line with examples, Load writes many keys and lets time pass, Nodes
// breaks and grows the servers, and Settings is CONFIG SET.

import { useRef, useState } from 'react'
import FormDialog from '@/components/FormDialog'
import { Badge, SettingsButton, Tabs, Tip, useFields } from '@/components/simulator/bits'
import { fmtDuration, fmtInt } from '@/lib/format'
import * as R from '../engine/index.js'
import { cx } from './cx.js'

/** An empty field gives NaN, which the engine refuses with the allowed range. */
const toInt = (value) => (/^\s*-?\d+\s*$/.test(value) ? Number(value) : NaN)

/** actions: see Simulator.jsx. form: what a concept's setup fills in, { command } or { fill }. */
export default function Controls({ redis, actions, initialTab = 'commands', form }) {
  const [tab, setTab] = useState(initialTab)
  const shared = { redis, actions }
  const tabs = [
    { id: 'commands', label: 'Commands', content: <CommandsTab {...shared} initial={form?.command} /> },
    { id: 'load', label: 'Load', content: <LoadTab {...shared} initial={form?.fill} /> },
    { id: 'nodes', label: 'Nodes', content: <NodesTab {...shared} /> },
    { id: 'settings', label: 'Settings', content: <SettingsTab {...shared} /> },
  ]
  return (
    <aside className={cx('panel', 'controls')} aria-label="Operations">
      <Tabs label="Operation type" tabs={tabs} selected={tab} onSelect={setTab} />
    </aside>
  )
}

/** Everything in a tab is disabled until Redis runs. */
function Panel({ redis, legend, children }) {
  return (
    <>
      {!redis && <p className={cx('needs-collection-msg')}>Start Redis first.</p>}
      <fieldset disabled={!redis}>
        <legend className={cx('sr-only')}>{legend}</legend>
        {children}
      </fieldset>
    </>
  )
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const EXAMPLES = {
  Strings: ['SET user:1 Ada', 'GET user:1', 'INCR visits', 'INCRBY visits 10', 'SET lock:1 me NX EX 30', 'APPEND user:1 " L."'],
  Hashes: ['HSET user:2 name Bob city Rome', 'HGET user:2 city', 'HGETALL user:2', 'HINCRBY user:2 logins 1', 'HDEL user:2 city'],
  Lists: ['RPUSH jobs a b c', 'LPOP jobs', 'LRANGE jobs 0 -1', 'LLEN jobs'],
  Sets: ['SADD tags:1 red blue', 'SISMEMBER tags:1 red', 'SMEMBERS tags:1', 'SREM tags:1 red'],
  'Sorted sets': ['ZADD scores 120 ada 95 bob', 'ZINCRBY scores 40 bob', 'ZRANGE scores 0 2 REV WITHSCORES', 'ZREVRANK scores ada'],
  Expiry: ['SET code:1 1234 EX 10', 'TTL code:1', 'EXPIRE user:1 60', 'PERSIST user:1'],
  Keys: ['EXISTS user:1', 'TYPE user:1', 'MEMORY USAGE user:1', 'OBJECT IDLETIME user:1', 'DEL user:1'],
  Cluster: ['CLUSTER KEYSLOT user:1', 'MGET user:1 user:2', 'MSET {cart}:a 1 {cart}:b 2', 'MGET {cart}:a {cart}:b', 'WAIT 1 100'],
}
const KNOWN = [...Object.keys(R.COMMANDS), 'WAIT', 'CLUSTER KEYSLOT'].join(', ')

function CommandsTab({ redis, actions, initial = '' }) {
  const [line, setLine] = useState(initial)
  const [group, setGroup] = useState('Strings')
  const input = useRef(null)
  // Lines sent before, and which one the arrow keys have reached. history.length means a new line.
  const [history, setHistory] = useState([])
  const [at, setAt] = useState(0)

  function onSubmit(event) {
    event.preventDefault()
    actions.command(line)
    if (line.trim()) {
      const next = history.at(-1) === line ? history : [...history, line].slice(-50)
      setHistory(next)
      setAt(next.length)
    }
    // Selected, so Enter sends it again and typing replaces it.
    input.current.select()
  }

  function onKeyDown(event) {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (!step || history.length === 0) return
    event.preventDefault()
    // Right after sending, the field still shows the last line, so the first arrow up goes past it.
    const from = at === history.length && line === history.at(-1) ? at - 1 : at
    const to = Math.max(0, Math.min(history.length, from + step))
    setAt(to)
    setLine(history[to] ?? '')
  }

  function onPick(example) {
    setLine(example)
    setAt(history.length)
    input.current.focus()
  }

  return (
    <Panel redis={redis} legend="Commands">
      <form className={cx('preset-card')} aria-label="Run a command" onSubmit={onSubmit}>
        <div className={cx('label-row')}>
          <h3>redis-cli</h3>
          <Tip about="commands" text={`Type a command and press Enter. Arrow up brings back earlier ones. Known commands: ${KNOWN}.`} />
        </div>
        <span className={cx('cli-field')}>
          <input ref={input} type="text" aria-label="Command" placeholder="SET user:1 Ada" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            value={line} onChange={(e) => setLine(e.target.value)} onKeyDown={onKeyDown} />
        </span>
        <button type="submit" className={cx('btn', 'small', 'primary')}>Run command</button>
      </form>
      <div className={cx('preset-card')}>
        <h3>Examples</h3>
        <div className={cx('example-types')} role="group" aria-label="Kind of example">
          {Object.keys(EXAMPLES).map((name) => (
            <button key={name} type="button" className={cx('toggle', name === group && 'toggle-on')} aria-pressed={name === group} onClick={() => setGroup(name)}>{name}</button>
          ))}
        </div>
        <div className={cx('examples')}>
          {EXAMPLES[group].map((example) => (
            <button key={example} type="button" className={cx('example')} title="Put this in the command line" onClick={() => onPick(example)}>{example}</button>
          ))}
        </div>
      </div>
    </Panel>
  )
}

// ---------------------------------------------------------------------------
// Load: many keys, traffic, and letting time pass
// ---------------------------------------------------------------------------

const DEFAULT_FILL = { prefix: 'item:', count: 500, valueSize: 1024, ttl: 0 }
const asText = (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]))

function LoadTab({ redis, actions, initial = DEFAULT_FILL }) {
  const [form, field] = useFields(asText(initial))
  const [editing, setEditing] = useState(false)
  const traffic = { ...R.DEFAULT_TRAFFIC, ...redis?.traffic }

  function onFill(event) {
    event.preventDefault()
    actions.fill({ prefix: form.prefix.trim(), count: toInt(form.count), valueSize: toInt(form.valueSize), ttl: toInt(form.ttl) })
  }

  return (
    <Panel redis={redis} legend="Load">
      <form className={cx('preset-card')} aria-label="Write many keys" onSubmit={onFill}>
        <div className={cx('label-row')}>
          <h3>Write many keys</h3>
          <Tip about="writing many keys" text="Sends one SET for each key: prefix1, prefix2 and so on. Writing again with the same prefix carries on counting." />
        </div>
        <div className={cx('fields')}>
          <label>Key prefix <input type="text" autoComplete="off" required {...field('prefix')} /></label>
          <label>Keys <input type="number" min={1} max={R.MAX_FILL} required {...field('count')} /></label>
          <label>Value size (bytes) <input type="number" min={1} max={R.MAX_VALUE_BYTES} required {...field('valueSize')} /></label>
          <label>TTL (s, 0 = none) <input type="number" min={0} max={R.MAX_TTL_SECONDS} required {...field('ttl')} /></label>
        </div>
        <button type="submit" className={cx('btn', 'small', 'primary')}>Write keys</button>
      </form>

      <div className={cx('preset-card')}>
        <div className={cx('client-head')}>
          <span className={cx('client-title')}>
            <h3>Traffic in runs</h3>
            <Tip about="traffic" text="An application that uses Redis as a cache. It asks for a page with GET. On a miss it reads its database and stores the page with SET." />
          </span>
          <SettingsButton about="the traffic" summary="Change the traffic" disabled={!redis} onClick={() => setEditing(true)} />
        </div>
        {traffic.rate === 0 ? (
          <>
            <p className={cx('traffic-note')}>No requests yet, so a run only lets time pass.</p>
            <button type="button" className={cx('btn', 'small')} aria-haspopup="dialog" onClick={() => setEditing(true)}>Set traffic</button>
          </>
        ) : (
          <>
            <div className={cx('figure-pair')}>
              <div className={cx('figure')}><span>Requests</span><b>{traffic.rate}/s</b></div>
              <div className={cx('figure')}><span>Different pages</span><b>{fmtInt(traffic.items)}</b></div>
            </div>
            <p className={cx('traffic-note')}>
              {R.fmtBytes(traffic.valueSize)} each · {traffic.ttl ? `cached for ${fmtDuration(traffic.ttl)}` : 'no TTL'} · {traffic.popularity === 'skewed' ? 'some far more popular' : 'equally popular'}
            </p>
          </>
        )}
      </div>

      <div className={cx('preset-card')}>
        <h3>Let time pass</h3>
        <div className={cx('figure')}><span>Clock</span><b>{redis ? fmtDuration(redis.clock / 1000) : '-'}</b></div>
        <div className={cx('run-buttons')}>
          {R.RUN_DURATIONS.map((s) => (
            <button key={s} type="button" className={cx('btn', 'small', 'primary')} onClick={() => actions.run(s)}>Run {fmtDuration(s)}</button>
          ))}
        </div>
      </div>
      {editing && <TrafficDialog traffic={traffic} actions={actions} onClose={() => setEditing(false)} />}
    </Panel>
  )
}

function TrafficDialog({ traffic, actions, onClose }) {
  const [form, field] = useFields(asText({ ...traffic, rate: traffic.rate || 100 }))
  const onSubmit = () => actions.setTraffic({
    rate: toInt(form.rate), items: toInt(form.items), popularity: form.popularity, valueSize: toInt(form.valueSize), ttl: toInt(form.ttl),
  })
  return (
    <FormDialog title="Traffic in runs" description="An application asks for pages and keeps them in Redis as a cache." submitLabel="Save" onSubmit={onSubmit} onClose={onClose}>
      <label>Requests per second <input type="number" min={0} max={R.MAX_RATE} required {...field('rate')} /></label>
      <label>Different pages <input type="number" min={1} max={R.MAX_ITEMS} required {...field('items')} /></label>
      <label>Popularity
        <select {...field('popularity')}>
          {Object.entries(R.POPULARITY).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
      <label>Page size (bytes) <input type="number" min={1} max={R.MAX_VALUE_BYTES} required {...field('valueSize')} /></label>
      <label>Time to live in the cache (seconds)
        <input type="number" min={0} max={R.MAX_TTL_SECONDS} required {...field('ttl')} />
        <small>0 means no expiry. A change applies to pages stored from now on.</small>
      </label>
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Nodes: crashes, links, snapshots, growing
// ---------------------------------------------------------------------------

function NodesTab({ redis, actions }) {
  const cluster = redis?.mode === 'cluster'
  return (
    <Panel redis={redis} legend="Nodes">
      <div className={cx('preset-card')}>
        <div>
          <div className={cx('label-row')}>
            <h3>Break and repair</h3>
            <Tip about="breaking nodes" text="Crash stops a node at once, and its memory is lost. Cut off breaks the link between a replica and its master, so the replica falls behind." />
          </div>
          {redis?.shards.map((shard) => (
            <div key={shard.id}>
              {cluster && <h4 className={cx('shard-name')}>Shard {shard.id}</h4>}
              <ul className={cx('client-list')}>
                {R.nodesOf(redis, shard.id).map((node) => <NodeRow key={node.id} redis={redis} node={node} actions={actions} />)}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {cluster && (
        <div className={cx('preset-card')}>
          <div className={cx('label-row')}>
            <h3>Failover</h3>
            <Tip about="the node timeout" text="A cluster replaces a master once it has been unreachable for cluster-node-timeout. This lets that much time pass, without traffic." />
          </div>
          <button type="button" className={cx('btn', 'small')} onClick={actions.nodeTimeout}>Node timeout ({R.NODE_TIMEOUT_MS / 1000} s)</button>
        </div>
      )}
      <div className={cx('preset-card')}>
        <div className={cx('label-row')}>
          <h3>RDB snapshot</h3>
          <Tip about="snapshots" text="Runs BGSAVE on every running node. Redis also does this by itself at its save points, as time passes in runs." />
        </div>
        <button type="button" className={cx('btn', 'small')} onClick={actions.save}>Save snapshot</button>
      </div>
      {cluster && (
        <div className={cx('preset-card')}>
          <div className={cx('label-row')}>
            <h3>Grow the cluster</h3>
            <Tip about="growing the cluster" text="A new master owns no slots until you rebalance them." />
          </div>
          <div className={cx('row')}>
            <button type="button" className={cx('btn', 'small')} disabled={redis.shards.length >= R.MAX_MASTERS} onClick={actions.addShard}>Add master</button>
            <button type="button" className={cx('btn', 'small')} onClick={actions.reshard}>Rebalance slots</button>
          </div>
        </div>
      )}
    </Panel>
  )
}

function NodeRow({ redis, node, actions }) {
  const name = R.nodeName(node.id)
  const master = R.isMaster(redis, node)
  const canPromote = redis.mode === 'single' && !master && node.up && !R.masterOf(redis, node.shard).up
  return (
    <li className={cx(!node.up && 'card-down')}>
      <span className={cx('client-title')}>
        <span className={cx('client-name')}>{name}</span>
        <RoleBadge redis={redis} node={node} />
      </span>
      <span className={cx('client-actions')}>
        {canPromote && <button type="button" className={cx('btn', 'mini')} aria-label={`Promote ${name}`} onClick={() => actions.promote(node.id)}>Promote</button>}
        {!master && node.up && (
          <button type="button" className={cx('btn', 'mini')} aria-label={`${node.linked ? 'Cut off' : 'Connect'} ${name}`} onClick={() => actions.setLink(node.id, !node.linked)}>
            {node.linked ? 'Cut off' : 'Connect'}
          </button>
        )}
        <button type="button" className={cx('btn', 'mini', node.up && 'danger')} aria-label={`${node.up ? 'Crash' : 'Restart'} ${name}`}
          onClick={() => (node.up ? actions.crash(node.id) : actions.restart(node.id))}>
          {node.up ? 'Crash' : 'Restart'}
        </button>
      </span>
    </li>
  )
}

export function RoleBadge({ redis, node }) {
  const role = R.isMaster(redis, node) ? 'master' : 'replica'
  if (!node.up) return <Badge tone="b-rejected">{role}, down</Badge>
  if (role === 'replica' && !node.linked) return <Badge tone="b-scan">replica, cut off</Badge>
  return <Badge tone={role === 'master' ? 'b-written' : 'b-asked'}>{role}</Badge>
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const POLICY_HELP = {
  noeviction: 'Never evicts. Writes fail when memory is full.',
  lru: 'Evicts the key unused for longest.',
  lfu: 'Evicts the key used least often.',
  lrm: 'Evicts the key written longest ago (Redis 8.6).',
  random: 'Evicts any key.',
  ttl: 'Evicts the key that expires soonest.',
}
const policyHelp = (policy) => {
  const [keys, how] = policy.split('-')
  return POLICY_HELP[how ?? keys] + (keys === 'volatile' ? ' Only keys with a TTL.' : '')
}
const FSYNC_HELP = {
  always: 'Before every reply. Safest and slowest.',
  everysec: 'Once a second. A crash can lose about a second.',
  no: 'When the operating system wants to.',
}

function SettingsTab({ redis, actions }) {
  const config = redis?.config ?? R.DEFAULT_CONFIG
  const [memory, memoryField] = useFields({ maxmemory: String(config.maxmemory / 1024), policy: config.policy, samples: String(config.samples) })
  const [disk, diskField] = useFields({ save: config.save ? 'on' : 'off', aof: config.aof ? 'yes' : 'no', appendfsync: config.appendfsync })
  const memoryChange = { maxmemory: toInt(memory.maxmemory) * 1024, policy: memory.policy, samples: toInt(memory.samples) }
  const diskChange = { save: disk.save === 'on', aof: disk.aof === 'yes', appendfsync: disk.appendfsync }
  const differs = (change) => Object.keys(change).some((k) => change[k] !== config[k])
  const apply = (change) => (event) => {
    event.preventDefault()
    actions.configure(change)
  }
  return (
    <Panel redis={redis} legend="Settings">
      <form className={cx('preset-card')} aria-label="Memory settings" onSubmit={apply(memoryChange)}>
        <div className={cx('label-row')}>
          <h3>Memory</h3>
          <Tip about="memory settings" text="These apply to each node. Memory counts the keys and values, with about 50 bytes on top for each key." />
        </div>
        <label>maxmemory (KB per node, 0 = no limit)
          <input type="number" min={0} max={R.MAX_MEMORY_KB} required {...memoryField('maxmemory')} />
        </label>
        <label>maxmemory-policy
          <select {...memoryField('policy')}>
            {R.EVICTION_POLICIES.map((p) => <option key={p} value={p}>{p}{p === R.DEFAULT_CONFIG.policy ? ' (default)' : ''}</option>)}
          </select>
          <span className={cx('hint')}>{policyHelp(memory.policy)}</span>
        </label>
        <label>maxmemory-samples
          <input type="number" min={1} max={R.MAX_SAMPLES} required {...memoryField('samples')} />
        </label>
        <button type="submit" className={cx('btn', 'small', 'primary')} disabled={!redis || !differs(memoryChange)}>Apply</button>
      </form>
      <form className={cx('preset-card')} aria-label="Persistence settings" onSubmit={apply(diskChange)}>
        <div className={cx('label-row')}>
          <h3>Persistence</h3>
          <Tip about="persistence" text={`Snapshots are saved after ${R.SAVE_POINTS.map(([s, n]) => `${fmtDuration(s)} with ${fmtInt(n)} change${n === 1 ? '' : 's'}`).join(', or ')}. With the AOF on, a restart loads the AOF instead.`} />
        </div>
        <label>RDB snapshots (save)
          <select {...diskField('save')}>
            <option value="on">on, default save points</option>
            <option value="off">off</option>
          </select>
        </label>
        <label>Append-only file (appendonly)
          <select {...diskField('aof')}>
            <option value="no">no (default)</option>
            <option value="yes">yes</option>
          </select>
        </label>
        <label>appendfsync
          <select {...diskField('appendfsync')}>
            {R.FSYNC_MODES.map((m) => <option key={m} value={m}>{m}{m === R.DEFAULT_CONFIG.appendfsync ? ' (default)' : ''}</option>)}
          </select>
          <span className={cx('hint')}>{disk.aof === 'yes' ? FSYNC_HELP[disk.appendfsync] : 'Only matters when the AOF is on.'}</span>
        </label>
        <button type="submit" className={cx('btn', 'small', 'primary')} disabled={!redis || !differs(diskChange)}>Apply</button>
      </form>
    </Panel>
  )
}
