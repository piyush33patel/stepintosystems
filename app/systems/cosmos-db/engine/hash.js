// Hashing helpers.
// Cosmos DB hashes the partition key value to pick a physical partition. Real Cosmos uses its own
// hash over an "effective partition key"; this uses MurmurHash3 x86 32-bit, which shows the same
// idea with numbers that are easy to read. Hash ranges here will not match a real account.

export const HASH_SPACE = 2 ** 32
const encoder = new TextEncoder()

function scramble(k) {
  k = Math.imul(k, 0xcc9e2d51)
  k = (k << 15) | (k >>> 17)
  return Math.imul(k, 0x1b873593)
}

export function murmur3(text, seed = 0) {
  const bytes = encoder.encode(String(text))
  const tailStart = bytes.length & ~3
  let h = seed >>> 0

  for (let i = 0; i < tailStart; i += 4) {
    const k = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)
    h ^= scramble(k)
    h = (h << 13) | (h >>> 19)
    h = (Math.imul(h, 5) + 0xe6546b64) | 0
  }

  let k = 0
  const tailLength = bytes.length & 3
  if (tailLength === 3) k ^= bytes[tailStart + 2] << 16
  if (tailLength >= 2) k ^= bytes[tailStart + 1] << 8
  if (tailLength >= 1) {
    k ^= bytes[tailStart]
    h ^= scramble(k)
  }

  h ^= bytes.length
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** 8-digit upper-case hex, e.g. 0x9C3A11F2. Values >= 2^32 are clamped (range ends are exclusive). */
export function toHex(value) {
  const clamped = Math.min(value, HASH_SPACE - 1)
  return '0x' + clamped.toString(16).toUpperCase().padStart(8, '0')
}

/** Position of a hash along the hash space, 0-100. */
export function hashPercent(value) {
  return (value / HASH_SPACE) * 100
}
