/** Groups of markets the heatmap and the screener choose between. */
export const BOARDS: { key: string; label: string }[] = [
  { key: 'us', label: 'US stocks' }, { key: 'idx', label: 'IDX' }, { key: 'crypto', label: 'Crypto' },
  { key: 'hk', label: 'Hong Kong' }, { key: 'cn', label: 'China' }, { key: 'jp', label: 'Japan' },
  { key: 'in', label: 'India' }, { key: 'uk', label: 'UK' }, { key: 'de', label: 'Germany' },
]

export interface HeatItem {
  id: string
  code: string
  name: string
  sector: string | null
  price: number | null
  change_pct: number | null
  cap: number | null
  value_traded: number | null
  volume: number | null
  pe: number | null
  pb: number | null
  ytd_pct: number | null
}

export interface HeatBoard {
  board: string
  ts: number
  source: string
  items: HeatItem[]
}

export interface Tile<T> {
  x: number
  y: number
  w: number
  h: number
  item: T
}

/** Squarified treemap: rows are filled while that keeps their tiles nearer
 *  to square (Bruls, Huizing and van Wijk). `items` largest first. */
export function treemap<T>(items: T[], size: (t: T) => number, x: number, y: number, w: number, h: number): Tile<T>[] {
  const out: Tile<T>[] = []
  const list = items.filter((i) => size(i) > 0)
  let total = list.reduce((s, i) => s + size(i), 0)
  let i = 0
  while (i < list.length && w > 0 && h > 0 && total > 0) {
    const side = Math.min(w, h)
    const k = (w * h) / total // area of one unit
    const worst = (sum: number, hi: number, lo: number) => {
      const s2 = (sum * k) ** 2
      const l2 = side * side
      return Math.max((l2 * hi * k) / s2, s2 / (l2 * lo * k))
    }
    let sum = size(list[i])
    const hi = sum
    let n = 1
    while (i + n < list.length) {
      const next = size(list[i + n])
      if (worst(sum + next, hi, next) > worst(sum, hi, size(list[i + n - 1]))) break
      sum += next
      n++
    }
    const thick = (sum * k) / side
    let at = 0
    for (let j = i; j < i + n; j++) {
      const len = (size(list[j]) * k) / thick
      out.push(w <= h ? { x: x + at, y, w: len, h: thick, item: list[j] } : { x, y: y + at, w: thick, h: len, item: list[j] })
      at += len
    }
    if (w <= h) { y += thick; h -= thick } else { x += thick; w -= thick }
    total -= sum
    i += n
  }
  return out
}
