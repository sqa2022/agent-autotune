// Convert a duration like "45s" or "2m" to milliseconds.
export default function duration(value) {
  const match = /^(\d+)(s|m|h)$/.exec(value)
  if (!match) return null
  return Number(match[1]) * { s: 1000, m: 60000, h: 3600000 }[match[2]]
}
