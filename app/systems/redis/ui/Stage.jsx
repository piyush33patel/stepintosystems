'use client'

// The overview card (stats and the slot bar) and the stage, which has a tab each for nodes and
// keys. Every item is a thin row that opens on click. The latest operation highlights the rows it
// touched.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge, DataTable, FoldCard, Section, colorClass } from '@/components/simulator/bits'
import StageTabs from '@/components/simulator/StageTabs'
import { fmtDuration, fmtInt } from '@/lib/format'
import * as R from '../engine/index.js'
import { RoleBadge } from './Controls.jsx'
import { cx } from './cx.js'

const KEYS_SHOWN = 50
const ELEMENTS_SHOWN = 20
const TEXT_SHOWN = 200
const MAX_MARKERS = 3
const MIN_LABEL_PX = 34 // narrower segments keep only the hover title
const plural = (n, word) => `${fmtInt(n)} ${word}${n === 1 ? '' : 's'}`
const shardColor = (id) => colorClass(id - 1)
const clock = (ms) => fmtDuration(ms / 1000)

// ---------------------------------------------------------------------------
// Overview: stats + slot bar
// ---------------------------------------------------------------------------

export function Overview({ redis, current, children }) {
  const totals = redis && R.totals(redis)
  const { hits, misses, evicted, expired } = redis?.stats ?? {}
  const stat = (label, value) => <div><dt>{label}</dt><dd>{redis ? value : '-'}</dd></div>
  return (
    <section className={cx('overview')} aria-label="Redis">
      <div className={cx('overview-top')}>
        <p className={cx('coll-name')}><span>{redis?.mode === 'single' ? 'Server' : 'Cluster'}</span> <code>redis</code></p>
        {children}
      </div>
      <div className={cx('overview-body')}>
        <dl className={cx('stat-chips')}>
          {stat('Nodes running', redis && `${totals.running} / ${redis.nodes.length}`)}
          {stat('Keys', redis && fmtInt(totals.keys))}
          {stat('Memory', redis && R.fmtBytes(totals.used))}
          {stat('Hit ratio', hits + misses ? `${Math.round((100 * hits) / (hits + misses))}%` : '-')}
          {stat('Expired', redis && fmtInt(expired))}
          {stat('Evicted', redis && fmtInt(evicted))}
          {stat('Clock', redis && clock(redis.clock))}
        </dl>
        {redis?.mode === 'cluster' && (
          <div className={cx('hash')}>
            <div className={cx('hash-head')}><h2>Hash slots</h2></div>
            <div className={cx('hash-track')}>
              <SlotBar redis={redis} current={current} />
              <div className={cx('hash-scale')} aria-hidden="true"><span>0</span><span>{R.SLOTS / 2}</span><span>{R.SLOTS - 1}</span></div>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

/** The keys of the latest command, one marker per slot. */
function slotMarkers(current) {
  const r = current?.kind === 'command' ? current.result : null
  const keys = r?.slots ?? (r?.keyslot ? [r.keyslot] : [])
  const bySlot = new Map()
  for (const k of keys) bySlot.set(k.slot, [...(bySlot.get(k.slot) ?? []), k.key])
  return [...bySlot].slice(0, MAX_MARKERS).map(([slot, names]) => ({ slot, label: `${names.length > 1 ? `${names.length} keys` : names[0].slice(0, 24)} · ${slot}` }))
}

function SlotBar({ redis, current }) {
  const ref = useRef(null)
  const [barPx, setBarPx] = useState(700)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBarPx(entry.contentRect.width))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} className={cx('hash-bar')} role="img" aria-label={`Hash slots: ${redis.shards.map((s) => `shard ${s.id} owns ${fmtInt(R.slotCount(redis, s.id))}`).join(', ')}`}>
      <div className={cx('hash-segs')}>
        {R.slotRanges(redis.slots).map(({ shard, from, to }) => {
          const share = (to - from + 1) / R.SLOTS
          const up = R.masterOf(redis, shard).up
          return (
            <div key={from} className={cx('hash-seg', shardColor(shard), !up && 'unserved')} style={{ width: `${share * 100}%` }}
              title={`Shard ${shard}: slots ${from}-${to}${up ? '' : ' (master down)'}`}>
              {share * barPx >= MIN_LABEL_PX ? shard : ''}
            </div>
          )
        })}
      </div>
      {slotMarkers(current).map((m) => {
        const left = (100 * m.slot) / R.SLOTS
        // Near an end, the label hangs on the inner side, so it stays inside the card.
        const shift = left < 12 ? '-10%' : left > 88 ? '-90%' : undefined
        return (
          <div key={`${current.id}-${m.slot}`} className={cx('hash-marker')} style={{ left: `${left}%` }}>
            <span style={shift && { transform: `translateX(${shift})` }}>{m.label}</span>
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------

/** Card states for the nodes and keys the latest operation touched. */
function highlights(current) {
  const nodes = {}
  const keys = {}
  const r = current?.result
  if (!r) return { nodes, keys }
  const { kind } = current
  if (kind === 'command') {
    for (const hop of r.hops) nodes[hop.node] = hop.kind === 'moved' ? 'state-scan' : 'state-rejected'
    const failed = r.reply.t === 'error' || r.reply.t === 'down'
    if (r.node) nodes[r.node] = failed ? 'state-rejected' : r.changedKeys.length ? 'state-written' : 'state-asked'
    if (!failed) for (const key of r.keys) keys[key] = r.changedKeys.includes(key) ? 'state-written' : 'state-asked'
  }
  if (kind === 'fill') for (const s of r.state.shards) if (r.shards[s.id].written) nodes[s.master] = r.shards[s.id].refused ? 'state-rejected' : 'state-written'
  if (kind === 'run') for (const e of r.events) if (e.kind === 'failover') nodes[e.to] = 'state-new'
  if (kind === 'save') for (const n of r.nodes) nodes[n.id] = 'state-asked'
  if (kind === 'link') nodes[r.node] = r.linked ? 'state-new' : 'state-scan'
  if (kind === 'crash') nodes[r.node] = 'state-rejected'
  if (kind === 'restart') for (const id of [r.node, ...r.syncs.map((s) => s.node)]) nodes[id] = 'state-new'
  if (kind === 'promote') nodes[r.failover.to] = 'state-new'
  if (kind === 'grow') for (const id of r.nodes) nodes[id] = 'state-new'
  if (kind === 'reshard') for (const m of r.moves) nodes[R.masterOf(r.state, m.to).id] = 'state-new'
  return { nodes, keys }
}

/** The tabs each kind of operation changes, the main one first. Other kinds change none. */
const CHANGES = {
  start: ['nodes'], command: ['keys', 'nodes'], fill: ['nodes', 'keys'], run: ['nodes', 'keys'], save: ['nodes'], link: ['nodes'],
  crash: ['nodes', 'keys'], restart: ['nodes', 'keys'], promote: ['nodes', 'keys'], grow: ['nodes'], reshard: ['nodes', 'keys'],
}

export function Stage({ redis, current, initialTab = 'nodes' }) {
  if (!redis) {
    return (
      <section className={cx('stage')} aria-label="Redis">
        <div className={cx('welcome')}>
          <h3>How to use this</h3>
          <ol className={cx('welcome-steps')}>
            <li><strong>Start Redis.</strong> Pick one server, or a cluster with replicas, at the top.</li>
            <li><strong>Run commands.</strong> Type them as in redis-cli, or start from an example, and see which node answers.</li>
            <li><strong>Put it under load.</strong> Write thousands of keys, limit the memory, and use Redis as a cache for a while.</li>
            <li><strong>Break things.</strong> Crash a master or cut off a replica, and see what is lost and who takes over.</li>
          </ol>
        </div>
      </section>
    )
  }
  const marks = highlights(current)
  const tabs = [
    { id: 'nodes', name: 'Nodes', count: redis.nodes.length, content: <Nodes redis={redis} marks={marks.nodes} /> },
    { id: 'keys', name: 'Keys', count: fmtInt(R.totals(redis).keys), content: <Keys redis={redis} marks={marks.keys} /> },
  ]
  return <StageTabs label="Redis" tabs={tabs} current={current} changes={CHANGES} initialTab={initialTab} />
}

function Nodes({ redis, marks }) {
  const nodes = redis.shards.flatMap((s) => R.nodesOf(redis, s.id))
  const cluster = redis.mode === 'cluster'
  return (
    <Section
      hint={cluster ? 'One colour per shard. Open a node to see its replication and its disk.' : 'Open a node to see its replication and its disk.'}
      cards={nodes.map((n) => R.nodeName(n.id))}
    >
      {nodes.map((node) => {
        const master = R.isMaster(redis, node)
        const lag = master ? null : R.replicaLag(redis, node)
        return (
          <FoldCard
            key={node.id}
            name={R.nodeName(node.id)}
            badge={<RoleBadge redis={redis} node={node} />}
            facts={[
              cluster && (master ? plural(R.slotCount(redis, node.shard), 'slot') : `shard ${node.shard}`),
              node.up && lag > 0 && `${R.fmtBytes(lag)} behind`,
              node.up ? plural(node.data.size, 'key') : 'memory lost',
              node.up && `${R.fmtBytes(node.used)}${redis.config.maxmemory ? ` of ${R.fmtBytes(redis.config.maxmemory)}` : ''}`,
            ]}
            states={[cluster && shardColor(node.shard), marks[node.id], !node.up && 'state-idle', !node.up && 'card-down']}
          >
            <NodeDetails redis={redis} node={node} master={master} lag={lag} />
          </FoldCard>
        )
      })}
    </Section>
  )
}

function NodeDetails({ redis, node, master, lag }) {
  const { maxmemory, aof, save } = redis.config
  const share = maxmemory ? Math.min(100, (100 * node.used) / maxmemory) : 0
  const file = (f) => `${clock(f.at)}, ${plural(f.data.size, 'key')}`
  const rows = [
    ['Address', R.address(redis, node.id)],
    redis.mode === 'cluster' && ['Slots', master ? R.rangesText(redis, node.shard, 6) : `same as ${R.nodeName(R.masterOf(redis, node.shard).id)}`],
    !master && ['Copies', `${R.nodeName(R.masterOf(redis, node.shard).id)}${node.up && !node.linked ? ' (cut off)' : ''}`],
    node.up && ['Replication offset', `${fmtInt(node.offset)}${lag > 0 ? `, ${fmtInt(lag)} behind` : ''}`],
    ['RDB snapshot', node.rdb ? `saved at ${file(node.rdb)}` : save ? 'none yet' : 'none, turned off'],
    node.up && !aof && ['Changes since the snapshot', fmtInt(node.dirty)],
    ['AOF', !aof ? 'turned off' : node.aof ? `synced at ${file(node.aof)}` : 'empty'],
    aof && node.up && ['Changes not synced', fmtInt(node.unsynced)],
  ].filter(Boolean)
  return (
    <>
      {maxmemory > 0 && node.up && (
        <div className={cx('memory')}>
          <div className={cx('load-track', share > 95 && 'hot')}><span style={{ width: `${share}%` }} /></div>
          <div className={cx('load-label')}><span>Memory {R.fmtBytes(node.used)}</span><span>maxmemory {R.fmtBytes(maxmemory)}</span></div>
        </div>
      )}
      <dl className={cx('details')}>
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </>
  )
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

const TYPE_TONE = { string: 'b-idle', hash: 'b-asked', list: 'b-written', set: 'b-scan', zset: 'b-new' }

/** Every key on the masters, most recently used first. */
function allKeys(redis) {
  const out = []
  for (const s of redis.shards) for (const [key, entry] of R.masterOf(redis, s.id).data) out.push({ key, entry, shard: s.id })
  return out.sort((a, b) => b.entry.seq - a.entry.seq)
}

function Keys({ redis, marks }) {
  const [filter, setFilter] = useState('')
  const keys = useMemo(() => allKeys(redis), [redis])
  if (!keys.length) return <p className={cx('list-empty')}>No keys{redis.nodes.some((n) => n.up) ? ' yet. Run a command on the left' : ': no node is running'}.</p>
  const text = filter.trim()
  const found = text ? keys.filter((k) => k.key.includes(text)) : keys
  const shown = found.slice(0, KEYS_SHOWN)
  return (
    <div className={cx('keys')}>
      <Section
        lead={<input className={cx('key-filter')} type="search" aria-label="Filter keys" placeholder="Filter keys" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        hint={found.length > shown.length ? `The ${KEYS_SHOWN} most recently used of ${fmtInt(found.length)}` : found.length ? 'Most recently used first' : 'No key contains this text.'}
        cards={shown.map((k) => k.key)}
      >
        {shown.map(({ key, entry, shard }) => {
          const expired = R.isExpired(entry, redis.clock)
          return (
            <FoldCard
              key={key}
              name={key}
              badge={<Badge tone={expired ? 'b-rejected' : TYPE_TONE[entry.type]}>{expired ? 'expired' : entry.type}</Badge>}
              facts={[
                redis.mode === 'cluster' && `slot ${R.keySlot(key)}`,
                expired ? 'still in memory' : entry.expireAt !== null && `TTL ${clock(entry.expireAt - redis.clock)}`,
                R.fmtBytes(entry.size),
              ]}
              states={[redis.mode === 'cluster' && shardColor(shard), marks[key], expired && 'state-idle']}
            >
              <KeyDetails redis={redis} entry={entry} shard={shard} />
            </FoldCard>
          )
        })}
      </Section>
    </div>
  )
}

const clip = (value) => { const text = String(value); return text.length > TEXT_SHOWN ? `${text.slice(0, TEXT_SHOWN)}…` : text }

/** An entry's value as a table. */
function valueTable({ type, value }) {
  if (type === 'string') return { columns: ['Value'], rows: [[clip(value)]], total: 1 }
  const items = [...value]
  if (type === 'zset') items.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))
  const columns = { hash: ['Field', 'Value'], list: ['Index', 'Element'], set: ['Member'], zset: ['Member', 'Score'] }[type]
  const row = { hash: (x) => x.map(clip), list: (x, i) => [i, clip(x)], set: (x) => [clip(x)], zset: ([m, s]) => [clip(m), String(s)] }[type]
  return { columns, rows: items.slice(0, ELEMENTS_SHOWN).map(row), total: items.length }
}

function KeyDetails({ redis, entry, shard }) {
  const { columns, rows, total } = valueTable(entry)
  return (
    <>
      <DataTable table={{ caption: total > rows.length ? `First ${ELEMENTS_SHOWN} of ${fmtInt(total)}` : 'Content', columns, rows }} />
      <p className={cx('more')}>
        On {R.nodeName(R.masterOf(redis, shard).id)} · last used at {clock(entry.at)} · LFU counter {R.decayedFreq(entry, redis.clock)}
      </p>
    </>
  )
}
