'use client'

import { useEffect, useRef, useState } from 'react'
import * as S from '../engine/index.js'
import { Badge, cx, Tip } from './bits.jsx'
import { cardHighlights, loadRows } from './highlights.js'

// Tailwind 700 shades: every one passes WCAG AA (>= 4.5:1) with white text.
const PALETTE = ['#1d4ed8', '#c2410c', '#15803d', '#7e22ce', '#0f766e', '#be185d',
  '#a16207', '#4338ca', '#b91c1c', '#0e7490', '#4d7c0f', '#a21caf']
export const COMPACT_AT = 17
const TOP_LOGICAL = 5
const STRIP_SEGMENTS = 12
const MAX_TICKS = 400
const MAX_DOCS_LISTED = 50
const MIN_LABEL_PX = 34 // narrower hash-bar segments keep only the hover title

const colorOf = (id) => PALETTE[id % PALETTE.length]

// ---------------------------------------------------------------------------
// Overview: stats + hash bar
// ---------------------------------------------------------------------------

// children: the setup form (create, or scale and start over), shown beside the collection name.
export function Overview({ coll, current, children }) {
  const logical = coll ? coll.partitions.reduce((sum, p) => sum + p.buckets.size, 0) : 0
  const stat = (label, value) => <div><dt>{label}</dt><dd>{coll ? value : '-'}</dd></div>
  return (
    <section className={cx('overview')} aria-label="Collection">
      <div className={cx('overview-top')}>
        <p className={cx('coll-name')}><span>Collection</span> <code>enrollments</code></p>
        {children}
      </div>
      <div className={cx('overview-body')}>
        <dl className={cx('stat-chips')}>
          {stat('Docs', coll && S.fmtInt(coll.docCount))}
          {stat('Physical partitions', coll?.partitions.length)}
          {stat('RU/s per partition', coll && S.fmtInt(S.perPartitionRu(coll)) + (S.isStarved(coll) ? ' (starved)' : ''))}
          {stat('Logical partitions', S.fmtInt(logical))}
          {stat('Total RU spent', coll && S.fmtNum(coll.totalRuSpent))}
        </dl>
        <div className={cx('hash')}>
          <div className={cx('hash-head')}>
            <h2>Hash space</h2>
            <Tip about="Hash space" text="MurmurHash3(shard key value) → 0x00000000 to 0xFFFFFFFF. Each physical partition owns one range. Ticks are logical partitions." />
          </div>
          <div className={cx('hash-track')}>
            <HashBar coll={coll} current={current} />
            <div className={cx('hash-scale')} aria-hidden="true"><span>0x00000000</span><span>0x80000000</span><span>0xFFFFFFFF</span></div>
          </div>
        </div>
      </div>
    </section>
  )
}

function useWidth(ref, fallback) {
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

function HashBar({ coll, current }) {
  const ref = useRef(null)
  const barPx = useWidth(ref, 700)

  if (!coll) return <div ref={ref} className={cx('hash-bar')} role="img" aria-label="Hash space, not created yet" />

  const askedIds = current?.kind === 'read' ? new Set(current.result.routing.partitionIds) : null
  const loads = loadRows(current)
  const ticks = []
  if (coll.shardKey) {
    outer: for (const p of coll.partitions) {
      for (const bucket of p.buckets.values()) {
        if (ticks.length >= MAX_TICKS) break outer
        ticks.push(S.hashPercent(bucket.hash))
      }
    }
  }
  return (
    <div
      ref={ref}
      className={cx('hash-bar')}
      role="img"
      aria-label={`Hash space split into ${coll.partitions.length} partition range(s)${coll.shardKey ? '' : '; unsharded, so no hashing'}`}
    >
      <div className={cx('hash-segs')}>
        {coll.partitions.map((p) => {
          const width = ((p.max - p.min) / S.HASH_SPACE) * 100
          const status = loads.get(p.id)?.status
          const hot = status === 'throttled' || status === 'near' ? status : null
          return (
            <div
              key={p.id}
              className={cx('hash-seg', askedIds && !askedIds.has(p.id) && 'dim', hot)}
              style={{ width: `${width}%`, backgroundColor: colorOf(p.id) }}
              title={`P${p.id}: ${S.rangeLabel(p)}${hot ? ` (${status})` : ''}`}
            >
              {(width / 100) * barPx >= MIN_LABEL_PX ? `P${p.id}` : ''}
            </div>
          )
        })}
        {ticks.map((left, i) => <span key={i} className={cx('hash-tick')} style={{ left: `${left}%` }} />)}
      </div>
      {(current?.view?.markers ?? []).map((m, i) => (
        <div key={`${current.id}-${i}`} className={cx('hash-marker')} style={{ left: `${S.hashPercent(m.hash)}%` }}>
          <span>{m.label}</span>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Partition cards
// ---------------------------------------------------------------------------

export function PartitionGrid({ coll, current, view, onViewChange }) {
  if (!coll) {
    return (
      <section className={cx('stage')} aria-label="Physical partitions">
        <div className={cx('partition-grid')}>
          <div className={cx('welcome')}>
            <h3>How to use this</h3>
            <ol className={cx('welcome-steps')}>
              <li><strong>Create the collection.</strong> Pick a shard key and RU/s at the top. The key is locked after that, just like in Cosmos.</li>
              <li><strong>Load data.</strong> Insert one document, or try <em>Bulk &rarr; Fill one course</em>.</li>
              <li><strong>Read it back.</strong> Use the Read presets and watch which partitions and indexes do the work.</li>
              <li><strong>Change things.</strong> Add indexes, scale the RU/s, or start over and try a different shard key.</li>
            </ol>
          </div>
        </div>
      </section>
    )
  }

  const highlights = cardHighlights(current)
  const loads = loadRows(current)
  const flash = Boolean(current && !current.replay)
  const starved = S.isStarved(coll)
  // Cards are ordered by range id; the hash bar above keeps the left-to-right hash order.
  const byId = [...coll.partitions].sort((a, b) => a.id - b.id)

  return (
    <section className={cx('stage')} aria-label="Physical partitions">
      <div className={cx('stage-head')}>
        <h2>
          Physical partitions{' '}
          <span className={cx('hint')}>{coll.partitions.length} x {S.fmtInt(S.perPartitionRu(coll))} RU/s, ordered by range id</span>
        </h2>
        <div className={cx('view-toggles')} role="group" aria-label="Show on every card">
          <label className={cx('toggle')}>
            <input type="checkbox" checked={view.logical} onChange={(e) => onViewChange({ logical: e.target.checked })} /> Logical partitions
          </label>
          <label className={cx('toggle')}>
            <input type="checkbox" checked={view.indexes} onChange={(e) => onViewChange({ indexes: e.target.checked })} /> Local indexes
          </label>
        </div>
      </div>
      <div className={cx('partition-grid', coll.partitions.length >= COMPACT_AT && 'compact')}>
        {byId.map((p) => {
          const highlight = highlights.get(p.id)
          // A new key remounts a highlighted card, which replays the "pop" animation for this operation.
          const key = highlight && flash ? `${p.id}:${current.id}` : p.id
          return (
            <Card
              key={key}
              coll={coll}
              partition={p}
              highlight={highlight}
              flash={flash}
              starved={starved}
              view={view}
              loadRow={loads.get(p.id)}
              load={current?.result?.load}
            />
          )
        })}
      </div>
    </section>
  )
}

function Card({ coll, partition, highlight, flash, starved, view, loadRow, load }) {
  const badges = [...(highlight?.badges ?? [])]
  if (starved) badges.push({ tone: 'b-starved', label: 'STARVED' })
  const share = coll.docCount ? (partition.docCount / coll.docCount) * 100 : 0
  const metric = (value, label) => <div className={cx('metric')}><b>{value}</b><span>{label}</span></div>
  return (
    <article
      className={cx('card', highlight && `state-${highlight.state}`, highlight && flash && 'flash')}
      style={{ '--seg': colorOf(partition.id) }}
      aria-label={`Partition P${partition.id}`}
    >
      <div className={cx('card-head')}>
        <span className={cx('pid')}>P{partition.id}</span>
        <span className={cx('range')}>{S.rangeLabel(partition)}</span>
      </div>
      <div className={cx('badges')}>
        {badges.map((b, i) => <Badge key={i} tone={b.tone}>{b.label}</Badge>)}
      </div>
      <div className={cx('metrics')}>
        {metric(S.fmtInt(partition.docCount), 'docs')}
        {metric(S.fmtInt(partition.buckets.size), 'logical partitions')}
        {metric(S.fmtInt(S.perPartitionRu(coll)), 'RU/s budget')}
        {metric(S.fmtNum(partition.ruSpent), 'RU spent')}
      </div>
      <div className={cx('load')} title="Share of all documents in the collection">
        <div className={cx('load-track')}><span style={{ width: `${share}%` }} /></div>
        <div className={cx('load-label')}><span>share of all docs</span><span>{S.fmtNum(share, 1)}%</span></div>
      </div>
      {loadRow && <LoadMeter row={loadRow} load={load} />}
      {highlight?.line && <div className={cx('last-op')}>{highlight.line}</div>}
      {view.logical && <LogicalSection coll={coll} partition={partition} />}
      {view.indexes && <IndexSection coll={coll} partition={partition} />}
    </article>
  )
}

/** RU/s this partition must serve at the chosen rate, against its budget. */
function LoadMeter({ row, load }) {
  return (
    <div className={cx('meter', `meter-${row.status}`)} title={`RU/s needed at ${S.fmtInt(load.rate)} ${load.unit} vs this partition's budget`}>
      <div className={cx('meter-track')}><span style={{ width: `${Math.min(row.utilization, 1) * 100}%` }} /></div>
      <div className={cx('load-label')}>
        <span>RU/s at {S.fmtInt(load.rate)} {load.unit}</span>
        <span>{S.fmtInt(row.demand)} / {S.fmtInt(load.budget)} ({S.fmtInt(row.utilization * 100)}%)</span>
      </div>
    </div>
  )
}

function LogicalSection({ coll, partition }) {
  const buckets = [...partition.buckets.entries()].sort((a, b) => b[1].docs.length - a[1].docs.length)
  const title = coll.shardKey ? `Logical partitions by ${coll.shardKey}` : 'Unsharded bucket'
  if (!buckets.length) {
    return <div className={cx('sect')}><h4>{title}</h4><p className={cx('more')}>No documents yet.</p></div>
  }
  const rest = buckets.slice(STRIP_SEGMENTS).reduce((sum, [, b]) => sum + b.docs.length, 0)
  return (
    <div className={cx('sect')}>
      <h4>{title}</h4>
      <div className={cx('lp-strip')} aria-hidden="true">
        {buckets.slice(0, STRIP_SEGMENTS).map(([value, bucket]) => (
          <span key={value} style={{ flex: bucket.docs.length }} title={`${value}: ${bucket.docs.length}`} />
        ))}
        {rest > 0 && <span className={cx('other')} style={{ flex: rest }} title={`${buckets.length - STRIP_SEGMENTS} more: ${rest} docs`} />}
      </div>
      <ul className={cx('lp-list')}>
        {buckets.slice(0, TOP_LOGICAL).map(([value, bucket]) => <LogicalPartition key={value} value={value} bucket={bucket} />)}
      </ul>
      {buckets.length > TOP_LOGICAL && <p className={cx('more')}>+ {S.fmtInt(buckets.length - TOP_LOGICAL)} more</p>}
    </div>
  )
}

/** The document list is rendered only while open, which keeps big datasets fast. */
function LogicalPartition({ value, bucket }) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          <span className={cx('lp-name')} title={value}>{value}</span>
          <span className={cx('lp-count')}>{S.fmtInt(bucket.docs.length)}</span>
        </summary>
        <ul className={cx('lp-docs')}>
          {open && bucket.docs.slice(0, MAX_DOCS_LISTED).map((d) => <li key={d._id}>{d._id} &middot; {d.status}</li>)}
          {open && bucket.docs.length > MAX_DOCS_LISTED && <li>... {S.fmtInt(bucket.docs.length - MAX_DOCS_LISTED)} more</li>}
        </ul>
      </details>
    </li>
  )
}

function IndexSection({ coll, partition }) {
  return (
    <div className={cx('sect')}>
      <h4>Local indexes (entries / keys)</h4>
      <ul className={cx('idx-list')}>
        {coll.indexes.map((index) => {
          const keys = new Set()
          for (const bucket of partition.buckets.values()) {
            for (const doc of bucket.docs) keys.add(index.fields.map((f) => doc[f]).join('\u0000'))
          }
          return (
            <li key={index.name}>
              <span title={index.name}>{index.name}</span>
              <span>{S.fmtInt(partition.docCount)} / {S.fmtInt(keys.size)} keys</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
