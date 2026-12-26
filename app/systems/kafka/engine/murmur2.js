// The hash Kafka's default partitioner uses for keyed records: murmur2 over the key's bytes
// (Utils.murmur2), made positive and taken modulo the partition count.

const encoder = new TextEncoder()

/** Kafka's murmur2, returned as a signed 32-bit integer like Java's int. */
export function murmur2(text) {
  const data = encoder.encode(text)
  const length = data.length
  const m = 0x5bd1e995
  const r = 24
  let h = (0x9747b28c ^ length) | 0
  const length4 = length >> 2

  for (let i = 0; i < length4; i++) {
    const i4 = i * 4
    let k = data[i4] | (data[i4 + 1] << 8) | (data[i4 + 2] << 16) | (data[i4 + 3] << 24)
    k = Math.imul(k, m)
    k ^= k >>> r
    k = Math.imul(k, m)
    h = Math.imul(h, m)
    h ^= k
  }

  const tail = length & ~3
  switch (length % 4) {
    case 3: h ^= data[tail + 2] << 16 // falls through
    case 2: h ^= data[tail + 1] << 8 // falls through
    case 1:
      h ^= data[tail]
      h = Math.imul(h, m)
  }

  h ^= h >>> 13
  h = Math.imul(h, m)
  h ^= h >>> 15
  return h | 0
}

/** Utils.toPositive: clears the sign bit, so the result is never negative. */
export const toPositive = (n) => n & 0x7fffffff

/** The partition a keyed record goes to: toPositive(murmur2(key)) % partitions. */
export const partitionForKey = (key, partitions) => toPositive(murmur2(key)) % partitions
