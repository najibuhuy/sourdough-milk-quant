import type {
  Color, FillSeries, HlineDef, PineDrawings, PlotCandleSeries, PlotDef, PlotSeries, RunResult, Script, ShapeSeries,
} from '../pine/types'

/** What of a script's results goes where: a script with a pane of its own may
 *  still draw some of it over the candles (Pine's force_overlay). */

/** A plot as this run's inputs have it; PlotDef only knows the defaults'. */
export const plotAs = (d: PlotDef, s: PlotSeries | undefined): PlotDef =>
  s && (s.offset !== undefined || s.width !== undefined || s.visible !== undefined)
    ? { ...d, offset: s.offset ?? d.offset, width: s.width ?? d.width, visible: s.visible ?? d.visible }
    : d

export interface Placed {
  /** every plot of the script, also those drawn elsewhere: a fill may use one */
  defs: PlotDef[]
  plots: { def: PlotDef; s: PlotSeries }[]
  shapes: ShapeSeries[]
  hlines: HlineDef[]
  fills: FillSeries[]
  candles: PlotCandleSeries[]
  bg: Color[][]
  drawings: PineDrawings
}

const KINDS = ['lines', 'labels', 'boxes', 'polylines', 'tables'] as const

const reachesOver = (script: Script, res: RunResult) =>
  !!res.bgcolorOverlay ||
  [script.plots, res.shapes, res.candles, ...KINDS.map((k) => res.drawings[k])].some((l: { overlay?: boolean }[]) => l.some((x) => x.overlay))

/** What to draw over the candles (`main`) or in the script's own pane; null
 *  when it has nothing there. */
export function placed(script: Script, res: RunResult, main: boolean): Placed | null {
  const all = script.overlay
  if (all ? !main : main && !reachesOver(script, res)) return null
  const here = (x: { overlay?: boolean } | undefined) => all || !!x?.overlay === main
  const defs = script.plots.map((d, k) => plotAs(d, res.plots[k]))
  const d = res.drawings
  return {
    defs,
    plots: defs.flatMap((def, k) => (res.plots[k] && here(def) ? [{ def, s: res.plots[k] }] : [])),
    shapes: res.shapes.filter(here),
    hlines: all || !main ? res.hlines : [],
    // a fill goes with its plots, and one between levels stays with them
    fills: res.fills.filter((f) => here(defs.find((q) => q.id === f.a))),
    candles: res.candles.filter(here),
    bg: [all || !main ? res.bgcolor : undefined, main ? res.bgcolorOverlay : undefined].filter((x) => x !== undefined),
    drawings: all ? d : {
      lines: d.lines.filter(here), labels: d.labels.filter(here), boxes: d.boxes.filter(here),
      fills: d.fills.filter((f) => here(f.a)), polylines: d.polylines.filter(here), tables: d.tables.filter(here),
    },
  }
}
