/** Small seeded generator (mulberry32): the same seed gives the same faults and the same jitter. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000
  }
}

/** `count` different numbers below `total`, in ascending order. */
export function pickSeqs(seed: number, count: number, total: number): number[] {
  const random = seededRandom(seed)
  const free = Array.from({ length: total }, (_, seq) => seq)
  const picked: number[] = []
  while (picked.length < count && free.length > 0) {
    picked.push(...free.splice(Math.floor(random() * free.length), 1))
  }
  return picked.sort((a, b) => a - b)
}
