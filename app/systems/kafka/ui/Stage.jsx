'use client'

// The overview card (cluster stats) and the stage, which has a tab each for brokers, topics (the
// selected one's partitions with their logs) and consumer groups. Every item is a thin row that
// opens on click. The latest operation highlights the rows it touched.

import { useState } from 'react'
import * as K from '../engine/index.js'
import { Badge, DataTable, FoldCard, Section, Tabs, Tip, colorClass, cx } from './bits.jsx'

const LOG_SHOWN = 40
const STATE_BADGE = {
  healthy: ['b-written', 'in sync'],
  'under-replicated': ['b-scan', 'under-replicated'],
  'under-min-isr': ['b-rejected', 'below min ISR'],
  offline: ['b-rejected', 'offline'],
}

export function Overview({ cluster, children }) {
  const stats = cluster ? K.clusterStats(cluster) : null
  const up = cluster ? cluster.brokers.filter((b) => b.up).length : 0
  const stat = (label, value) => <div><dt>{label}</dt><dd>{cluster ? value : '-'}</dd></div>
  return (
    <section className={cx('overview')} aria-label="Cluster">
      <div className={cx('overview-top')}>
        <p className={cx('coll-name')}><span>Cluster</span> <code>kafka</code></p>
        {children}
      </div>
      <div className={cx('overview-body')}>
        <dl className={cx('stat-chips')}>
          {stat('Brokers running', cluster && `${up} / ${cluster.brokers.length}`)}
          {stat('Topics', cluster?.topics.length)}
          {stat('Partitions', stats?.partitions)}
          {stat('Under-replicated', stats?.underReplicated)}
          {stat('Offline', stats?.offline)}
          {stat('Records', stats?.messages.toLocaleString('en-US'))}
          {stat('Clock', cluster && K.fmtDuration(cluster.clock))}
        </dl>
      </div>
    </section>
  )
}

/** Card states for the partitions, brokers and groups the latest operation touched. */
function highlights(current) {
  const out = { partitions: {}, groups: {} }
  if (!current?.result) return out
  const { kind, result } = current
  const key = (topic, partition) => `${topic}/${partition}`
  if (kind === 'produce') {
    for (const o of result.outcomes) {
      if (o.partition === null) continue
      const k = key(result.topic.name, o.partition)
      out.partitions[k] = o.status === 'written' && out.partitions[k] !== 'state-rejected' ? 'state-written' : 'state-rejected'
    }
  }
  if (kind === 'poll') {
    const fetches = result.fetches ?? result.polls.flatMap((p) => p.fetches)
    for (const f of fetches) if (f.count) out.partitions[key(result.group.topic, f.partition)] = 'state-asked'
    out.groups[result.group.id] = 'state-asked'
  }
  if (kind === 'rebalance' || kind === 'crash') out.groups[result.group.id] = kind === 'crash' ? 'state-rejected' : 'state-new'
  if (kind === 'rebalance') for (const m of result.rebalance.moves) out.partitions[key(result.group.topic, m.partition)] = 'state-new'
  if (['broker-down', 'broker-up', 'election'].includes(kind)) {
    for (const c of result.changes) out.partitions[key(c.topic, c.partition)] = c.leaderAfter === null ? 'state-rejected' : 'state-new'
  }
  if (kind === 'run') {
    for (const k of Object.keys(result.written)) out.partitions[k] = 'state-written'
    for (const g of result.cluster.groups) out.groups[g.id] = result.events.some((e) => e.group === g.id) ? 'state-new' : 'state-asked'
  }
  if (kind === 'topic') for (const p of result.topic.partitions) out.partitions[key(result.topic.name, p.id)] = 'state-new'
  return out
}

const brokerName = (id) => `Broker ${id}`
const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`

/** The tabs each kind of operation changes, the main one first. Other kinds change none. */
const CHANGES = {
  cluster: ['brokers'], topic: ['topics'], produce: ['topics'], group: ['groups'], crash: ['groups'],
  rebalance: ['groups', 'topics'], poll: ['groups', 'topics'], run: ['topics', 'groups'],
  'broker-down': ['topics', 'brokers'], 'broker-up': ['topics', 'brokers'], election: ['topics', 'brokers'],
}

/**
 * The open tab, and which other tabs the latest operation changed (they get a dot until opened).
 * A new operation keeps the open tab if it changed something there, and otherwise opens the tab it
 * did change, so its effect is always on screen.
 */
function useStageTab(current, initial) {
  const [view, setView] = useState({ tab: initial, changed: [], seen: null })
  if (current && current.id !== view.seen) {
    const changed = CHANGES[current.kind] ?? []
    const tab = changed.length === 0 || changed.includes(view.tab) ? view.tab : changed[0]
    setView({ tab, changed: changed.filter((t) => t !== tab), seen: current.id })
  }
  const onSelect = (tab) => setView((v) => ({ ...v, tab, changed: v.changed.filter((t) => t !== tab) }))
  return [view, onSelect]
}

export function Stage({ cluster, topic, current, initialTab = 'brokers', onSelectTopic }) {
  const [view, onSelectTab] = useStageTab(current, initialTab)
  if (!cluster) {
    return (
      <section className={cx('stage')} aria-label="Cluster">
        <div className={cx('welcome')}>
          <h3>How to use this</h3>
          <ol className={cx('welcome-steps')}>
            <li><strong>Start the cluster.</strong> Pick a broker count at the top.</li>
            <li><strong>Create a topic.</strong> Choose partitions, a replication factor and min ISR, and see where every replica lands.</li>
            <li><strong>Produce and consume.</strong> Add producers and a consumer group on the left. Send records, add consumers, poll.</li>
            <li><strong>Break things.</strong> Stop a broker, crash a producer or a consumer, and read what Kafka does about it.</li>
          </ol>
        </div>
      </section>
    )
  }

  const marks = highlights(current)
  const tab = (id, name, count, content) => ({
    id,
    label: (
      <>
        {name} <span className={cx('count')}>{count}</span>
        {view.changed.includes(id) && <span className={cx('tab-dot')} title="Changed by the latest operation"><span className={cx('sr-only')}>, changed</span></span>}
      </>
    ),
    content,
  })
  const tabs = [
    tab('brokers', 'Brokers', cluster.brokers.length, <Brokers cluster={cluster} />),
    tab('topics', 'Topics', cluster.topics.length, <Topics cluster={cluster} topic={topic} marks={marks} onSelectTopic={onSelectTopic} />),
    tab('groups', 'Consumer groups', cluster.groups.length, <Groups cluster={cluster} marks={marks} />),
  ]
  return (
    <section className={cx('panel', 'stage', 'stage-panel')} aria-label="Cluster">
      <Tabs label="Cluster" tabs={tabs} selected={view.tab} onSelect={onSelectTab} />
    </section>
  )
}

function Topics({ cluster, topic, marks, onSelectTopic }) {
  if (!topic) return <p className={cx('list-empty')}>No topics yet. Create one at the top.</p>
  return (
    <Section
      lead={cluster.topics.length === 1 ? <h3>{topic.name}</h3> : (
        <div className={cx('view-toggles')} role="group" aria-label="Topic shown">
          {cluster.topics.map((t, i) => (
            <button key={t.name} type="button" className={cx('toggle', colorClass(i), t.name === topic.name && 'toggle-on')}
              aria-pressed={t.name === topic.name} onClick={() => onSelectTopic(t.name)}>
              {t.name}
            </button>
          ))}
        </div>
      )}
      hint={`${plural(topic.partitions.length, 'partition')} · RF ${topic.replicationFactor} · min ISR ${topic.minIsr}`}
      cards={topic.partitions.map((p) => K.partitionName(topic.name, p.id))}
    >
      <Partitions cluster={cluster} topic={topic} marks={marks} />
    </Section>
  )
}

function Brokers({ cluster }) {
  const topicIndex = (name) => cluster.topics.findIndex((t) => t.name === name)
  const load = K.brokerLoad(cluster)
  return (
    <Section hint="Open a broker to see the replicas it holds." openHint="Filled = leader, outlined = follower, dashed = out of sync"
      cards={cluster.brokers.map((b) => brokerName(b.id))}>
      {cluster.brokers.map((broker, i) => {
        const replicas = K.replicasOn(cluster, broker.id)
        return (
          <FoldCard
            key={broker.id}
            name={brokerName(broker.id)}
            badge={<Badge tone={broker.up ? 'b-written' : 'b-rejected'}>{broker.up ? 'running' : 'stopped'}</Badge>}
            facts={[plural(load[i].replicas, 'replica'), plural(load[i].leaders, 'leader')]}
            states={[!broker.up && 'state-idle', !broker.up && 'card-down']}
          >
            {replicas.length === 0 ? (
              <p className={cx('more')}>No replicas yet.</p>
            ) : (
              <ul className={cx('replicas')} aria-label={`Replicas on broker ${broker.id}`}>
                {replicas.map((r) => {
                  const role = r.leader ? 'leader' : r.inSync ? 'follower' : 'out of sync'
                  return (
                    <li key={`${r.topic}-${r.partition}`} className={cx('replica', colorClass(topicIndex(r.topic)), r.leader && 'leader', !r.inSync && !r.leader && 'stale')}
                      title={`${K.partitionName(r.topic, r.partition)}: ${role}`}>
                      {K.partitionName(r.topic, r.partition)}
                      <span className={cx('sr-only')}> ({role})</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </FoldCard>
        )
      })}
    </Section>
  )
}

function Partitions({ cluster, topic, marks }) {
  const producerIndex = (id) => cluster.producers.findIndex((p) => p.id === id)
  const groups = cluster.groups.filter((g) => g.topic === topic.name)
  return topic.partitions.map((p) => {
    const name = K.partitionName(topic.name, p.id)
    const state = K.partitionState(topic, p)
    const [badgeTone, badgeText] = STATE_BADGE[state]
    const shown = K.readLog(p.log, p.log.length - LOG_SHOWN)
    const first = p.log.length - shown.length
    return (
      <FoldCard
        key={name}
        name={name}
        badge={<Badge tone={badgeTone}>{badgeText}</Badge>}
        facts={[
          `leader ${p.leader ?? 'none'}`,
          `ISR ${p.leader === null ? '-' : p.isr.join(', ')}`,
          plural(p.log.length, 'record'),
        ]}
        states={[marks.partitions[`${topic.name}/${p.id}`], state === 'offline' && 'state-throttled']}
      >
        <p className={cx('more')}>Replicas on brokers {p.replicas.join(', ')}</p>
        <div className={cx('sect')}>
          <h4>Log {first > 0 && <span className={cx('hint')}>(last {LOG_SHOWN})</span>}</h4>
          {p.log.length === 0 ? (
            <p className={cx('more')}>Empty.</p>
          ) : (
            <ol className={cx('log-strip')} start={first} aria-label={`Records in ${name}`}>
              {shown.map((r, i) => (
                <li key={first + i} className={cx(colorClass(producerIndex(r.producer)))}
                  title={`offset ${first + i} · key ${r.key ?? 'none'} · ${r.producer}`} />
              ))}
            </ol>
          )}
          {groups.map((g) => {
            const committed = g.committed[p.id]
            return (
              <p key={g.id} className={cx('more')}>
                <code>{g.id}</code> committed {committed ?? '-'}{committed !== null && `, lag ${p.log.length - committed}`}
              </p>
            )
          })}
        </div>
      </FoldCard>
    )
  })
}

function Groups({ cluster, marks }) {
  const { groups } = cluster
  if (!groups.length) return <p className={cx('list-empty')}>No consumer groups yet. Add one on the Consume tab.</p>
  return (
    <Section
      hint={<>Lag is how many records a group still has to confirm. <Tip about="lag" text="Lag = log end - committed offset: records the group has not yet confirmed as processed. In a group, each partition is read by one consumer." /></>}
      cards={groups.map((g) => g.id)}
    >
      {groups.map((g) => {
        const rows = K.groupOffsets(cluster, g)
        const crashed = g.consumers.filter((c) => c.status === 'crashed').length
        const running = g.consumers.length - crashed
        return (
          <FoldCard
            key={g.id}
            name={g.id}
            badge={crashed > 0
              ? <Badge tone="b-rejected">{crashed} crashed</Badge>
              : <Badge tone={running ? 'b-asked' : 'b-idle'}>{running ? plural(running, 'consumer') : 'no consumers'}</Badge>}
            facts={[
              cluster.topics.length > 1 && `reads ${g.topic}`,
              crashed > 0 && `${running} running`,
              `${K.STRATEGIES[g.strategy].label} · gen ${g.generation}`,
              `lag ${K.groupLag(cluster, g).toLocaleString('en-US')}`,
            ]}
            states={[marks.groups[g.id]]}
          >
            {g.consumers.length > 0 && (
              <div className={cx('badges')}>
                {g.consumers.map((c) => (
                  <Badge key={c.id} tone={c.status === 'crashed' ? 'b-rejected' : g.assignment[c.id]?.length ? 'b-asked' : 'b-idle'}>
                    {c.id}: {c.status === 'crashed' ? 'crashed' : g.assignment[c.id]?.length ? `p ${g.assignment[c.id].join(', ')}` : 'idle'} · {c.rate}/s × {c.maxPollRecords}
                  </Badge>
                ))}
              </div>
            )}
            <DataTable table={{
              caption: 'Offsets',
              columns: ['Partition', 'Owner', 'Committed', 'Position', 'Lag'],
              rows: rows.map((r) => [r.partition, r.owner ?? '-', r.committed ?? '-', r.owner ? r.position : '-', r.lag ?? '-']),
              rowClasses: rows.map((r) => (r.owner === null ? 'row-warn' : g.consumers.find((c) => c.id === r.owner)?.status === 'crashed' ? 'row-bad' : undefined)),
            }} />
          </FoldCard>
        )
      })}
    </Section>
  )
}
