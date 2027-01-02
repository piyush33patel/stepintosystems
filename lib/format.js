// Number and time formats shared by the simulators.

export const fmtInt = (n) => Math.round(n).toLocaleString('en-US')

/** 75 -> "1 min 15 s". */
export function fmtDuration(seconds) {
  const s = Math.round(seconds)
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`
}
