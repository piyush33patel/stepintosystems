// Hash slots: which of a cluster's 16384 slots a key belongs to, and how slots are shared out.

export const SLOTS = 16384
const encoder = new TextEncoder()

/** CRC16 (XMODEM), as in the cluster specification: "123456789" -> 0x31C3. */
export function crc16(text) {
  let crc = 0
  for (const byte of encoder.encode(text)) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff
  }
  return crc
}

/**
 * The part of a key that is hashed when it has a hash tag, or null. Only the text between the first
 * "{" and the first "}" after it counts, and only if it is not empty.
 */
export function hashTag(key) {
  const open = key.indexOf('{')
  if (open === -1) return null
  const close = key.indexOf('}', open + 1)
  return close === -1 || close === open + 1 ? null : key.slice(open + 1, close)
}

export const keySlot = (key) => crc16(hashTag(key) ?? key) % SLOTS

/** Splits the slots between `shards` masters the way redis-cli --cluster create does. Returns the owner of each slot. */
export function allocateSlots(shards) {
  const owners = new Array(SLOTS)
  const each = SLOTS / shards
  let first = 0
  let cursor = 0
  for (let s = 0; s < shards; s++) {
    const last = s === shards - 1 ? SLOTS - 1 : Math.round(cursor + each - 1)
    for (let i = first; i <= last; i++) owners[i] = s + 1
    first = last + 1
    cursor += each
  }
  return owners
}

/** Runs of slots with one owner, in order: [{ shard, from, to }]. */
export function slotRanges(owners) {
  const ranges = []
  for (let i = 0; i < owners.length; i++) {
    const last = ranges.at(-1)
    if (last && last.shard === owners[i]) last.to = i
    else ranges.push({ shard: owners[i], from: i, to: i })
  }
  return ranges
}

/**
 * Moves as few slots as possible so that every shard owns an equal share. Shards with too many give
 * up their lowest slots. Returns { owners, moves: [{ from, to, slots: [slot] }] }.
 */
export function rebalanceSlots(owners, shards) {
  const counts = new Map(shards.map((s) => [s, 0]))
  for (const s of owners) counts.set(s, counts.get(s) + 1)
  const base = Math.floor(SLOTS / shards.length)
  let extra = SLOTS % shards.length
  // The shards that own most keep the one-slot remainders, so no slot moves without need.
  const target = new Map([...shards].sort((a, b) => counts.get(b) - counts.get(a)).map((s) => [s, base + (extra-- > 0 ? 1 : 0)]))
  const next = owners.slice()
  const moves = []
  const receivers = shards.filter((s) => counts.get(s) < target.get(s))
  for (let slot = 0; slot < SLOTS && receivers.length; slot++) {
    const from = owners[slot]
    if (counts.get(from) <= target.get(from)) continue
    const to = receivers[0]
    next[slot] = to
    counts.set(from, counts.get(from) - 1)
    counts.set(to, counts.get(to) + 1)
    const move = moves.find((m) => m.from === from && m.to === to)
    if (move) move.slots.push(slot)
    else moves.push({ from, to, slots: [slot] })
    if (counts.get(to) === target.get(to)) receivers.shift()
  }
  return { owners: next, moves }
}
