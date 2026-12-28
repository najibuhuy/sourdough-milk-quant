// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The declarations: indicator, the inputs, what a script plots, and the
// built-in variables and constants.

import type { CallX, Expr, FuncS } from './ast'
import type { Compiler } from './compile'
import {
  defaultObjects, given, isNaX, kFloat, kHline, konstX, kPlot, kStr, LocAboveBar, missing, naRef, noMachine, numX, objRef, ShapeArrowUp, ShapeChar,
  ShapeXCross, Sources, strX, StyleArea, StyleAreaBr, StyleBars, StyleCandles, StyleCircles, StyleColumns, StyleCross, StyleHistogram, StyleLine,
  StyleLineBr, StyleStep, StyleStepBr, StyleStepDiamond, textX, voidX,
  type Act, type Cx, type Input, type Machine, type NumFn, type Scope, type Shape,
} from './core'
import { colors, defaultHlineColor, defaultPlotColor, LineDashed, LineDotted, LineSolid } from './consts'
import { bad } from './err'
import type { Token } from './lex'
import { alphaOf, clamp, nan, round, toInt, truth } from './num'
import { bindArgs, ObjArgs, rawArgs } from './obj'
import { parse } from './parse'
import { builtinFuncs, builtinVars, need, type Bfn } from './registry'
import { barX, sourceHist, sourceIdx, sourceValue, trueRange } from './source'
import { cumOf, vwapOf } from './ta'
import type { InputKind } from './types'
import { dayMs, timePart, timeParts, Zone } from './zone'

// ---------------------------------------------------------------- fixed arguments

/** The number a is known to be as the script compiles, def when not given. */
export function fixedNum(a: Cx, def: number, what: string): number {
  if (!given(a)) return def
  if (a.k !== kFloat || !a.konst) bad(a.tok, `${what} must be a fixed number`)
  return a.kv
}

/** The text a is known to be as the script compiles, def when not given. */
export function fixedText(a: Cx, def: string, what: string): string {
  if (!given(a) || isNaX(a)) return def
  if (a.k !== kStr || !a.konst) bad(a.tok, `${what} must be fixed text`)
  return a.ks
}

/** a, which must be a number when given, or def. */
function numOr(a: Cx, def: number, what: string): Cx {
  if (!given(a)) return konstX(def)
  if (a.k !== kFloat) bad(a.tok, `${what} must be a number`)
  return a
}

// ---------------------------------------------------------------- where an item shows

const displayAll = 31
/** The bit of display that shows an item on its pane. */
export const displayPane = 4

/** Reads the display and show_last arguments of the item key ('plot:0'):
 *  hidden when display is fixed and leaves out the pane, and atStart, which
 *  the item calls on the first bar to note where the inputs show it
 *  (display = show ? display.all : display.none), and the newest bars it is
 *  drawn on. */
function drawArgs(key: string, disp: Cx, last: Cx): { hidden: boolean; atStart: Act } {
  const mask = numOr(disp, displayAll, 'display').f
  const bars = numOr(last, nan, 'show_last').f
  const hidden = given(disp) && disp.konst && (toInt(disp.kv) & displayPane) === 0
  return {
    hidden,
    atStart(m) {
      const d = mask(m)
      if (d === d && (d & displayAll) !== displayAll) m.display.set(key, d)
      else m.display.delete(key)
      const n = bars(m)
      if (n >= 1) m.showLast.set(key, Math.trunc(n))
      else m.showLast.delete(key)
    },
  }
}

// ---------------------------------------------------------------- indicator()

const maxObjects = 500
const maxPolylines = 100

/** Reads what indicator() and strategy() have in common. */
export function declareScript(c: Compiler, x: CallX, get: (name: string) => Cx) {
  const { s } = c
  if (s.declared) bad(x.t, `${x.fn} can only be written once`)
  const title = fixedText(get('title'), '', `${x.fn}'s title`)
  if (title === '') bad(x.t, `${x.fn}'s first argument must be its name, as in ${x.fn}("My ${x.fn}")`)
  s.title = title
  s.short = fixedText(get('shorttitle'), '', `${x.fn}'s shorttitle`)
  s.overlay = truth(fixedNum(get('overlay'), 0, `${x.fn}'s overlay`))
  const format = fixedText(get('format'), 'inherit', `${x.fn}'s format`)
  s.format = format === 'mintick' ? 'price' : format
  const precision = fixedNum(get('precision'), -1, `${x.fn}'s precision`)
  if (precision >= 0) s.precision = Math.min(Math.trunc(precision), 10)
  const count = (name: string, max: number) => {
    const n = fixedNum(get(name), defaultObjects, `${x.fn}'s ${name}`)
    return n === n ? clamp(Math.trunc(n), 1, max) : defaultObjects
  }
  s.maxLabels = count('max_labels_count', maxObjects)
  s.maxLines = count('max_lines_count', maxObjects)
  s.maxBoxes = count('max_boxes_count', maxObjects)
  s.maxPolylines = count('max_polylines_count', maxPolylines)
  s.declared = true
}

const indicatorParams = [
  'title', 'shorttitle', 'overlay', 'format', 'precision', 'max_labels_count', 'max_lines_count', 'max_boxes_count', 'max_polylines_count',
]

builtinFuncs.indicator = {
  params: indicatorParams,
  global: true,
  compile(c, a, x) {
    declareScript(c, x, (name) => a[indicatorParams.indexOf(name)])
    return naRef
  },
}

// ---------------------------------------------------------------- inputs

const v4Types: Record<string, string> = {
  integer: 'int', float: 'float', bool: 'bool', source: 'source', string: 'string', color: 'color', resolution: 'timeframe', session: 'session',
  symbol: 'symbol', time: 'time',
}

/** input.int, input.float and the others; kind '' is input(), which takes its
 *  kind from its default. */
function inputFn(kind: InputKind | ''): Bfn {
  let params = ['defval', 'title', 'minval', 'maxval', 'step', 'options', 'tooltip', 'type', 'display', 'group', 'inline']
  if (['bool', 'color', 'source', 'session', 'symbol', 'text', 'time'].includes(kind)) {
    params = ['defval', 'title', 'tooltip', 'display', 'group', 'inline']
  } else if (['string', 'timeframe', 'enum'].includes(kind)) {
    params = ['defval', 'title', 'options', 'tooltip', 'display', 'group', 'inline']
  }
  return {
    params,
    compile(c, a, x) {
      const get = (n: string) => a[params.indexOf(n)] ?? missing
      const def = get('defval')
      if (!given(def)) bad(x.t, `${x.fn} is missing its default value`)
      let k: string = kind
      const type = get('type')
      if (given(type)) {
        // version 4's input(…, type = input.integer)
        const t = fixedText(type, '', "input's type")
        if (!Object.hasOwn(v4Types, t)) bad(type.tok, `Unknown input type ${t}`)
        k = v4Types[t]
      }
      if (k === '') {
        if (def.source !== '') k = 'source'
        else if (def.konst && def.lit !== '') k = def.lit // input(true), input(#089981), input(GREEN)
        else if (def.k === kStr) k = 'string'
        else if (def.k === kFloat && def.konst && def.kv === Math.trunc(def.kv) && !(def.tok as Token).text.includes('.')) k = 'int'
        else k = 'float'
      }
      const root = rootOf(c)
      const inline = fixedText(get('inline'), '', "An input's inline")
      const title = fixedText(get('title'), c.hint, "An input's title")
      const input: Input = {
        kind: k as InputKind,
        // one on a line of others goes by theirs
        title: title === '' && inline === '' ? `Input ${root.inputs.length + 1}` : title,
        def: nan, text: null, late: null, min: nan, max: nan, step: nan, options: null, numOptions: null, fields: null,
        tooltip: fixedText(get('tooltip'), '', "An input's tooltip"),
        group: fixedText(get('group'), '', "An input's group"),
        inline,
      }
      input.min = fixedNum(get('minval'), nan, 'minval')
      input.max = fixedNum(get('maxval'), nan, 'maxval')
      input.step = fixedNum(get('step'), nan, 'step')
      const add = () => root.inputs.push(input) - 1
      const options = given(get('options')) ? optionsList(x, params.indexOf('options')) : null

      if (k === 'source') {
        if (def.source === '') bad(def.tok, "A source's default must be one of close, open, hl2 and the like")
        input.def = Math.max(Sources.indexOf(def.source), 0)
        const j = add()
        const key = (m: Machine) => Sources[sourceIdx(m.root.inputs[j])]
        const v = numX((m) => sourceValue(m, m.i, key(m)))
        v.hist = (m, n) => sourceHist(m, n, key(m))
        v.inputSrc = j
        return v
      }
      if (['timeframe', 'string', 'symbol', 'session', 'text'].includes(k)) {
        if (def.k !== kStr || !def.konst) bad(def.tok, "A text input's default must be fixed text")
        input.text = def.ks
        if (options) {
          input.options = options.map((e) => {
            const v = c.expr(e, c.global) // a literal, or a global holding one, as PRESENT = 'Present'
            if (v.k !== kStr || !v.konst) bad(e.t, 'options must be fixed texts')
            return v.ks
          })
          if (!input.options.includes(def.ks)) input.text = input.options[0] ?? def.ks
        }
        const j = add()
        return textX((m) => m.root.inputTexts[j], true)
      }
      if (k === 'enum') {
        // a pick of the enum's fields, by their titles
        const e = c.enums.get(def.ref.obj)
        if (!e || !def.konst) return bad(def.tok, "input.enum's default must be a field of an enum, as in tz.utc")
        const fields = options ? options.map((o) => numOption(c, o)) : e.fields.map((_, i) => i)
        if (fields.some((v) => v !== Math.trunc(v) || v < 0 || v >= e.fields.length)) {
          bad(get('options').tok, `input.enum's options must be fields of ${e.name}`)
        }
        input.fields = fields.map((value) => ({ value, name: e.fields[value], label: e.titles[value] || e.fields[value] }))
        input.def = fields.includes(def.kv) ? def.kv : (fields[0] ?? def.kv)
        const j = add()
        const v = numX((m) => m.root.inputs[j])
        v.simple = true
        v.ref = objRef(e.name)
        return v
      }
      if (k === 'time' && def.k === kFloat && !def.konst && def.simple) input.late = def.f
      else if (def.k !== kFloat || !def.konst) bad(def.tok, "An input's default must be a fixed number")
      else input.def = def.kv
      if (options) input.numOptions = options.map((o) => numOption(c, o))
      const j = add()
      const { late } = input
      const v = numX(
        late === null
          ? (m) => m.root.inputs[j]
          : (m) => {
              const n = m.root.inputs[j]
              return n === n ? n : late(m)
            },
      )
      v.simple = true
      return v
    },
  }
}

/** The program the inputs of c's code are of: request.security's expression
 *  has the script's. */
function rootOf(c: Compiler) {
  while (c.up !== null) c = c.up
  return c.s
}

for (const [name, kind] of Object.entries({
  'input.int': 'int', 'input.float': 'float', 'input.bool': 'bool', 'input.source': 'source', 'input.string': 'string', 'input.enum': 'enum',
  'input.color': 'color', input: '', 'input.price': 'float', 'input.timeframe': 'timeframe', 'input.session': 'session', 'input.symbol': 'symbol',
  'input.text_area': 'text', 'input.time': 'time',
} as const)) {
  builtinFuncs[name] = inputFn(kind)
}

export const v4Inputs: Record<string, string | undefined> = { study: 'indicator' }

/** The options argument's ["a", "b"], which the parser left as a tuple: named,
 *  or in its place at, as input.string("A", "Mode", ["A", "B"]). */
function optionsList(x: CallX, at: number): Expr[] {
  const a = x.args.find((a, i) => a.name === 'options' || (a.name === '' && i === at))
  if (!a || a.x.k !== 'tuple') return bad(a ? a.x.t : x.t, 'options must be written as options = ["A", "B"]')
  return a.x.xs
}

function numOption(c: Compiler, e: Expr): number {
  const v = c.expr(e, c.global)
  if (v.k !== kFloat || !v.konst) bad(e.t, 'options must be fixed numbers')
  return v.kv
}

// ---------------------------------------------------------------- plots

/** Puts version 4's transp, 0 opaque to 100 clear, in the colors of params:
 *  bgcolor(color.red, transp = 90). */
export function foldTransp(params: string[], out: Cx[], tr: Cx) {
  if (!given(tr)) return
  if (tr.k !== kFloat) bad(tr.tok, 'transp must be a number')
  params.forEach((p, j) => {
    const col = out[j]
    if (!['color', 'colorup', 'colordown'].includes(p) || !given(col) || col.k !== kFloat) return
    const v = numX((m) => {
      const c = col.f(m)
      const t = tr.f(m)
      if (c !== c || t !== t) return c
      return Math.floor(c / 256) * 256 + alphaOf(t)
    })
    out[j] = col.konst && tr.konst ? konstX(v.f(noMachine)) : v
    out[j].tok = col.tok
  })
}

/** A call's color argument: its value, and its number while that does not
 *  change from bar to bar. */
function colorArg(a: Cx, def: number, what: string): { col: Cx; first: number; dynamic: boolean } {
  if (!given(a)) return { col: konstX(def), first: def, dynamic: false }
  if (a.k !== kFloat) bad(a.tok, `${what} must be a color`)
  return { col: a, first: a.konst ? a.kv : nan, dynamic: !a.konst }
}

/** force_overlay, or a shape's like: known as the script compiles. */
const forced = (a: Cx) => truth(fixedNum(a, 0, 'force_overlay'))

function offsetArg(a: Cx, fn: string): NumFn {
  const off = numOr(a, 0, `${fn}'s offset`)
  if (!off.simple) bad(a.tok, `${fn}'s offset must be a fixed number`)
  return (m) => {
    const v = round(off.f(m))
    return v === v ? v : 0
  }
}

const plotParams = [
  'series', 'title', 'color', 'linewidth', 'style', 'trackprice', 'histbase', 'offset', 'join', 'editable', 'show_last', 'display', 'format', 'precision',
  'force_overlay',
]

builtinFuncs.plot = {
  params: plotParams,
  global: true,
  compile(c, a, x) {
    need(x, a, plotParams, ['series'])
    const { s } = c
    const title = fixedText(a[1], '', "plot's title") || c.hint || 'Plot'
    const { col, first, dynamic } = colorArg(a[2], defaultPlotColor, "plot's color")
    const style = fixedNum(a[4], StyleLine, "plot's style")
    const lw = numOr(a[3], 1, "plot's linewidth")
    if (!lw.simple) bad(a[3].tok, "plot's linewidth must be a fixed number")
    const j = s.plots.length
    const { hidden, atStart } = drawArgs(`plot:${j}`, a[11], a[10])
    s.plots.push({
      title, color: first, dynamic, style: Math.trunc(style), width: lw.konst ? lw.kv : 1, histbase: fixedNum(a[6], 0, "plot's histbase"), hidden,
      overlay: forced(a[14]),
    })
    s.uniformPlots.push(false)
    s.plotColors.push(first)
    const series = a[0].f
    const color = col.f
    const off = offsetArg(a[7], 'plot')
    const width = lw.f
    const v = numX((m) => {
      const { i } = m
      m.plots[j][i] = series(m)
      if (!s.uniformPlots[j]) m.plotColors[j][i] = color(m)
      if (i === 0) {
        atStart(m)
        m.plotOffset[j] = off(m)
        m.plotWidth[j] = width(m)
      }
      return nan
    })
    v.k = kPlot
    v.id = j
    return v
  },
}

/** plotcandle and plotbar: a bar's open, high, low and close, the close as its
 *  value, the rest in m.candles. */
function ohlcFn(candles: boolean): Bfn {
  const params = candles
    ? [
        'open', 'high', 'low', 'close', 'title', 'color', 'wickcolor', 'editable', 'show_last', 'bordercolor', 'display', 'format', 'precision',
        'force_overlay',
      ]
    : ['open', 'high', 'low', 'close', 'title', 'color', 'editable', 'show_last', 'display', 'format', 'precision', 'force_overlay']
  return {
    params,
    global: true,
    compile(c, a, x) {
      need(x, a, params, ['open', 'high', 'low', 'close'])
      const get = (name: string) => a[params.indexOf(name)] ?? missing
      const { s } = c
      const title = fixedText(get('title'), candles ? 'PlotCandle' : 'PlotBar', `${x.fn}'s title`)
      const { col, first, dynamic } = colorArg(get('color'), defaultPlotColor, `${x.fn}'s color`)
      const wick = candles ? colorArg(get('wickcolor'), defaultPlotColor, `${x.fn}'s wickcolor`).col.f : () => nan
      const border = candles ? colorArg(get('bordercolor'), defaultPlotColor, `${x.fn}'s bordercolor`).col.f : () => nan
      const j = s.plots.length
      const { hidden, atStart } = drawArgs(`plot:${j}`, get('display'), get('show_last'))
      s.plots.push({
        title, color: first, dynamic, style: candles ? StyleCandles : StyleBars, width: 1, histbase: 0, hidden, overlay: forced(get('force_overlay')),
      })
      s.uniformPlots.push(false)
      s.plotColors.push(first)
      const [of, hf, lf, cf] = a.slice(0, 4).map((v) => v.f)
      const color = col.f
      return voidX((m) => {
        const { i } = m
        let o = of(m)
        let h = hf(m)
        let l = lf(m)
        let cl = cf(m)
        if (o !== o || h !== h || l !== l || cl !== cl) o = h = l = cl = nan
        else {
          const top = Math.max(o, cl, h, l)
          l = Math.min(o, cl, h, l)
          h = top
        }
        const rows = m.candles[j]!
        m.plots[j][i] = cl
        m.plotColors[j][i] = color(m)
        rows.open[i] = o
        rows.high[i] = h
        rows.low[i] = l
        rows.wick[i] = wick(m)
        rows.border[i] = border(m)
        if (i === 0) atStart(m)
      })
    },
  }
}
builtinFuncs.plotcandle = ohlcFn(true)
builtinFuncs.plotbar = ohlcFn(false)

const hlineParams = ['price', 'title', 'color', 'linestyle', 'linewidth', 'editable', 'display']

builtinFuncs.hline = {
  params: hlineParams,
  global: true,
  compile(c, a, x) {
    need(x, a, hlineParams, ['price'])
    if (!a[0].simple) bad(a[0].tok, "hline's price must be a fixed number, or an input")
    const { col, first, dynamic } = colorArg(a[2], defaultHlineColor, "hline's color")
    if (dynamic && !col.simple) bad(a[2].tok, "hline's color must be the same on every bar")
    const j = c.s.hlines.length
    const { atStart } = drawArgs(`hline:${j}`, a[6], missing)
    c.s.hlines.push({
      title: fixedText(a[1], 'Hline', "hline's title"),
      color: dynamic ? defaultHlineColor : first,
      style: fixedNum(a[3], LineDashed, "hline's linestyle"),
      width: fixedNum(a[4], 1, "hline's linewidth"),
    })
    const price = a[0].f
    const color = col.f
    const v = numX((m) => {
      if (m.i === 0) {
        atStart(m)
        m.hlinePrice[j] = price(m)
        m.hlineColor[j] = color(m)
      }
      return nan
    })
    v.k = kHline
    v.id = j
    return v
  },
}

export function compileFill(c: Compiler, x: CallX, sc: Scope): Cx {
  const raw = rawArgs(c, x, sc)
  let gradient = raw.length >= 4 && raw[3].name === '' && raw[3].v.k === kFloat
  for (const a of raw) {
    if (a.name === 'plot1') a.name = 'hline1'
    else if (a.name === 'plot2') a.name = 'hline2'
    else if (['top_value', 'bottom_value', 'top_color', 'bottom_color'].includes(a.name)) gradient = true
  }
  const params = gradient
    ? ['hline1', 'hline2', 'top_value', 'bottom_value', 'top_color', 'bottom_color', 'title', 'display', 'editable', 'fillgaps', 'show_last']
    : ['hline1', 'hline2', 'color', 'title', 'editable', 'show_last', 'fillgaps', 'display']
  const a = bindArgs(x.fn, raw, params)
  const [p1, p2] = a
  if (!given(p1) || !given(p2)) bad(x.t, 'fill needs two plots or two hlines')
  if (p1.k !== p2.k || (p1.k !== kPlot && p1.k !== kHline)) {
    bad(x.t, "fill's first two arguments must both be results of plot(), or both of hline()")
  }
  const o = new ObjArgs(params, a)
  const { s } = c
  const j = s.fills.length
  const { hidden, atStart } = drawArgs(`fill:${j}`, o.get('display'), o.get('show_last'))
  s.fills.push({ title: fixedText(o.get('title'), 'Fill', "fill's title"), a: p1.id, b: p2.id, levels: p1.k === kHline, gradient, hidden })
  const num = (name: string, def: number) => numOr(o.get(name), def, `fill's argument ${name}`).f
  if (gradient) {
    const [tv, bv, tc, bc] = ['top_value', 'bottom_value', 'top_color', 'bottom_color'].map((n) => num(n, nan))
    return voidX((m) => {
      const { i } = m
      if (i === 0) atStart(m)
      m.fillTop[j][i] = tv(m)
      m.fillBottom[j][i] = bv(m)
      m.fillTopColor[j][i] = tc(m)
      m.fillBottomColor[j][i] = bc(m)
    })
  }
  const col = num('color', 0x2962ff1a)
  return voidX((m) => {
    if (m.i === 0) atStart(m)
    m.fillColors[j][m.i] = col(m)
  })
}

const bgParams = ['color', 'offset', 'editable', 'show_last', 'title', 'display', 'overlay', 'force_overlay']

builtinFuncs.bgcolor = {
  params: bgParams,
  global: true,
  compile(c, a, x) {
    if (!given(a[0])) bad(x.t, 'bgcolor is missing its color')
    const col = colorArg(a[0], nan, "bgcolor's color").col.f
    const j = c.s.bgs.length
    const { atStart } = drawArgs(`bg:${j}`, a[5], a[3])
    c.s.bgs.push({ title: fixedText(a[4], 'Background', "bgcolor's title"), overlay: forced(a[7]) })
    const off = offsetArg(a[1], 'bgcolor')
    return voidX((m) => {
      if (m.i === 0) {
        atStart(m)
        m.bgOff[j] = off(m)
      }
      m.bgColors[j][m.i] = col(m)
    })
  },
}

builtinFuncs.barcolor = {
  params: ['color', 'offset', 'editable', 'show_last', 'title', 'display'],
  global: true,
  compile(c, a, x) {
    if (!given(a[0])) bad(x.t, 'barcolor is missing its color')
    const col = colorArg(a[0], nan, "barcolor's color").col.f
    const j = c.s.barcolors.length
    const { atStart } = drawArgs(`barcolor:${j}`, a[5], a[3])
    c.s.barcolors.push({ title: fixedText(a[4], '', "barcolor's title") })
    const off = offsetArg(a[1], 'barcolor')
    return voidX((m) => {
      if (m.i === 0) {
        atStart(m)
        m.barColorOff[j] = off(m)
      }
      m.barColors[j][m.i] = col(m)
    })
  },
}

/** plotshape and plotchar. */
function shapeFn(char: boolean): Bfn {
  const params = [
    'series', 'title', char ? 'char' : 'style', 'location', 'color', 'offset', 'text', 'textcolor', 'editable', 'size', 'show_last', 'display', 'format',
    'precision', 'force_overlay',
  ]
  return {
    params,
    global: true,
    compile(c, a, x) {
      need(x, a, params, ['series'])
      const fn = x.fn
      const sh: Shape = {
        title: fixedText(a[1], 'Shape', `${fn}'s title`),
        style: char ? ShapeChar : fixedNum(a[2], ShapeXCross, `${fn}'s style`),
        char: char ? fixedText(a[2], '★', `${fn}'s char`) || '★' : '',
        location: fixedNum(a[3], LocAboveBar, `${fn}'s location`),
        size: given(a[9]) ? sizeOf(a[9], fn) : 0,
        text: fixedText(a[6], '', `${fn}'s text`),
        textColor: defaultPlotColor,
        arrow: false,
        overlay: forced(a[14]),
      }
      const tc = a[7]
      let textCol: NumFn | null = null
      if (given(tc)) {
        const { col, dynamic } = colorArg(tc, defaultPlotColor, `${fn}'s textcolor`)
        if (dynamic) textCol = col.f // input.color(color.white), or a color by the bar
        else if (tc.kv === tc.kv) sh.textColor = tc.kv
        else sh.textColor = nan
      }
      const col = colorArg(a[4], defaultPlotColor, `${fn}'s color`).col.f
      return shapeX(c, sh, a[0].f, col, offsetArg(a[5], fn), a[11], a[10], textCol)
    },
  }
}
builtinFuncs.plotshape = shapeFn(false)
builtinFuncs.plotchar = shapeFn(true)

function sizeOf(a: Cx, fn: string): number {
  if (!a.simple) bad(a.tok, `${fn}'s size must be fixed`)
  if (!a.konst) return 0
  return a.kv === a.kv ? toInt(a.kv) : 0
}

/** Adds sh, drawn where series holds in col; textCol, when given, is its
 *  text's color on each bar in place of sh.textColor. */
function shapeX(c: Compiler, sh: Shape, series: NumFn, col: NumFn, off: NumFn, disp: Cx, last: Cx, textCol: NumFn | null): Cx {
  const j = c.s.shapes.length
  const { atStart } = drawArgs(`shape:${j}`, disp, last)
  c.s.shapes.push(sh)
  return voidX((m) => {
    const { i } = m
    m.shapeVals[j][i] = series(m)
    m.shapeCols[j][i] = col(m)
    if (textCol !== null) m.shapeTextCols[j][i] = textCol(m)
    if (i === 0) {
      atStart(m)
      m.shapeOff[j] = off(m)
    }
  })
}

const arrowParams = [
  'series', 'title', 'colorup', 'colordown', 'offset', 'minheight', 'maxheight', 'editable', 'show_last', 'display', 'format', 'precision', 'force_overlay',
]

builtinFuncs.plotarrow = {
  params: arrowParams,
  global: true,
  compile(c, a, x) {
    need(x, a, arrowParams, ['series'])
    const up = colorArg(a[2], 0x4caf50ff, "plotarrow's colorup").col.f
    const down = colorArg(a[3], 0xff5252ff, "plotarrow's colordown").col.f
    const j = c.s.shapes.length
    const sh: Shape = {
      title: fixedText(a[1], 'Arrow', "plotarrow's title"), style: ShapeArrowUp, char: '', location: LocAboveBar, size: 0, text: '', textColor: nan,
      arrow: true, overlay: forced(a[12]),
    }
    // The value is worked out first, and its sign picks the color.
    const col: NumFn = (m) => (m.shapeVals[j][m.i] >= 0 ? up(m) : down(m))
    return shapeX(c, sh, a[0].f, col, offsetArg(a[4], 'plotarrow'), a[9], a[8], null)
  },
}

// ---------------------------------------------------------------- alerts

builtinFuncs.alertcondition = {
  params: ['condition', 'title', 'message'],
  global: true,
  compile(c, a, x) {
    need(x, a, ['condition', 'title', 'message'], ['condition'])
    const j = c.s.alerts.length
    c.s.alerts.push({
      title: fixedText(a[1], '', "alertcondition's title") || `Alert condition ${j + 1}`,
      message: fixedText(a[2], '', "alertcondition's message"),
    })
    const cond = a[0].f
    return voidX((m) => {
      m.alertVals[j][m.i] = truth(cond(m)) ? 1 : 0
    })
  },
}

builtinFuncs.alert = {
  params: ['message', 'freq'],
  compile(_, a, x) {
    if (!given(a[0]) || a[0].k !== kStr) bad(x.t, "alert's message must be text")
    const msg = a[0].s
    const freq = numOr(a[1], 1, "alert's freq").f
    return voidX((m) => {
      const closeOnly = round(freq(m)) === 2
      const call = { bar: m.i, message: msg(m), closeOnly }
      const calls = m.alertCalls
      if (calls.length > 0 && calls[calls.length - 1].bar === m.i) calls[calls.length - 1] = call
      else calls.push(call)
    })
  },
}

// ---------------------------------------------------------------- built-in variables and constants

for (const k of ['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'hlcc4']) builtinVars[k] = () => barX(k)

for (const [k, v] of Object.entries({
  'math.pi': Math.PI, 'math.e': Math.E, 'math.phi': 1.618033988749895, 'math.rphi': 0.6180339887498948,
  'plot.style_line': StyleLine, 'plot.style_linebr': StyleLineBr, 'plot.style_stepline': StyleStep,
  'plot.style_stepline_diamond': StyleStepDiamond, 'plot.style_steplinebr': StyleStepBr, 'plot.style_histogram': StyleHistogram,
  'plot.style_columns': StyleColumns, 'plot.style_circles': StyleCircles, 'plot.style_cross': StyleCross,
  'plot.style_area': StyleArea, 'plot.style_areabr': StyleAreaBr,
  'hline.style_solid': LineSolid, 'hline.style_dashed': LineDashed, 'hline.style_dotted': LineDotted,
  'display.none': 0, 'display.all': displayAll, 'display.data_window': 2, 'display.pane': displayPane, 'display.price_scale': 8,
  'display.status_line': 16,
  'dayofweek.sunday': 1, 'dayofweek.monday': 2, 'dayofweek.tuesday': 3, 'dayofweek.wednesday': 4, 'dayofweek.thursday': 5, 'dayofweek.friday': 6,
  'dayofweek.saturday': 7,
  'syminfo.pointvalue': 1,
  'barmerge.gaps_on': 1, 'barmerge.gaps_off': 0, 'barmerge.lookahead_on': 1, 'barmerge.lookahead_off': 0,
  'alert.freq_all': 0, 'alert.freq_once_per_bar': 1, 'alert.freq_once_per_bar_close': 2,
})) {
  builtinVars[k] = () => konstX(v)
}
for (const [name, col] of Object.entries(colors)) {
  builtinVars['color.' + name] = () => {
    const v = konstX(col)
    v.lit = 'color'
    return v
  }
}
for (const [k, v] of Object.entries({
  'format.inherit': 'inherit', 'format.price': 'price', 'format.volume': 'volume', 'format.percent': 'percent', 'format.mintick': 'mintick',
  'input.integer': 'integer', 'input.float': 'float', 'input.bool': 'bool', 'input.source': 'source', 'input.string': 'string',
  'input.color': 'color', 'input.resolution': 'resolution', 'input.session': 'session', 'input.symbol': 'symbol', 'input.time': 'time',
})) {
  builtinVars[k] = () => strX(v)
}
const currencies = 'AUD BTC CAD CHF CNY EUR ETH GBP HKD IDR INR JPY KRW MYR NOK NONE NZD RUB SEK SGD TRY USD USDT ZAR'
for (const k of currencies.split(' ')) builtinVars['currency.' + k] = () => strX(k === 'NONE' ? '' : k)

/** The constants that only what is left out here takes: na. */
export function isSkipped(name: string): boolean {
  return skipped.has(name)
}
const skipped = new Set(
  [
    'scale.left scale.right scale.none font.family_default font.family_monospace adjustment.none adjustment.dividends adjustment.splits',
    'backadjustment.inherit backadjustment.on backadjustment.off settlement_as_close.inherit settlement_as_close.on settlement_as_close.off',
    'session.regular session.extended text.format_none text.format_bold text.format_italic text.wrap_auto text.wrap_none',
  ].flatMap((s) => s.split(' ')),
)

// bar_index and the times have a history of their own: bar_index[5] in an if
// is the bar's, though the if did not run on it.
for (const [name, of] of Object.entries<(m: Machine, i: number) => number>({
  bar_index: (_, i) => i,
  time: (m, i) => m.T[i],
  time_close: (m, i) => m.T[i] + m.env.intervalMs,
})) {
  builtinVars[name] = () => {
    const v = numX((m) => of(m, m.i))
    v.hist = (m, k) => (k > m.i ? nan : of(m, m.i - k))
    return v
  }
}

const newDay = (m: Machine, i: number) => m.dayOf(m.T[i]) !== m.dayOf(m.T[i - 1])
const flag = (b: boolean) => (b ? 1 : 0)
const interval = (test: (ms: number) => boolean): NumFn => (m) => flag(test(m.env.intervalMs))

for (const [k, f] of Object.entries<NumFn>({
  'chart.bg_color': (m) => m.env.bg,
  'chart.fg_color': (m) => m.env.fg,
  last_bar_index: (m) => m.n - 1,
  last_bar_time: (m) => m.T[m.n - 1],
  timenow: () => Date.now(),
  'syminfo.mintick': (m) => m.tick(),
  'barstate.isfirst': (m) => flag(m.i === 0),
  'barstate.islast': (m) => flag(m.i === m.n - 1),
  'barstate.isnew': () => 1,
  'barstate.isconfirmed': (m) => flag(m.i < m.n - 1 || m.env.lastClosed),
  'barstate.isrealtime': (m) => flag(m.i === m.n - 1 && !m.env.lastClosed),
  'barstate.ishistory': (m) => flag(m.i < m.n - 1 || m.env.lastClosed),
  'barstate.islastconfirmedhistory': (m) => flag(m.i === (m.env.lastClosed ? m.n - 1 : m.n - 2)),
  'session.isfirstbar': (m) => flag(m.i === 0 || newDay(m, m.i)),
  'session.isfirstbar_regular': (m) => flag(m.i === 0 || newDay(m, m.i)),
  'session.islastbar': (m) => flag(m.i < m.n - 1 && newDay(m, m.i + 1)),
  'session.ismarket': () => 1,
  'timeframe.multiplier': (m) => multiplier(m.env.intervalMs),
  'timeframe.isintraday': interval((ms) => ms < dayMs),
  'timeframe.isdaily': interval((ms) => ms === dayMs),
  'timeframe.isweekly': interval((ms) => ms === 7 * dayMs),
  'timeframe.ismonthly': interval((ms) => ms > 7 * dayMs),
  'timeframe.isdwm': interval((ms) => ms >= dayMs),
  'timeframe.isminutes': interval((ms) => ms < dayMs && ms >= 60_000),
  'timeframe.isseconds': interval((ms) => ms < 60_000),
  'timeframe.isticks': () => 0,
  'ta.tr': (m) => trueRange(m, false),
})) {
  builtinVars[k] = () => numX(f)
}

function multiplier(ms: number): number {
  if (ms <= 0) return 1
  if (ms < dayMs) return Math.max(Math.trunc(ms / 60_000), 1)
  if (ms < 7 * dayMs) return Math.trunc(ms / dayMs)
  if (ms < 28 * dayMs) return Math.trunc(ms / (7 * dayMs))
  return 1
}

for (const part of timeParts) builtinVars[part] = () => numX((m) => timePart(m.T[m.i], m.env.zone, part))

for (const [k, s] of Object.entries<(m: Machine) => string>({
  'syminfo.ticker': (m) => m.env.name,
  'syminfo.tickerid': (m) => m.env.ticker,
  'syminfo.root': (m) => m.env.name,
  'syminfo.prefix': (m) => m.env.prefix,
  'syminfo.description': (m) => m.env.description,
  'syminfo.timezone': (m) => (m.env.zone === Zone.utc ? 'UTC' : m.env.zone.name),
  'syminfo.currency': (m) => m.env.currency,
  'syminfo.basecurrency': ({ env }) =>
    env.currency !== '' && (env.type === 'crypto' || env.type === 'forex') && env.name.length > env.currency.length && env.name.endsWith(env.currency)
      ? env.name.slice(0, -env.currency.length)
      : '',
  'syminfo.type': (m) => m.env.type,
  'syminfo.session': () => '',
  'timeframe.period': (m) => m.env.period,
  'timeframe.main_period': (m) => m.root.env.period,
})) {
  builtinVars[k] = () => textX(s)
}

builtinVars['ta.obv'] = (c) =>
  cumOf(c, (m) => {
    if (m.i === 0) return nan
    const ch = m.C[m.i] - m.C[m.i - 1]
    return ch !== ch ? nan : Math.sign(ch) * m.V[m.i]
  })
builtinVars['ta.accdist'] = (c) =>
  cumOf(c, (m) => {
    const h = m.H[m.i]
    const l = m.L[m.i]
    const cl = m.C[m.i]
    return h === l ? 0 : ((2 * cl - l - h) / (h - l)) * m.V[m.i]
  })
builtinVars['ta.vwap'] = (c) => vwapOf(c, barX('hlc3'), missing, missing)
builtinVars['ta.nvi'] = (c) => volumeIndex(c, -1)
builtinVars['ta.pvi'] = (c) => volumeIndex(c, 1)

function volumeIndex(c: Compiler, sign: number): Cx {
  const o = c.previousSlot()
  return numX((m) => {
    const { i } = m
    let v = 1
    if (i > 0) {
      v = m.history(o, 1)
      const was = m.C[i - 1]
      if ((m.V[i] - m.V[i - 1]) * sign > 0 && was !== 0) v += ((m.C[i] - was) / was) * v
    }
    m.regs[o] = v
    return v
  })
}

// ---------------------------------------------------------------- the functions written in Pine, as TradingView's reference has them

const prelude = `
ta.bb(series, length, mult) =>
    basis = ta.sma(series, length)
    dev = mult * ta.stdev(series, length)
    [basis, basis + dev, basis - dev]
ta.bbw(series, length, mult) =>
    basis = ta.sma(series, length)
    dev = mult * ta.stdev(series, length)
    ((basis + dev) - (basis - dev)) / basis
ta.kc(series, length, mult, useTrueRange = true) =>
    basis = ta.ema(series, length)
    span = useTrueRange ? ta.tr(true) : high - low
    rangeEma = ta.ema(span, length)
    [basis, basis + rangeEma * mult, basis - rangeEma * mult]
ta.kcw(series, length, mult, useTrueRange = true) =>
    basis = ta.ema(series, length)
    span = useTrueRange ? ta.tr(true) : high - low
    rangeEma = ta.ema(span, length)
    (rangeEma * mult * 2) / basis
ta.mfi(series, length) =>
    ch = ta.change(series)
    upper = math.sum(volume * (ch <= 0.0 ? 0.0 : series), length)
    lower = math.sum(volume * (ch >= 0.0 ? 0.0 : series), length)
    100.0 - (100.0 / (1.0 + upper / lower))
ta.wpr(length) =>
    hi = ta.highest(length)
    lo = ta.lowest(length)
    100 * (close - hi) / (hi - lo)
ta.cmo(series, length) =>
    mom = ta.change(series)
    sm1 = math.sum(mom >= 0 ? mom : 0.0, length)
    sm2 = math.sum(mom >= 0 ? 0.0 : -mom, length)
    100 * (sm1 - sm2) / (sm1 + sm2)
ta.tsi(source, short_length, long_length) =>
    pc = ta.change(source)
    ds = ta.ema(ta.ema(pc, long_length), short_length)
    dsa = ta.ema(ta.ema(math.abs(pc), long_length), short_length)
    ds / dsa
ta.dmi(diLength, adxSmoothing) =>
    up = ta.change(high)
    down = -ta.change(low)
    plusDM = na(up) ? na : (up > down and up > 0 ? up : 0)
    minusDM = na(down) ? na : (down > up and down > 0 ? down : 0)
    trur = ta.rma(ta.tr, diLength)
    plus = fixnan(100 * ta.rma(plusDM, diLength) / trur)
    minus = fixnan(100 * ta.rma(minusDM, diLength) / trur)
    sum = plus + minus
    adx = 100 * ta.rma(math.abs(plus - minus) / (sum == 0 ? 1 : sum), adxSmoothing)
    [plus, minus, adx]
ta.supertrend(factor, atrPeriod) =>
    src = hl2
    atr = ta.atr(atrPeriod)
    upperBand = src + factor * atr
    lowerBand = src - factor * atr
    prevLowerBand = nz(lowerBand[1])
    prevUpperBand = nz(upperBand[1])
    lowerBand := lowerBand > prevLowerBand or close[1] < prevLowerBand ? lowerBand : prevLowerBand
    upperBand := upperBand < prevUpperBand or close[1] > prevUpperBand ? upperBand : prevUpperBand
    int direction = na
    float superTrend = na
    prevSuperTrend = superTrend[1]
    if na(atr[1])
        direction := 1
    else if prevSuperTrend == prevUpperBand
        direction := close > upperBand ? -1 : 1
    else
        direction := close < lowerBand ? 1 : -1
    superTrend := direction == -1 ? lowerBand : upperBand
    [superTrend, direction]
ta.sar(start, inc, maximum) =>
    var float result = na
    var float maxMin = na
    var float acceleration = na
    var bool isBelow = false
    bool isFirstTrendBar = false
    if bar_index == 1
        if close > close[1]
            isBelow := true
            maxMin := high
            result := low[1]
        else
            isBelow := false
            maxMin := low
            result := high[1]
        isFirstTrendBar := true
        acceleration := start
    result := result + acceleration * (maxMin - result)
    if isBelow
        if result > low
            isFirstTrendBar := true
            isBelow := false
            result := math.max(high, maxMin)
            maxMin := low
            acceleration := start
    else
        if result < high
            isFirstTrendBar := true
            isBelow := true
            result := math.min(low, maxMin)
            maxMin := high
            acceleration := start
    if not isFirstTrendBar
        if isBelow
            if high > maxMin
                maxMin := high
                acceleration := math.min(acceleration + inc, maximum)
        else
            if low < maxMin
                maxMin := low
                acceleration := math.min(acceleration + inc, maximum)
    if isBelow
        result := math.min(result, low[1])
        if bar_index > 1
            result := math.min(result, low[2])
    else
        result := math.max(result, high[1])
        if bar_index > 1
            result := math.max(result, high[2])
    result
`

let preludeOnce: Map<string, FuncS> | null = null

export function preludeFuncs(): Map<string, FuncS> {
  if (preludeOnce === null) {
    preludeOnce = new Map()
    for (const st of parse(prelude)) if (st.k === 'func') preludeOnce.set(st.name, st)
  }
  return preludeOnce
}

