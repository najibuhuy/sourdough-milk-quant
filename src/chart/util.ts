let counter = 0
/** Short id, unique within the workspace. */
export const uid = () => `${Date.now().toString(36)}${(counter++ % 1296).toString(36).padStart(2, '0')}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** A price with the market's decimals and thousands separators. */
export function fmtDec(v: number, decimals: number): string {
  if (!Number.isFinite(v)) return '—'
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

export function fmtShort(v: number): string {
  if (!Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return `${(v / 1e12).toFixed(2)}T`
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`
  if (a >= 100) return v.toFixed(0)
  return a >= 1 || a === 0 ? v.toFixed(2) : v.toPrecision(3)
}

/** Decimals that tell apart the numbers of a range this wide. */
export function decimalsFor(span: number): number {
  if (!(span > 0)) return 2
  return clamp(2 - Math.floor(Math.log10(span)), 0, 10)
}

/** `color` with its opacity set; takes #rgb, #rrggbb, #rrggbbaa, rgb(), rgba(). */
export function alpha(color: string, a: number): string {
  if (color.startsWith('#')) {
    let h = color.slice(1)
    if (h.length === 3) h = [...h].map((c) => c + c).join('')
    const n = parseInt(h.slice(0, 6), 16)
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
  }
  const m = /rgba?\(([^)]+)\)/.exec(color)
  if (!m) return color
  const [r, g, b] = m[1].split(/[ ,/]+/)
  return `rgba(${r},${g},${b},${a})`
}

export function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
