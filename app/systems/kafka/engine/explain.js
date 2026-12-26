// Turns cluster results into plain-English steps, notes and tables for the "What just happened"
// panel. Pure functions; `backticks` in text are rendered as <code> by the UI.
// A view is { title, steps: [text], notes?: [{ level: 'info' | 'warn', text }], tables?: [table] },
// the same shape the Cosmos DB simulator uses. table = { caption, columns, rows, rowClasses? }.

import { partitionName } from './cluster.js'

export const code = (v) => '`' + String(v).replace(/`/g, "'") + '`'
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
export const bName = (id) => (id === null ? 'none' : `broker ${id}`)
export const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

export function explainError(title, message) {
  return { title, steps: [], notes: [{ level: 'warn', text: message }] }
}

export function explainCreateCluster(cluster) {
  const n = cluster.brokers.length
  return {
    title: `Cluster started with ${plural(n, 'broker')}`,
    steps: [
      `A Kafka cluster is a group of servers called brokers. This one has ${plural(n, 'broker')}, numbered ${list(cluster.brokers.map((b) => String(b.id)))}.`,
      'Brokers store the data and serve producers and consumers. They hold nothing yet: data lives in topics, so create one.',
      n === 1
        ? 'With one broker, every topic must use replication factor 1, and losing that broker loses everything.'
        : `The most copies any partition can have is ${n}, one per broker.`,
    ],
  }
}

export function explainCreateTopic(topic) {
  const rf = topic.replicationFactor
  const p0 = topic.partitions[0]
  const steps = [
    `Topic ${code(topic.name)} is split into ${plural(topic.partitions.length, 'partition')}, numbered from 0. Each partition is an ordered log that lives on brokers, not on the topic as a whole.`,
    `Replication factor ${rf} means every partition is stored ${rf === 1 ? 'once, with no copies' : `${rf} times, on ${rf} different brokers`}.`,
  ]
  if (rf > 1) {
    steps.push(
      `For each partition one replica is the leader, which handles writes (and, by default, reads), and the other ${plural(rf - 1, 'replica')} ${rf === 2 ? 'is a follower that copies' : 'are followers that copy'} from it. ${code(partitionName(topic.name, p0.id))} is led by ${bName(p0.leader)} and followed by ${list(p0.replicas.slice(1).map(bName))}.`,
    )
  }
  const leaders = new Set(topic.partitions.map((p) => p.leader))
  if (leaders.size > 1) {
    steps.push(`Leaders rotate across brokers (partition 0 on broker ${p0.leader}, partition 1 on the next, and so on), so no single broker takes all the traffic.`)
  }
  steps.push(
    `${code(`min.insync.replicas=${topic.minIsr}`)}: a producer using ${code('acks=all')} is only acknowledged while at least ${plural(topic.minIsr, 'replica')} of a partition ${topic.minIsr === 1 ? 'is' : 'are'} in sync.`,
  )
  return {
    title: `Created ${code(topic.name)}: ${plural(topic.partitions.length, 'partition')} × RF ${rf}`,
    steps,
    notes: [{ level: 'info', text: 'Next, add a producer and a consumer group for this topic in the panel on the left.' }],
    tables: [{
      caption: 'Replica placement',
      columns: ['Partition', 'Leader', 'Replicas'],
      rows: topic.partitions.map((p) => [partitionName(topic.name, p.id), bName(p.leader), p.replicas.join(', ')]),
    }],
  }
}

// ---------------------------------------------------------------------------
// Brokers going down and coming back
// ---------------------------------------------------------------------------

function changeRows(changes) {
  return {
    caption: 'Partitions affected',
    columns: ['Partition', 'Leader', 'ISR'],
    rows: changes.map((c) => [
      partitionName(c.topic, c.partition),
      c.leaderBefore === c.leaderAfter ? bName(c.leaderAfter) : `${bName(c.leaderBefore)} → ${bName(c.leaderAfter)}`,
      c.leaderAfter === null ? `${c.isrAfter.join(', ')} (down)` : `${c.isrBefore.join(', ')} → ${c.isrAfter.join(', ')}`,
    ]),
    rowClasses: changes.map((c) => {
      if (c.leaderAfter === null) return 'row-bad'
      if (c.leaderBefore !== c.leaderAfter) return 'row-new'
      return c.isrAfter.length < c.minIsr ? 'row-warn' : undefined
    }),
  }
}

export function explainStopBroker(result) {
  const { broker, changes } = result
  const offline = changes.filter((c) => c.leaderAfter === null)
  const elected = changes.filter((c) => c.leaderBefore === broker && c.leaderAfter !== null)
  const belowMin = changes.filter((c) => c.leaderAfter !== null && c.isrAfter.length < c.minIsr)
  const steps = [`Broker ${broker} stops. The controller notices it is gone and removes its replicas from the in-sync replica set (ISR) of every partition it held.`]
  if (!changes.length) steps.push(`Broker ${broker} held no in-sync replicas, so no partition is affected.`)
  if (elected.length) {
    steps.push(`Broker ${broker} led ${plural(elected.length, 'partition')}. For each, the controller made the next in-sync replica the leader: ${list(elected.map((c) => `${code(partitionName(c.topic, c.partition))} → ${bName(c.leaderAfter)}`))}. Producers and consumers find the new leader and carry on from the same offsets.`)
  }
  const followers = changes.length - elected.length - offline.length
  if (followers > 0) steps.push(`On ${plural(followers, 'other partition')} broker ${broker} was only a follower: the leader keeps serving, with one copy fewer.`)
  if (offline.length) {
    steps.push(`${plural(offline.length, 'partition has', 'partitions have')} no in-sync replica left and ${offline.length === 1 ? 'is' : 'are'} now offline: ${list(offline.map((c) => code(partitionName(c.topic, c.partition))))}. Nobody can write to or read from ${offline.length === 1 ? 'it' : 'them'} until broker ${broker} returns.`)
  }
  const notes = []
  if (offline.length) {
    notes.push({ level: 'warn', text: 'Kafka will not make an out-of-sync replica leader (`unclean.leader.election.enable=false` by default), because it may be missing acknowledged records. It waits for the last in-sync replica instead.' })
  }
  if (belowMin.length) {
    notes.push({ level: 'warn', text: `${plural(belowMin.length, 'partition is', 'partitions are')} now below ${code('min.insync.replicas')}. Producers with ${code('acks=all')} will be refused there; ${code('acks=1')} and ${code('acks=0')} still write, with fewer copies.` })
  }
  return { title: `Broker ${broker} stopped`, steps, notes, tables: changes.length ? [changeRows(changes)] : [] }
}

export function explainStartBroker(result) {
  const { broker, changes } = result
  const back = changes.filter((c) => c.leaderBefore === null)
  const rejoined = changes.filter((c) => c.leaderBefore !== null)
  const steps = [`Broker ${broker} starts again and registers with the controller.`]
  if (rejoined.length) {
    steps.push(`Its replicas fetch the records they missed from each leader and rejoin the ISR on ${plural(rejoined.length, 'partition')}.`)
    steps.push(`Leadership does not move back straight away, so broker ${broker} leads nothing it did not lead before. Use Elect preferred leaders to hand partitions back to their first replica.`)
  }
  if (back.length) {
    steps.push(`Broker ${broker} was the last in-sync replica of ${list(back.map((c) => code(partitionName(c.topic, c.partition))))}, so it becomes the leader and ${back.length === 1 ? 'that partition is' : 'those partitions are'} online again.`)
  }
  if (!changes.length) steps.push('None of its replicas changed state.')
  return {
    title: `Broker ${broker} started`,
    steps,
    notes: [{ level: 'info', text: 'In real Kafka catching up takes time, and a replica only rejoins the ISR once it has copied everything. The simulator does it instantly.' }],
    tables: changes.length ? [changeRows(changes)] : [],
  }
}

export function explainElection(result) {
  const { changes } = result
  return {
    title: changes.length ? `Preferred leaders elected on ${plural(changes.length, 'partition')}` : 'Every partition is already led by its preferred leader',
    steps: [
      'Each partition\'s preferred leader is its first replica. Leadership moves away from it when a broker fails and does not come back at once when the broker returns.',
      changes.length
        ? 'Where the preferred leader is running and in sync, it takes leadership back, so leaders are spread across brokers again.'
        : 'Nothing to move: every partition is led by its first replica, or that replica is down or out of sync.',
    ],
    notes: [{ level: 'info', text: 'Kafka runs this on its own (`auto.leader.rebalance.enable`, on by default), checking every few minutes. Here it runs when you click.' }],
    tables: changes.length ? [changeRows(changes)] : [],
  }
}
