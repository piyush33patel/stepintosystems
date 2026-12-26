'use client'

// The overview card (cluster stats) and the stage: broker cards, the selected topic's partitions
// with their logs, and its consumer groups. Cards use the same .card styles as the Cosmos DB
// simulator's partition cards; the latest operation highlights the cards it touched.

import * as K from '../engine/index.js'
import { Badge, DataTable, Tip, colorClass, cx } from './bits.jsx'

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

export function Stage({ cluster, topic, current, onSelectTopic }) {
  if (!cluster) {
    return (
      <section className={cx('stage')} aria-label="Cluster">
        <div className={cx('partition-grid')}>
          <div className={cx('welcome')}>
            <h3>How to use this</h3>
            <ol className={cx('welcome-steps')}>
              <li><strong>Start the cluster.</strong> Pick a broker count at the top.</li>
              <li><strong>Create a topic.</strong> Choose partitions, a replication factor and min ISR, and see where every replica lands.</li>
              <li><strong>Produce and consume.</strong> Add producers and a consumer group on the left. Send records, add consumers, poll.</li>
              <li><strong>Break things.</strong> Stop a broker, crash a producer or a consumer, and read what Kafka does about it.</li>
            </ol>
          </div>
        </div>
      </section>
    )
  }

  const marks = highlights(current)
  const topicIndex = (name) => cluster.topics.findIndex((t) => t.name === name)
  return (
    <section className={cx('stage')} aria-label="Cluster">
      <Brokers cluster={cluster} topicIndex={topicIndex} />
      {topic && (
        <>
          <div className={cx('stage-head', 'stage-sect')}>
            <h2>
              Topic <code>{topic.name}</code>{' '}
              <span className={cx('hint')}>{topic.partitions.length} partitions · RF {topic.replicationFactor} · min ISR {topic.minIsr}</span>
            </h2>
            {cluster.topics.length > 1 && (
              <div className={cx('view-toggles')} role="group" aria-label="Topic shown">
                {cluster.topics.map((t, i) => (
                  <button key={t.name} type="button" className={cx('toggle', colorClass(i), t.name === topic.name && 'toggle-on')}
                    aria-pressed={t.name === topic.name} onClick={() => onSelectTopic(t.name)}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Partitions cluster={cluster} topic={topic} marks={marks} />
          <Groups cluster={cluster} topic={topic} marks={marks} />
        </>
      )}
    </section>
  )
}

function Brokers({ cluster, topicIndex }) {
  const load = K.brokerLoad(cluster)
  return (
    <>
      <div className={cx('stage-head')}>
        <h2>Brokers <span className={cx('hint')}>filled = leader, outlined = follower, dashed = out of sync</span></h2>
      </div>
      <div className={cx('partition-grid', 'compact')}>
        {cluster.brokers.map((broker, i) => {
          const replicas = K.replicasOn(cluster, broker.id)
          return (
            <article key={broker.id} className={cx('card', !broker.up && 'state-idle', !broker.up && 'card-down')} aria-label={`Broker ${broker.id}`}>
              <div className={cx('card-head')}>
                <span className={cx('pid')}>Broker {broker.id}</span>
                <Badge tone={broker.up ? 'b-written' : 'b-rejected'}>{broker.up ? 'running' : 'stopped'}</Badge>
              </div>
              <div className={cx('metrics')}>
                <div className={cx('metric')}><b>{load[i].replicas}</b><span>replicas</span></div>
                <div className={cx('metric')}><b>{load[i].leaders}</b><span>leaders</span></div>
              </div>
              {replicas.length > 0 && (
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
            </article>
          )
        })}
      </div>
    </>
  )
}

function Partitions({ cluster, topic, marks }) {
  const producerIndex = (id) => cluster.producers.findIndex((p) => p.id === id)
  const groups = cluster.groups.filter((g) => g.topic === topic.name)
  return (
    <div className={cx('partition-grid')}>
      {topic.partitions.map((p) => {
        const state = K.partitionState(topic, p)
        const [badgeTone, badgeText] = STATE_BADGE[state]
        const mark = marks.partitions[`${topic.name}/${p.id}`]
        const shown = K.readLog(p.log, p.log.length - LOG_SHOWN)
        const first = p.log.length - shown.length
        return (
          <article key={p.id} className={cx('card', mark, state === 'offline' && 'state-throttled')} aria-label={K.partitionName(topic.name, p.id)}>
            <div className={cx('card-head')}>
              <span className={cx('pid')}>{K.partitionName(topic.name, p.id)}</span>
              <span className={cx('range')}>leader {p.leader ?? 'none'}</span>
            </div>
            <div className={cx('badges')}><Badge tone={badgeTone}>{badgeText}</Badge></div>
            <div className={cx('metrics')}>
              <div className={cx('metric')}><b>{p.log.length}</b><span>records (log end)</span></div>
              <div className={cx('metric')}><b>{p.leader === null ? '-' : p.isr.join(', ')}</b><span>ISR of {p.replicas.join(', ')}</span></div>
            </div>
            <div className={cx('sect')}>
              <h4>Log {first > 0 && <span className={cx('hint')}>(last {LOG_SHOWN})</span>}</h4>
              {p.log.length === 0 ? (
                <p className={cx('more')}>Empty.</p>
              ) : (
                <ol className={cx('log-strip')} start={first} aria-label={`Records in ${K.partitionName(topic.name, p.id)}`}>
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
          </article>
        )
      })}
    </div>
  )
}

function Groups({ cluster, topic, marks }) {
  const groups = cluster.groups.filter((g) => g.topic === topic.name)
  if (!groups.length) return null
  return (
    <>
      <div className={cx('stage-head', 'stage-sect')}>
        <h2>Consumer groups <span className={cx('hint')}>each partition is read by one consumer per group</span></h2>
        <Tip about="lag" text="Lag = log end - committed offset: records the group has not yet confirmed as processed." />
      </div>
      <div className={cx('partition-grid')}>
        {groups.map((g) => {
          const rows = K.groupOffsets(cluster, g)
          return (
            <article key={g.id} className={cx('card', marks.groups[g.id])} aria-label={`Group ${g.id}`}>
              <div className={cx('card-head')}>
                <span className={cx('pid')}>{g.id}</span>
                <span className={cx('range')}>{K.STRATEGIES[g.strategy].label} · gen {g.generation}</span>
              </div>
              <div className={cx('badges')}>
                {g.consumers.length === 0 && <Badge tone="b-idle">no consumers</Badge>}
                {g.consumers.map((c) => (
                  <Badge key={c.id} tone={c.status === 'crashed' ? 'b-rejected' : g.assignment[c.id]?.length ? 'b-asked' : 'b-idle'}>
                    {c.id}: {c.status === 'crashed' ? 'crashed' : g.assignment[c.id]?.length ? `p ${g.assignment[c.id].join(', ')}` : 'idle'} · {c.rate}/s × {c.maxPollRecords}
                  </Badge>
                ))}
              </div>
              <DataTable table={{
                caption: 'Offsets',
                columns: ['Partition', 'Owner', 'Committed', 'Position', 'Lag'],
                rows: rows.map((r) => [r.partition, r.owner ?? '-', r.committed ?? '-', r.owner ? r.position : '-', r.lag ?? '-']),
                rowClasses: rows.map((r) => (r.owner === null ? 'row-warn' : g.consumers.find((c) => c.id === r.owner)?.status === 'crashed' ? 'row-bad' : undefined)),
              }} />
            </article>
          )
        })}
      </div>
    </>
  )
}
