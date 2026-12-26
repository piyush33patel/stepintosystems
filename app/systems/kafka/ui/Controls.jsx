'use client'

// The operations panel, laid out like the Cosmos DB simulator's: tabs, then one card per thing you
// can act on. Produce and Consume work on the topic picked at the top of each tab; Run lets time pass.

import { useState } from 'react'
import * as K from '../engine/index.js'
import { Badge, Tabs, Tip, cx } from './bits.jsx'

const toInt = (value) => Number.parseInt(value, 10)
const isWhole = (text) => /^\d+$/.test(String(text).trim())
const KEY_LABELS = { none: 'No key', fixed: 'One key', many: `Many keys (user-1 … user-${K.MANY_KEYS})` }
const GROUP_IDEAS = ['billing', 'analytics', 'search-index']
const freeGroupName = (cluster) => GROUP_IDEAS.find((idea) => !cluster?.groups.some((g) => g.id === idea)) ?? ''

/** actions: see Simulator.jsx. */
export default function Controls({ cluster, topic, actions, initialTab = 'produce' }) {
  const [tab, setTab] = useState(initialTab)
  const shared = { cluster, topic, actions }
  const tabs = [
    { id: 'produce', label: 'Produce', content: <ProduceTab {...shared} /> },
    { id: 'consume', label: 'Consume', content: <ConsumeTab {...shared} /> },
    { id: 'run', label: 'Run', content: <RunTab {...shared} /> },
    { id: 'brokers', label: 'Brokers', content: <BrokersTab {...shared} /> },
  ]
  return (
    <aside className={cx('panel', 'controls')} aria-label="Operations">
      <Tabs label="Operation type" tabs={tabs} selected={tab} onSelect={setTab} />
    </aside>
  )
}

function Needs({ cluster, topic, needTopic = true }) {
  if (!cluster) return <p className={cx('needs-collection-msg')}>Start the cluster first.</p>
  if (needTopic && !topic) return <p className={cx('needs-collection-msg')}>Create a topic first.</p>
  return null
}

/** Which topic the Produce, Consume and Run tabs work on. */
function TopicPicker({ cluster, topic, actions }) {
  if (!cluster || cluster.topics.length < 2) return null
  return (
    <label>Topic
      <select value={topic.name} onChange={(e) => actions.selectTopic(e.target.value)}>
        {cluster.topics.map((t) => <option key={t.name}>{t.name}</option>)}
      </select>
    </label>
  )
}

/**
 * A whole-number setting that applies as soon as the typed value is valid, with no log entry.
 * It keeps whatever is typed (even an empty field) until it is valid, and follows outside changes.
 */
function NumberSetting({ label, value, min, max, onCommit, disabled, suffix }) {
  const [text, setText] = useState(String(value))
  const [shown, setShown] = useState(value)
  if (value !== shown) {
    setShown(value)
    if (!isWhole(text) || toInt(text) !== value) setText(String(value))
  }
  function onChange(event) {
    const next = event.target.value
    setText(next)
    if (isWhole(next) && toInt(next) >= min && toInt(next) <= max) onCommit(toInt(next))
  }
  const invalid = !(isWhole(text) && toInt(text) >= min && toInt(text) <= max)
  return (
    <label>{label}
      <span className={cx('with-suffix')}>
        <input type="number" min={min} max={max} value={text} onChange={onChange} disabled={disabled} aria-invalid={invalid || undefined} />
        {suffix && <span className={cx('suffix')}>{suffix}</span>}
      </span>
    </label>
  )
}

// ---------------------------------------------------------------------------
// Produce
// ---------------------------------------------------------------------------

function ProduceTab({ cluster, topic, actions }) {
  const [acks, setAcks] = useState(K.DEFAULT_ACKS)
  const disabled = !cluster || !topic
  const producers = topic ? cluster.producers.filter((p) => p.topic === topic.name) : []
  return (
    <>
      <Needs cluster={cluster} topic={topic} />
      <fieldset disabled={disabled}>
        <legend className={cx('sr-only')}>Producers</legend>
        <TopicPicker cluster={cluster} topic={topic} actions={actions} />
        <div className={cx('preset-card')}>
          <div>
            <div className={cx('label-row')}>
              <h3>Add a producer</h3>
              <Tip about="acks" text="acks=all waits for every in-sync replica (the default since Kafka 3.0). acks=1 waits for the leader only. acks=0 does not wait." />
            </div>
            <div className={cx('preset-fields')}>
              <label>acks
                <select value={acks} onChange={(e) => setAcks(e.target.value)}>
                  {K.ACKS.map((a) => <option key={a} value={a}>{a}{a === K.DEFAULT_ACKS ? ' (default)' : ''}</option>)}
                </select>
              </label>
            </div>
          </div>
          <button type="button" className={cx('btn', 'primary')} onClick={() => actions.addProducer(acks)}>Add producer</button>
        </div>
        {producers.map((p) => <ProducerCard key={p.id} producer={p} actions={actions} />)}
      </fieldset>
    </>
  )
}

function ProducerCard({ producer, actions }) {
  const [count, setCount] = useState('10')
  const set = (change) => actions.configureProducer(producer.id, change)
  return (
    <div className={cx('preset-card', !producer.up && 'card-down')}>
      <div>
        <div className={cx('client-head')}>
          <h3>{producer.id} <span className={cx('hint')}>acks={producer.acks}</span></h3>
          <Badge tone={producer.up ? 'b-written' : 'b-rejected'}>{producer.up ? 'running' : 'stopped'}</Badge>
        </div>
        <div className={cx('preset-fields')}>
          <label>Key
            <select value={producer.keyMode} disabled={!producer.up} onChange={(e) => set({ keyMode: e.target.value })}>
              {K.KEY_MODES.map((m) => <option key={m} value={m}>{KEY_LABELS[m]}</option>)}
            </select>
          </label>
          {producer.keyMode === 'fixed' && (
            <label>Key value
              <input type="text" autoComplete="off" disabled={!producer.up} value={producer.key} onChange={(e) => set({ key: e.target.value })} />
            </label>
          )}
        </div>
        <div className={cx('preset-fields', 'even')}>
          <label>Records <input type="number" min={1} max={K.MAX_BATCH} disabled={!producer.up} value={count} onChange={(e) => setCount(e.target.value)} /></label>
          <NumberSetting label="Rate in runs" suffix="/s" value={producer.rate} min={0} max={K.MAX_PRODUCER_RATE}
            disabled={!producer.up} onCommit={(rate) => set({ rate })} />
        </div>
      </div>
      <div className={cx('row')}>
        <button type="button" className={cx('btn', 'primary')} disabled={!producer.up}
          onClick={() => actions.produce(producer.id, { count: toInt(count), keyMode: producer.keyMode, key: producer.key.trim() })}>
          Send
        </button>
        <button type="button" className={cx('btn', producer.up && 'danger')} onClick={() => actions.setProducerUp(producer.id, !producer.up)}>
          {producer.up ? 'Crash' : 'Restart'}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Consume
// ---------------------------------------------------------------------------

function ConsumeTab({ cluster, topic, actions }) {
  const [form, setForm] = useState({ id: freeGroupName(cluster), strategy: 'range', offsetReset: 'earliest', interval: String(K.DEFAULT_MAX_POLL_INTERVAL_MS / 1000) })
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) })
  const disabled = !cluster || !topic
  const groups = topic ? cluster.groups.filter((g) => g.topic === topic.name) : []

  function onCreate() {
    const id = form.id.trim()
    const created = actions.addGroup({ id, strategy: form.strategy, offsetReset: form.offsetReset, maxPollIntervalMs: toInt(form.interval) * 1000 })
    if (!created) return
    // Suggest a fresh name for the next group.
    setForm({ ...form, id: GROUP_IDEAS.find((idea) => idea !== id && !cluster.groups.some((g) => g.id === idea)) ?? '' })
  }

  return (
    <>
      <Needs cluster={cluster} topic={topic} />
      <fieldset disabled={disabled}>
        <legend className={cx('sr-only')}>Consumer groups</legend>
        <TopicPicker cluster={cluster} topic={topic} actions={actions} />
        <div className={cx('preset-card')}>
          <div>
            <div className={cx('label-row')}>
              <h3>New consumer group</h3>
              <Tip about="consumer groups" text="Consumers in one group share the partitions. Another group reads every record again with its own offsets." />
            </div>
            <div className={cx('preset-fields')}>
              <label>Group id <input type="text" autoComplete="off" {...field('id')} /></label>
              <label>Assignment strategy
                <select {...field('strategy')}>
                  {Object.entries(K.STRATEGIES).map(([id, s]) => <option key={id} value={id}>{s.label}</option>)}
                </select>
              </label>
              <label>auto.offset.reset
                <select {...field('offsetReset')}>
                  {K.OFFSET_RESETS.map((r) => <option key={r} value={r}>{r}{r === 'latest' ? ' (Kafka default)' : ''}</option>)}
                </select>
              </label>
              <label>max.poll.interval (s)
                <input type="number" min={1} max={K.MAX_POLL_INTERVAL_MS / 1000} {...field('interval')} />
              </label>
            </div>
          </div>
          <button type="button" className={cx('btn', 'primary')} onClick={onCreate}>Create group</button>
        </div>
        {groups.map((g) => <GroupCard key={g.id} group={g} actions={actions} />)}
      </fieldset>
    </>
  )
}

function GroupCard({ group, actions }) {
  const crashed = group.consumers.some((c) => c.status === 'crashed')
  return (
    <div className={cx('preset-card')}>
      <div>
        <div className={cx('client-head')}>
          <h3>{group.id}</h3>
          <span className={cx('hint')}>{K.STRATEGIES[group.strategy].label} · gen {group.generation}</span>
        </div>
        <div className={cx('preset-fields')}>
          <NumberSetting label="max.poll.interval" suffix="s" value={group.maxPollIntervalMs / 1000} min={1} max={K.MAX_POLL_INTERVAL_MS / 1000}
            onCommit={(s) => actions.configureGroup(group.id, { maxPollIntervalMs: s * 1000 })} />
        </div>
        {group.consumers.length === 0 ? (
          <p className={cx('hint')}>No consumers yet.</p>
        ) : (
          <ul className={cx('client-list')}>
            {group.consumers.map((c) => <ConsumerRow key={c.id} group={group} consumer={c} actions={actions} />)}
          </ul>
        )}
      </div>
      <div className={cx('row')}>
        <button type="button" className={cx('btn', 'primary')} onClick={() => actions.addConsumer(group.id)}>Add consumer</button>
        <button type="button" className={cx('btn')} disabled={!group.consumers.some((c) => c.status === 'active')} onClick={() => actions.pollGroup(group.id)}>Poll all</button>
        {crashed && (
          <button type="button" className={cx('btn', 'danger')} onClick={() => actions.expireSessions(group.id)}>
            Session timeout ({K.SESSION_TIMEOUT_MS / 1000} s)
          </button>
        )}
      </div>
    </div>
  )
}

function ConsumerRow({ group, consumer: c, actions }) {
  const up = c.status === 'active'
  const parts = group.assignment[c.id] ?? []
  const set = (change) => actions.configureConsumer(group.id, c.id, change)
  const batchSeconds = c.maxPollRecords / c.rate
  return (
    <li className={cx('consumer-row', !up && 'card-down')}>
      <span className={cx('client-name')}>
        {c.id}
        <span className={cx('hint')}>{up ? (parts.length ? `p ${parts.join(', ')}` : 'idle') : 'crashed'}</span>
      </span>
      <span className={cx('client-actions')}>
        <button type="button" className={cx('btn', 'small')} disabled={!up} onClick={() => actions.poll(group.id, c.id)}>Poll</button>
        <button type="button" className={cx('btn', 'small')} disabled={!up} onClick={() => actions.leaveConsumer(group.id, c.id)}>Leave</button>
        <button type="button" className={cx('btn', 'small', 'danger')} disabled={!up} onClick={() => actions.crashConsumer(group.id, c.id)}>Crash</button>
      </span>
      <span className={cx('consumer-settings')}>
        <NumberSetting label="Rate" suffix="/s" value={c.rate} min={1} max={K.MAX_CONSUMER_RATE} disabled={!up} onCommit={(rate) => set({ rate })} />
        <NumberSetting label="max.poll.records" value={c.maxPollRecords} min={1} max={K.MAX_POLL_RECORDS} disabled={!up}
          onCommit={(maxPollRecords) => set({ maxPollRecords })} />
      </span>
      {up && batchSeconds * 1000 > group.maxPollIntervalMs && (
        <span className={cx('setting-warn')}>A full batch takes {K.fmtDuration(batchSeconds)}, longer than max.poll.interval: in a run this consumer will be removed from the group.</span>
      )}
    </li>
  )
}

// ---------------------------------------------------------------------------
// Run: let time pass
// ---------------------------------------------------------------------------

const DURATION_LABEL = { 10: '10 s', 60: '1 min', 600: '10 min' }

function RunTab({ cluster, topic, actions }) {
  const summary = topic ? K.trafficSummary(cluster, topic.name) : null
  return (
    <>
      <Needs cluster={cluster} topic={topic} />
      <fieldset disabled={!cluster || !topic}>
        <legend className={cx('sr-only')}>Run</legend>
        <TopicPicker cluster={cluster} topic={topic} actions={actions} />
        <div className={cx('preset-card')}>
          <div>
            <div className={cx('label-row')}>
              <h3>Let time pass</h3>
              <Tip about="runs" text="Producers send at their rate. Each consumer polls a batch (up to max.poll.records), takes batch ÷ rate seconds to process it, then polls again. Every topic and group runs, not only this one." />
            </div>
            <p className={cx('hint')}>Cluster clock: {cluster ? K.fmtDuration(cluster.clock) : '-'}. Change rates on the Produce and Consume tabs between runs.</p>
          </div>
          <div className={cx('row')}>
            {K.RUN_DURATIONS.map((s) => (
              <button key={s} type="button" className={cx('btn', 'primary')} onClick={() => actions.run(s)}>Run {DURATION_LABEL[s]}</button>
            ))}
          </div>
        </div>
        {summary && <TrafficSummary summary={summary} topic={topic} />}
      </fieldset>
    </>
  )
}

/** In against out for the topic: what a run will do to each group's lag. */
function TrafficSummary({ summary, topic }) {
  return (
    <div className={cx('preset-card')}>
      <div>
        <h3>Traffic on <code>{topic.name}</code></h3>
        <dl className={cx('traffic')}>
          <div><dt>In</dt><dd>{summary.inRate}/s <span className={cx('hint')}>from {summary.producers} running producer{summary.producers === 1 ? '' : 's'}</span></dd></div>
          {summary.groups.map((g) => {
            const diff = g.capacity - summary.inRate
            const tone = g.capacity === 0 ? 'b-rejected' : diff >= 0 ? 'b-written' : 'b-rejected'
            const verdict = g.capacity === 0 ? 'not reading' : diff >= 0 ? 'keeps up' : `falls behind ${-diff}/s`
            return (
              <div key={g.id}>
                <dt><code>{g.id}</code></dt>
                <dd>
                  up to {g.capacity}/s <Badge tone={tone}>{verdict}</Badge>
                  <span className={cx('traffic-sub')}>
                    lag {g.lag.toLocaleString('en-US')}
                    {g.idle > 0 && ` · ${g.idle} idle (only ${summary.partitions} partitions)`}
                    {g.crashed > 0 && ` · ${g.crashed} crashed`}
                    {g.slowest * 1000 > g.maxPollIntervalMs && ' · a full batch outlasts max.poll.interval'}
                  </span>
                </dd>
              </div>
            )
          })}
        </dl>
        {summary.groups.length === 0 && <p className={cx('hint')}>No consumer group reads this topic yet.</p>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Brokers
// ---------------------------------------------------------------------------

function BrokersTab({ cluster, topic, actions }) {
  return (
    <>
      <Needs cluster={cluster} topic={topic} needTopic={false} />
      <fieldset disabled={!cluster}>
        <legend className={cx('sr-only')}>Brokers</legend>
        <div className={cx('preset-card')}>
          <div>
            <div className={cx('label-row')}>
              <h3>Stop or start a broker</h3>
              <Tip about="broker failure" text="A stopped broker drops out of every ISR. Partitions it led get a new leader from the remaining in-sync replicas, or go offline if none is left." />
            </div>
            <ul className={cx('client-list')}>
              {(cluster?.brokers ?? []).map((b) => (
                <li key={b.id} className={cx(!b.up && 'card-down')}>
                  <span className={cx('client-name')}>Broker {b.id} <Badge tone={b.up ? 'b-written' : 'b-rejected'}>{b.up ? 'running' : 'stopped'}</Badge></span>
                  <span className={cx('client-actions')}>
                    <button type="button" className={cx('btn', 'small', b.up && 'danger')} onClick={() => (b.up ? actions.stopBroker(b.id) : actions.startBroker(b.id))}>
                      {b.up ? 'Stop' : 'Start'}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className={cx('preset-card')}>
          <div>
            <div className={cx('label-row')}>
              <h3>Preferred leader election</h3>
              <Tip about="preferred leader election" text="Moves leadership back to each partition's first replica, if it is running and in sync. Kafka does this on its own every few minutes." />
            </div>
          </div>
          <button type="button" className={cx('btn')} onClick={actions.electLeaders}>Elect preferred leaders</button>
        </div>
      </fieldset>
    </>
  )
}
