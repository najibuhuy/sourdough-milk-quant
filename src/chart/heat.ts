// The book's picture is ported, by way of OpenBar's heatmap.go (MIT, (c) 2026
// margbug01), from https://github.com/zadescoxp/order-flow-screener
// (Apache-2.0, commit d65197f), lib/render/liquidityHeatmap.ts. Rewritten and
// changed.
import type { BookCol } from './live'

/** Pictures of price against time drawn behind the candles: a pixel a cell,
 *  stretched to where the chart has them. */

/** Where a picture goes: `x` of a time and `y` of a price, in px. */
export interface Place {
  x: (t: number) => number
  y: (p: number) => number
  w: number
  top: number
  h: number
  log: boolean
}

type Stop = [at: number, r: number, g: number, b: number, a: number]

// by lightness: thin depth a faint haze, only walls stand out
const DARK: Stop[] = [[0, 20, 24, 34, 0], [0.1, 30, 38, 58, 0.28], [0.35, 46, 70, 112, 0.5], [0.65, 92, 134, 190, 0.72], [0.88, 180, 210, 240, 0.9], [1, 246, 250, 255, 1]]
const LIGHT: Stop[] = [[0, 220, 228, 240, 0], [0.1, 196, 210, 232, 0.3], [0.35, 140, 168, 214, 0.5], [0.65, 70, 108, 170, 0.7], [0.88, 32, 58, 110, 0.88], [1, 14, 26, 56, 1]]

/** 256 colours along a ramp, RGBA bytes. */
export function rampOf(stops: Stop[], strength = 1): Uint8ClampedArray {
  const out = new Uint8ClampedArray(1024)
  for (let i = 0; i < 256; i++) {
    const t = i / 255
    let k = 1
    while (k < stops.length - 1 && stops[k][0] < t) k++
    const [a, b] = [stops[k - 1], stops[k]]
    const f = (t - a[0]) / (b[0] - a[0])
    for (let j = 0; j < 3; j++) out[i * 4 + j] = a[j + 1] + (b[j + 1] - a[j + 1]) * f
    out[i * 4 + 3] = (a[4] + (b[4] - a[4]) * f) * 255 * strength
  }
  return out
}

/** Stretches a picture over its prices and times. On a log scale in slices,
 *  as its rows are not all as high. */
function stretch(c: CanvasRenderingContext2D, img: HTMLCanvasElement, at: Place, x0: number, x1: number, lo: number, hi: number) {
  if (x1 < 0 || x0 > at.w || x1 - x0 <= 0) return
  const n = at.log ? 12 : 1
  for (let k = 0; k < n; k++) {
    const y0 = at.y(hi - ((hi - lo) * k) / n)
    const y1 = at.y(hi - ((hi - lo) * (k + 1)) / n)
    if (y1 < at.top || y0 > at.top + at.h || y1 === y0) continue
    c.drawImage(img, 0, (img.height * k) / n, img.width, img.height / n, x0, y0, x1 - x0, y1 - y0)
  }
}

const TILE = 120 // seconds a tile
const MOST_ROWS = 4000

/** What most rows of the newest columns rest under: where colours end. */
export function wallSize(cols: BookCol[]): number {
  const near = cols.slice(-300)
  const every = Math.max(1, Math.floor(near.length / 60))
  const vals: number[] = []
  for (let i = near.length - 1; i >= 0; i -= every) for (const q of near[i].qty) if (q > 0) vals.push(q)
  if (vals.length === 0) return 1
  vals.sort((a, b) => a - b)
  return vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.97))]
}

export class BookHeat {
  private tiles = new Map<number, HTMLCanvasElement>()
  private made = ''
  private lo = 0
  private hi = 0
  private scale = 0
  private newest = 0
  private checked = 0
  private ramp = rampOf(DARK)

  paint(c: CanvasRenderingContext2D, market: string, cols: BookCol[], step: number, at: Place, dark: boolean) {
    if (cols.length === 0 || !step) return
    this.fit(cols, `${market}|${step}|${dark}`, dark)
    const by = new Map<number, BookCol[]>()
    const from = Math.floor(cols[0].t / 1000 / TILE)
    const to = Math.floor(this.newest / 1000 / TILE)
    c.save()
    c.imageSmoothingEnabled = false
    for (let k = from; k <= to; k++) {
      const [x0, x1] = [at.x(k * TILE * 1000), at.x((k + 1) * TILE * 1000)]
      if (x1 < 0 || x0 > at.w) continue
      let img = this.tiles.get(k)
      if (!img) {
        if (by.size === 0) {
          for (const col of cols) {
            const g = Math.floor(col.t / 1000 / TILE)
            const list = by.get(g)
            if (list) list.push(col)
            else by.set(g, [col])
          }
        }
        img = this.draw(k, by.get(k) ?? [])
        this.tiles.set(k, img)
      }
      stretch(c, img, at, x0, Math.max(x1, x0 + 1), (this.lo - 0.5) * step, (this.hi + 0.5) * step)
    }
    c.restore()
  }

  /** Lets go of tiles that changed: the newest, or all when the rows or the
   *  scale no longer fit. */
  private fit(cols: BookCol[], key: string, dark: boolean) {
    const last = cols[cols.length - 1]
    const fresh = cols.filter((c) => c.t > this.newest)
    let again = this.made !== key
    for (const c of fresh) if (c.rows.length && (c.rows[0] < this.lo || c.rows[c.rows.length - 1] > this.hi)) again = true
    this.checked += fresh.length
    if (!again && this.checked >= 30) {
      this.checked = 0
      again = Math.abs(wallSize(cols) - this.scale) / this.scale > 0.35
    }
    if (again) {
      let [lo, hi] = [Infinity, -Infinity]
      for (const c of cols) if (c.rows.length) [lo, hi] = [Math.min(lo, c.rows[0]), Math.max(hi, c.rows[c.rows.length - 1])]
      if (lo > hi) [lo, hi] = [0, 0]
      const more = Math.max(20, Math.ceil((hi - lo) * 0.25))
      ;[lo, hi] = [lo - more, hi + more]
      if (hi - lo + 1 > MOST_ROWS && last.rows.length) {
        // the price went far: the rows about where it is
        const mid = last.rows[last.rows.length >> 1]
        ;[lo, hi] = [mid - MOST_ROWS / 2, mid + MOST_ROWS / 2 - 1]
      }
      this.lo = lo
      this.hi = hi
      this.scale = wallSize(cols)
      this.checked = 0
      this.ramp = rampOf(dark ? DARK : LIGHT, 0.72)
      this.made = key
      this.tiles.clear()
    } else {
      for (const c of fresh) this.tiles.delete(Math.floor(c.t / 1000 / TILE))
    }
    const oldest = Math.floor(cols[0].t / 1000 / TILE)
    for (const k of this.tiles.keys()) if (k < oldest) this.tiles.delete(k)
    this.newest = last.t
  }

  private draw(k: number, cols: BookCol[]): HTMLCanvasElement {
    const img = document.createElement('canvas')
    img.width = TILE
    img.height = this.hi - this.lo + 1
    const c = img.getContext('2d')
    if (!c) return img
    const px = c.createImageData(img.width, img.height)
    cols.forEach((col, n) => {
      const x = Math.floor(col.t / 1000) - k * TILE
      // a second or two without a message is no hole in the book
      const next = cols[n + 1]
      const wide = next ? Math.min(3, Math.floor(next.t / 1000) - Math.floor(col.t / 1000)) : 1
      col.rows.forEach((row, i) => {
        const y = this.hi - row
        if (y < 0 || y >= img.height) return
        const level = Math.round(Math.min(1, col.qty[i] / this.scale) ** 0.85 * 255) * 4
        for (let w = 0; w < wide && x + w < TILE; w++) {
          const o = (y * TILE + x + w) * 4
          for (let j = 0; j < 4; j++) px.data[o + j] = this.ramp[level + j]
        }
      })
    })
    c.putImageData(px, 0, 0)
    return img
  }
}

// ------------------------------------------------------- liquidation map

export interface LiqMap {
  period: number
  times: number[]
  lo: number
  hi: number
  bins: number
  levels: string
  above: { price: number; notional: number } | null
  below: { price: number; notional: number } | null
}

const VIOLET_AMBER: Stop[] = [[0, 94, 53, 177, 0.05], [1, 255, 202, 40, 0.3]]
const pictures = new WeakMap<LiqMap, HTMLCanvasElement>()

function pictureOf(m: LiqMap): HTMLCanvasElement {
  let img = pictures.get(m)
  if (img) return img
  img = document.createElement('canvas')
  img.width = m.times.length
  img.height = m.bins
  const c = img.getContext('2d')
  const cells = atob(m.levels)
  if (c && cells.length >= img.width * img.height) {
    const px = c.createImageData(img.width, img.height)
    const ramp = rampOf(VIOLET_AMBER)
    for (let i = 0; i < img.width * img.height; i++) {
      const v = cells.charCodeAt(i)
      if (v === 0) continue
      const x = Math.floor(i / m.bins)
      const o = ((m.bins - 1 - (i % m.bins)) * img.width + x) * 4
      const level = Math.min(255, Math.round((v / 16) * 255)) * 4
      for (let j = 0; j < 4; j++) px.data[o + j] = ramp[level + j]
    }
    c.putImageData(px, 0, 0)
  }
  pictures.set(m, img)
  return img
}

/** Where open positions would be liquidated, by the model. Its newest column
 *  goes on to the chart's right edge. */
export function paintLiqMap(c: CanvasRenderingContext2D, m: LiqMap, at: Place) {
  const n = m.times.length
  if (n === 0) return
  const img = pictureOf(m)
  c.save()
  c.imageSmoothingEnabled = false
  const end = at.x(m.times[n - 1] + m.period)
  stretch(c, img, at, at.x(m.times[0]), end, m.lo, m.hi)
  if (end < at.w) {
    const last = document.createElement('canvas')
    last.width = 1
    last.height = m.bins
    last.getContext('2d')?.drawImage(img, n - 1, 0, 1, m.bins, 0, 0, 1, m.bins)
    stretch(c, last, at, end, at.w, m.lo, m.hi)
  }
  c.restore()
}
