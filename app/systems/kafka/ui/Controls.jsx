'use client'

// The operations panel, laid out like the Cosmos DB simulator's: tabs, then one card per thing you
// can act on. The Produce and Consume tabs list what is set up; adding and editing happen in dialogs. Produce and Consume work on the topic picked at the top of each tab; Run lets time pass.

import { useState } from 'react'
import FormDialog from '@/components/FormDialog'
import { Badge, ListHead, SettingsButton, Tabs, Tip, useFields } from '@/components/simulator/bits'
import * as K from '../engine/index.js'
import { cx } from './cx.js'

const toInt = (value) => Number.parseInt(value, 10)
const KEY_LABELS = { none: 'No key', fixed: 'One key', many: `Many keys (user-1 … user-${K.MANY_KEYS})` }
const ACKS_HELP = {
  all: 'Waits for every in-sync replica.',
  1: 'Waits for the leader only.',
  0: 'Does not wait for a reply.',
}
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

// ---------------------------------------------------------------------------
// Produce
// ---------------------------------------------------------------------------

function ProduceTab({ cluster, topic, actions }) {
  const [adding, setAdding] = useState(false)
  const producers = topic ? cluster.producers.filter((p) => p.topic === topic.name) : []
  return (
    <>
      <Needs cluster={cluster} topic={topic} />
      <fieldset disabled={!cluster || !topic}>
        <legend className={cx('sr-only')}>Producers</legend>
        <TopicPicker cluster={cluster} topic={topic} actions={actions} />
        <ListHead title="Producers" count={producers.length} addLabel="Add producer" onAdd={() => setAdding(true)} />
        {topic && producers.length === 0 && <p className={cx('list-empty')}>No producers send to <code>{topic.name}</code> yet.</p>}
        {producers.map((p) => <ProducerCard key={p.id} producer={p} actions={actions} />)}
      </fieldset>
      {adding && <AddProducer topic={topic} actions={actions} onClose={() => setAdding(false)} />}
    </>
  )
}

const producerSettings = (form) => ({ keyMode: form.keyMode, key: form.key.trim(), rate: toInt(form.rate) })

function ProducerFields({ form, field }) {
  return (
    <>
      <label>Key
        <select {...field('keyMode')}>
          {K.KEY_MODES.map((m) => <option key={m} value={m}>{KEY_LABELS[m]}</option>)}
        </select>
      </label>
      {form.keyMode === 'fixed' && <label>Key value <input type="text" autoComplete="off" required {...field('key')} /></label>}
      <label>Rate in runs (records per second)
        <input type="number" min={0} max={K.MAX_PRODUCER_RATE} required {...field('rate')} />
      </label>
    </>
  )
}

function AddProducer({ topic, actions, onClose }) {
  const [form, field] = useFields({ acks: K.DEFAULT_ACKS, keyMode: 'many', key: 'user-1', rate: String(K.DEFAULT_PRODUCER_RATE) })
  const onSubmit = () => actions.addProducer(form.acks, producerSettings(form))
  return (
    <FormDialog title="Add a producer" description={<>It sends records to <code>{topic.name}</code>.</>} submitLabel="Add producer" onSubmit={onSubmit} onClose={onClose}>
      <label>acks
        <select {...field('acks')}>
          {K.ACKS.map((a) => <option key={a} value={a}>{a}{a === K.DEFAULT_ACKS ? ' (default)' : ''}</option>)}
        </select>
        <small>{ACKS_HELP[form.acks]}</small>
      </label>
      <ProducerFields form={form} field={field} />
    </FormDialog>
  )
}

function EditProducer({ producer, actions, onClose }) {
  const [form, field] = useFields({ keyMode: producer.keyMode, key: producer.key, rate: String(producer.rate) })
  const onSubmit = () => actions.configureProducer(producer.id, producerSettings(form))
  return (
    <FormDialog
      title={`${producer.id} settings`}
      description={<>It sends to <code>{producer.topic}</code> with <code>acks={producer.acks}</code>. acks is set when a producer starts, so it can&apos;t be changed here.</>}
      submitLabel="Save" onSubmit={onSubmit} onClose={onClose}
    >
      <ProducerFields form={form} field={field} />
    </FormDialog>
  )
}

function ProducerCard({ producer, actions }) {
  const [count, setCount] = useState('10')
  const [editing, setEditing] = useState(false)
  const keys = { none: 'no key', fixed: `key ${producer.key}`, many: 'many keys' }[producer.keyMode]
  return (
    <div className={cx('preset-card', 'client-card', !producer.up && 'card-down')}>
      <div className={cx('client-head')}>
        <span className={cx('client-title')}>
          <h3>{producer.id}</h3>
          <SettingsButton about={producer.id} summary={`acks=${producer.acks} · ${keys} · ${producer.rate}/s`} onClick={() => setEditing(true)} />
        </span>
        <span className={cx('client-state')}>
          <Badge tone={producer.up ? 'b-written' : 'b-rejected'}>{producer.up ? 'running' : 'stopped'}</Badge>
          <button type="button" className={cx('btn', 'mini', producer.up && 'danger')} onClick={() => actions.setProducerUp(producer.id, !producer.up)}>
            {producer.up ? 'Crash' : 'Restart'}
          </button>
        </span>
      </div>
      <div className={cx('send-row')}>
        <button type="button" className={cx('btn', 'small', 'primary')} disabled={!producer.up}
          onClick={() => actions.produce(producer.id, { count: toInt(count), keyMode: producer.keyMode, key: producer.key.trim() })}>
          Send
        </button>
        <label><input type="number" min={1} max={K.MAX_BATCH} disabled={!producer.up} value={count} onChange={(e) => setCount(e.target.value)} /> records</label>
      </div>
      {editing && <EditProducer producer={producer} actions={actions} onClose={() => setEditing(false)} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Consume
// ---------------------------------------------------------------------------

function ConsumeTab({ cluster, topic, actions }) {
  const [adding, setAdding] = useState(false)
  const groups = topic ? cluster.groups.filter((g) => g.topic === topic.name) : []
  return (
    <>
      <Needs cluster={cluster} topic={topic} />
      <fieldset disabled={!cluster || !topic}>
        <legend className={cx('sr-only')}>Consumer groups</legend>
        <TopicPicker cluster={cluster} topic={topic} actions={actions} />
        <ListHead title="Consumer groups" count={groups.length} addLabel="Add group" onAdd={() => setAdding(true)} />
        {topic && groups.length === 0 && <p className={cx('list-empty')}>No group reads <code>{topic.name}</code> yet.</p>}
        {groups.map((g) => <GroupCard key={g.id} group={g} actions={actions} />)}
      </fieldset>
      {adding && <AddGroup cluster={cluster} topic={topic} actions={actions} onClose={() => setAdding(false)} />}
    </>
  )
}

function AddGroup({ cluster, topic, actions, onClose }) {
  const [form, field] = useFields({
    id: freeGroupName(cluster), strategy: 'range', offsetReset: 'earliest', interval: String(K.DEFAULT_MAX_POLL_INTERVAL_MS / 1000),
  })
  const onSubmit = () => actions.addGroup({
    id: form.id.trim(), strategy: form.strategy, offsetReset: form.offsetReset, maxPollIntervalMs: toInt(form.interval) * 1000,
  })
  return (
    <FormDialog
      title="Add a consumer group"
      description={<>Its consumers share the partitions of <code>{topic.name}</code>. Every group reads all the records, with its own offsets.</>}
      submitLabel="Add group" onSubmit={onSubmit} onClose={onClose}
    >
      <label>Group id <input type="text" autoComplete="off" required {...field('id')} /></label>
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
      <label>max.poll.interval (seconds)
        <input type="number" min={1} max={K.MAX_POLL_INTERVAL_MS / 1000} required {...field('interval')} />
      </label>
    </FormDialog>
  )
}

/** Adds a consumer to the group or, given one, edits its settings. */
function ConsumerDialog({ group, consumer, actions, onClose }) {
  const [form, field] = useFields({
    rate: String(consumer?.rate ?? K.DEFAULT_CONSUMER_RATE), maxPollRecords: String(consumer?.maxPollRecords ?? K.DEFAULT_MAX_POLL_RECORDS),
  })
  function onSubmit() {
    const settings = { rate: toInt(form.rate), maxPollRecords: toInt(form.maxPollRecords) }
    return consumer ? actions.configureConsumer(group.id, consumer.id, settings) : actions.addConsumer(group.id, settings)
  }
  const text = consumer
    ? { title: `${consumer.id} settings`, submitLabel: 'Save' }
    : { title: `Add a consumer to ${group.id}`, description: 'It joins the group, and the group rebalances.', submitLabel: 'Add consumer' }
  return (
    <FormDialog {...text} onSubmit={onSubmit} onClose={onClose}>
      <label>Rate (records per second) <input type="number" min={1} max={K.MAX_CONSUMER_RATE} required {...field('rate')} /></label>
      <label>max.poll.records
        <input type="number" min={1} max={K.MAX_POLL_RECORDS} required {...field('maxPollRecords')} />
        <small>The most records one poll returns.</small>
      </label>
    </FormDialog>
  )
}

function EditGroup({ group, actions, onClose }) {
  const [form, field] = useFields({ interval: String(group.maxPollIntervalMs / 1000) })
  const onSubmit = () => actions.configureGroup(group.id, { maxPollIntervalMs: toInt(form.interval) * 1000 })
  return (
    <FormDialog
      title={`${group.id} settings`}
      description={<>{K.STRATEGIES[group.strategy].label} assignment, <code>auto.offset.reset={group.offsetReset}</code>. Both are set when the group is added.</>}
      submitLabel="Save" onSubmit={onSubmit} onClose={onClose}
    >
      <label>max.poll.interval (seconds)
        <input type="number" min={1} max={K.MAX_POLL_INTERVAL_MS / 1000} required {...field('interval')} />
        <small>A consumer that takes longer than this between two polls is removed from the group.</small>
      </label>
    </FormDialog>
  )
}

function GroupCard({ group, actions }) {
  const [dialog, setDialog] = useState(null) // 'add' or 'edit'
  const close = () => setDialog(null)
  const crashed = group.consumers.some((c) => c.status === 'crashed')
  return (
    <div className={cx('preset-card', 'client-card')}>
      <div className={cx('client-head')}>
        <span className={cx('client-title')}>
          <h3>{group.id}</h3>
          <SettingsButton about={group.id} summary={`max.poll.interval ${group.maxPollIntervalMs / 1000} s · auto.offset.reset=${group.offsetReset}`} onClick={() => setDialog('edit')} />
        </span>
        <span className={cx('hint')}>{K.STRATEGIES[group.strategy].label} · gen {group.generation}</span>
      </div>
      {group.consumers.length === 0 ? (
        <p className={cx('hint')}>No consumers yet.</p>
      ) : (
        <ul className={cx('client-list')}>
          {group.consumers.map((c) => <ConsumerRow key={c.id} group={group} consumer={c} actions={actions} />)}
        </ul>
      )}
      <div className={cx('row')}>
        <button type="button" className={cx('btn', 'small', 'primary')} aria-haspopup="dialog" onClick={() => setDialog('add')}>Add consumer</button>
        <button type="button" className={cx('btn', 'small')} disabled={!group.consumers.some((c) => c.status === 'active')} onClick={() => actions.pollGroup(group.id)}>Poll all</button>
        {crashed && (
          <button type="button" className={cx('btn', 'small', 'danger')} onClick={() => actions.expireSessions(group.id)}>
            Session timeout ({K.SESSION_TIMEOUT_MS / 1000} s)
          </button>
        )}
      </div>
      {dialog === 'add' && <ConsumerDialog group={group} actions={actions} onClose={close} />}
      {dialog === 'edit' && <EditGroup group={group} actions={actions} onClose={close} />}
    </div>
  )
}

function ConsumerRow({ group, consumer: c, actions }) {
  const [editing, setEditing] = useState(false)
  const up = c.status === 'active'
  const parts = group.assignment[c.id] ?? []
  const batchSeconds = c.maxPollRecords / c.rate
  return (
    <li className={cx('consumer-row', !up && 'card-down')}>
      <span className={cx('client-title')}>
        <span className={cx('client-name')}>{c.id}</span>
        <SettingsButton about={c.id} summary={`${c.rate}/s · max.poll.records ${c.maxPollRecords}`} disabled={!up} onClick={() => setEditing(true)} />
      </span>
      <span className={cx('hint')}>{up ? (parts.length ? `reads p ${parts.join(', ')}` : 'idle') : 'crashed'}</span>
      <span className={cx('client-actions')}>
        <button type="button" className={cx('btn', 'small')} disabled={!up} onClick={() => actions.poll(group.id, c.id)}>Poll</button>
        <button type="button" className={cx('btn', 'mini', 'push')} disabled={!up} onClick={() => actions.leaveConsumer(group.id, c.id)}>Leave</button>
        <button type="button" className={cx('btn', 'mini', 'danger')} disabled={!up} onClick={() => actions.crashConsumer(group.id, c.id)}>Crash</button>
      </span>
      {up && batchSeconds * 1000 > group.maxPollIntervalMs && (
        <span className={cx('setting-warn')}>A full batch takes {K.fmtDuration(batchSeconds)}, longer than max.poll.interval: in a run this consumer will be removed from the group.</span>
      )}
      {editing && <ConsumerDialog group={group} consumer={c} actions={actions} onClose={() => setEditing(false)} />}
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
          <div className={cx('label-row')}>
            <h3>Let time pass</h3>
            <Tip about="runs" text="Producers send at their rate. Each consumer polls a batch (up to max.poll.records), takes batch ÷ rate seconds to process it, then polls again. Every topic and group runs, not only this one. You can change the rates on the Produce and Consume tabs between runs." />
          </div>
          <div className={cx('figure')}>
            <span>Cluster clock</span>
            <b>{cluster ? K.fmtDuration(cluster.clock) : '-'}</b>
          </div>
          <div className={cx('run-buttons')}>
            {K.RUN_DURATIONS.map((s) => (
              <button key={s} type="button" className={cx('btn', 'small', 'primary')} onClick={() => actions.run(s)}>Run {DURATION_LABEL[s]}</button>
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
      <h3>Traffic on <code>{topic.name}</code></h3>
      <div className={cx('figure')}>
        <span>Coming in</span>
        <b>{summary.inRate}/s</b>
        <small>from {summary.producers} running producer{summary.producers === 1 ? '' : 's'}</small>
      </div>
      {summary.groups.map((g) => <GroupTraffic key={g.id} group={g} summary={summary} />)}
      {summary.groups.length === 0 && <p className={cx('traffic-note')}>No consumer group reads this topic yet.</p>}
    </div>
  )
}

function GroupTraffic({ group: g, summary }) {
  const diff = g.capacity - summary.inRate
  const reading = g.capacity > 0
  const verdict = !reading ? 'not reading' : diff >= 0 ? 'keeps up' : `falls behind ${-diff}/s`
  const notes = [
    g.idle > 0 && `${g.idle} idle (only ${summary.partitions} partitions)`,
    g.crashed > 0 && `${g.crashed} crashed`,
    g.slowest * 1000 > g.maxPollIntervalMs && 'a full batch outlasts max.poll.interval',
  ].filter(Boolean)
  return (
    <section className={cx('traffic-group')} aria-label={`Group ${g.id}`}>
      <div className={cx('client-head')}>
        <h4>{g.id}</h4>
        <Badge tone={reading && diff >= 0 ? 'b-written' : 'b-rejected'}>{verdict}</Badge>
      </div>
      <div className={cx('figure-pair')}>
        <div className={cx('figure')}><span>Reads up to</span><b>{g.capacity}/s</b></div>
        <div className={cx('figure')}><span>Lag</span><b>{g.lag.toLocaleString('en-US')}</b></div>
      </div>
      {notes.length > 0 && <p className={cx('traffic-note')}>{notes.join(' · ')}</p>}
    </section>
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
                  <span className={cx('client-title')}>
                    <span className={cx('client-name')}>Broker {b.id}</span>
                    <Badge tone={b.up ? 'b-written' : 'b-rejected'}>{b.up ? 'running' : 'stopped'}</Badge>
                  </span>
                  <span className={cx('client-actions')}>
                    <button type="button" className={cx('btn', 'mini', b.up && 'danger')} onClick={() => (b.up ? actions.stopBroker(b.id) : actions.startBroker(b.id))}>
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
          <button type="button" className={cx('btn', 'small')} onClick={actions.electLeaders}>Elect preferred leaders</button>
        </div>
      </fieldset>
    </>
  )
}
