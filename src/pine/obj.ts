// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The objects a script draws (labels, lines, boxes, line fills, polylines and
// tables) and the chart points that place them. A variable holding one holds
// its id, na once deleted. The ids of all of them come from one count, so an
// id tells what it is: l.delete() on a variable whose kind the compiler did
// not follow finds its object all the same.
//
// A script keeps max_labels_count labels, max_lines_count lines and
// max_boxes_count boxes, 50 unless it says (500 at most), the oldest going as
// more come. Points live while a var reaches them. Like arrays, all are put
// back as the newest bar began when it runs again.

import type { CallX } from './ast'
import type { Compiler } from './compile'
import {
  arrRef, clone, given, isNaX, kFloat, kStr, kVoid, konstX, LocAbsolute, missing, noBar, numX, objX, ShapeLabelDown, strX, textX, voidX, xlocIndex,
  xlocTime, type BoxObj, type Cx, type Kept, type Label, type Machine, type NumFn, type Point, type Scope, type Segment, type StrFn, type TableCell,
  type TableMerge, type TableObj,
} from './core'
import { AlignCenter, colors, defaultPlotColor, enumCodes, enumParams, enums, LineSolid } from './consts'
import { foldTransp } from './decl'
import { bad, type Span } from './err'
import { nan, show, toInt, truth } from './num'
import { builtinVars } from './registry'

/** An argument as written: its name, '' by place, and its value. */
export interface Argv {
  v: Cx
  name: string
  t: Span | null
}

/** Compiles a call's arguments, to be lined up with the parameters once it is
 *  known which of a function's forms they are. */
export function rawArgs(c: Compiler, x: CallX, sc: Scope): Argv[] {
  let named = false
  return x.args.map((a) => {
    if (a.name !== '') named = true
    else if (named) bad(a.t, 'Arguments without a name cannot follow named ones')
    const v = clone(c.expr(a.x, sc))
    v.tok = a.x.t
    return { v, name: a.name, t: a.t }
  })
}

/** Lines raw up with params, by place, then by name. */
export function bindArgs(fn: string, raw: Argv[], params: string[]): Cx[] {
  const out = new Array<Cx>(params.length).fill(missing)
  let transp = missing
  raw.forEach((a, i) => {
    let at = i
    if (a.name !== '') {
      at = params.indexOf(a.name)
      if (at < 0) {
        if (a.name === 'transp') {
          transp = a.v
          return
        }
        bad(a.t, `${fn} has no argument named ${a.name}`)
      }
      if (out[at] !== missing) bad(a.t, `${fn} is given the argument ${a.name} twice`)
    }
    if (at >= params.length) bad(a.v.tok, `${fn} takes at most ${params.length} arguments`)
    out[at] = a.v
  })
  foldTransp(params, out, transp)
  return out
}

/** A call's arguments lined up with its parameters. */
export class ObjArgs {
  readonly params: string[]
  readonly a: Cx[]
  constructor(params: string[], a: Cx[]) {
    this.params = params
    this.a = a
  }

  get(p: string): Cx {
    return this.a[this.params.indexOf(p)] ?? missing
  }

  num(p: string, def: number): NumFn {
    let v = this.get(p)
    if (enumParams.has(p)) {
      v = enumNum(v)
      if (isNaX(v)) v = missing
      else if (given(v) && !v.konst) {
        const f = v.f
        return (m) => {
          // na, or text of none: the default
          const n = f(m)
          return n === n ? n : def
        }
      }
    }
    if (!given(v) || !v.f) return () => def
    return v.f
  }

  text(p: string): StrFn {
    const v = this.get(p)
    return given(v) && v.k === kStr ? v.s : () => ''
  }

  flag(p: string): (m: Machine) => boolean {
    const v = this.get(p)
    if (!given(v) || v.k !== kFloat) return () => false
    if (v.konst) return truth(v.kv) ? () => true : () => false
    const f = v.f
    return (m) => truth(f(m))
  }

  /** The argument that is not of the kind its parameter takes, null for none. */
  misfit(): { p: string; v: Cx } | null {
    for (let i = 0; i < this.params.length; i++) {
      const p = this.params[i]
      const v = this.a[i]
      if (!given(v) || anyParams.has(p) || isNaX(v) || (enumParams.has(p) && v.k === kStr)) continue
      if (p === 'points' && (!v.ref.arr || v.ref.elem !== 'chart.point')) return { p, v }
      if (textParams.has(p) !== (v.k === kStr) || (v.k !== kStr && v.k !== kFloat)) return { p, v }
    }
    return null
  }
}

// Those that take text; the rest take numbers, but those that change nothing
// here.
const textParams = new Set(['text', 'tooltip'])
const anyParams = new Set(['text_font_family', 'text_formatting', 'text_wrap'])

/** Whether the argument in place i is text in meth's form with points but a
 *  number in the other: text there picks the form with points, its points na. */
function textInPointsOnly(meth: ObjMethod, i: number): boolean {
  if (!meth.byPoint || i >= meth.params.length || i >= meth.byPoint.length) return false
  const byXY = meth.params[i]
  const byPt = meth.byPoint[i]
  return !textParams.has(byXY) && !enumParams.has(byXY) && (textParams.has(byPt) || enumParams.has(byPt))
}

/** A function of a kind: its parameters, those of its form with points when it
 *  has one, and what it compiles to. */
interface ObjMethod {
  params: string[]
  byPoint?: string[]
  build: (c: Compiler, o: ObjArgs, pts: boolean) => Cx
}

export const drawingKinds = ['label', 'line', 'box', 'linefill', 'polyline', 'table']

export const objMethods: Record<string, Record<string, ObjMethod> | undefined> = Object.create(null)
for (const k of drawingKinds) objMethods[k] = Object.create(null) as Record<string, ObjMethod>

/** Functions that change nothing that is drawn here. */
const cosmetic = (id: string, ...params: string[]): ObjMethod => ({ params: [id, ...params], build: () => voidX(() => {}) })

/** Compiles kind.name with the arguments raw, or the method name of recv: of
 *  the kind given, or, '' for one the compiler did not follow, of whichever
 *  kind the object turns out to be. */
export function objCall(c: Compiler, kind: string, name: string, recv: Cx | null, raw: Argv[], t: Span): Cx {
  const kinds = kind !== '' ? [kind] : drawingKinds.filter((k) => name in objMethods[k]!)
  if (kinds.length === 0) bad(t, `Unknown method ${name}: this value is not known to be an object that has it`)
  const built = kinds.map((k) => {
    const fn = k + '.' + name
    const meth = objMethods[k]![name]
    if (!meth) bad(t, `Unknown function ${fn}`)
    c.s.objects = true
    let params = meth.params
    let pts = false
    if (meth.byPoint) {
      const [p0, p1] = meth.byPoint
      const second = !meth.params.includes(p1)
      pts = raw.some(
        (a, i) =>
          a.name === p0 || (second && a.name === p1) || (a.name === '' && i < 2 && a.v.ref.obj === 'chart.point') ||
          (a.name === '' && a.v.k === kStr && textInPointsOnly(meth, i)), // line.new(na, na, xloc.bar_time)
      )
      if (pts) params = meth.byPoint
    }
    const a = recv ? [recv, ...bindArgs(fn, raw, params.slice(1))] : bindArgs(fn, raw, params)
    const o = new ObjArgs(params, a)
    const wrong = o.misfit()
    if (wrong) bad(wrong.v.tok ?? t, `${fn}'s argument ${wrong.p} must be ${kindOfParam(wrong.p)}`)
    return meth.build(c, o, pts)
  })
  if (built.length === 1) return built[0]
  // Of an object whose kind shows only as it runs: each kind's, by it.
  const k = built[0].k
  if (built.some((b) => b.k !== k)) return built[0]
  const id = recv!.f
  const pick = (m: Machine): Cx | null => {
    const v = id(m)
    const i = kinds.indexOf(m.kindOf(v))
    if (i >= 0) return built[i]
    if (v === v && m.obj.udts.has(v)) m.fail(`The type of the object ${name} is called on isn't known: declare the variable that holds it with its type`)
    return null
  }
  if (k === kStr) return textX((m) => pick(m)?.s(m) ?? '')
  const out = numX((m) => {
    const b = pick(m)
    return b === null ? nan : b.f(m)
  })
  out.k = k
  if (k !== kVoid) out.ref = built.every((b) => b.ref.obj === built[0].ref.obj) ? built[0].ref : out.ref
  return out
}

function kindOfParam(p: string): string {
  if (p === 'points') return 'an array of chart.points'
  return textParams.has(p) ? 'text' : 'a number'
}

// ---------------------------------------------------------------- the functions, by kind

type Store<T> = (m: Machine) => Kept<T>

/** Each setter is the object's field set to an argument. */
type Setter<T> = [params: string[], set: (m: Machine, o: T, v: number[], s: string) => void]

function setters<T>(kind: string, k: Store<T>, table: Record<string, Setter<T>>) {
  for (const [name, [params, set]] of Object.entries(table)) {
    objMethods[kind]![name] = {
      params: ['id', ...params],
      build: (_, o) => {
        const id = o.num('id', nan)
        const fs = params.map((p) => (textParams.has(p) ? () => nan : o.num(p, nan)))
        const text = o.text(params.find((p) => textParams.has(p)) ?? '')
        const v = new Array<number>(fs.length)
        return voidX((m) => {
          for (let i = 0; i < fs.length; i++) v[i] = fs[i](m)
          const s = text(m)
          const ob = k(m).edit(id(m))
          if (ob !== undefined) set(m, ob, v, s)
        })
      },
    }
  }
}

/** Gives kind copy, delete and getters. */
function common<T extends object>(kind: string, k: Store<T>, keep: (m: Machine) => number, getters: Record<string, (m: Machine, o: T) => number>) {
  const of = objMethods[kind]!
  of.copy = {
    params: ['id'],
    build: (_, o) => {
      const id = o.num('id', nan)
      return objX(kind, (m) => {
        const v = k(m).get(id(m))
        if (v === undefined) return nan
        const n = m.newID()
        k(m).add(n, { ...v }, keep(m))
        return n
      })
    },
  }
  of.delete = remover('id', k)
  for (const [name, g] of Object.entries(getters)) {
    of[name] = {
      params: ['id'],
      build: (_, o) => {
        const id = o.num('id', nan)
        return numX((m) => {
          const v = k(m).get(id(m))
          return v === undefined ? nan : g(m, v)
        })
      },
    }
  }
}

function remover<T>(param: string, k: Store<T>): ObjMethod {
  return {
    params: [param],
    build: (_, o) => {
      const id = o.num(param, nan)
      return voidX((m) => k(m).del(id(m)))
    },
  }
}

function textGetter<T extends { text: string }>(k: Store<T>): ObjMethod {
  return {
    params: ['id'],
    build: (_, o) => {
      const id = o.num('id', nan)
      return textX((m) => k(m).get(id(m))?.text ?? '')
    },
  }
}

/** What new and the setters of a point take: the bar and the price of the
 *  point argument p, or of the bar x and the price y, into at. */
interface Place {
  bar: number
  price: number
}

function placeOf(o: ObjArgs, pts: boolean, p: string, x: string, y: string): (m: Machine, xloc: number, at: Place) => void {
  if (pts) {
    const pf = o.num(p, nan)
    return (m, xloc, at) => {
      const pt = m.obj.points.get(pf(m))
      at.bar = pt === undefined ? noBar : m.pointBar(pt, xloc)
      at.price = pt === undefined || at.bar === noBar ? nan : pt.price
    }
  }
  const xf = o.num(x, nan)
  const yf = o.num(y, nan)
  return (m, xloc, at) => {
    at.bar = m.barAt(xf(m), xloc)
    at.price = yf(m)
  }
}

function pointSetter<T>(k: Store<T>, set: (o: T, at: Place) => void): ObjMethod {
  return {
    params: ['id', 'point'],
    build: (_, o) => {
      const id = o.num('id', nan)
      const pt = placeOf(o, true, 'point', '', '')
      const at: Place = { bar: noBar, price: nan }
      return voidX((m) => {
        pt(m, xlocIndex, at)
        if (at.bar === noBar) return
        const ob = k(m).edit(id(m))
        if (ob !== undefined) set(ob, at)
      })
    },
  }
}

const xlocOf = (byTime: boolean) => (byTime ? xlocTime : xlocIndex)
const place = (): Place => ({ bar: noBar, price: nan })

// ---- labels

const labels: Store<Label> = (m) => m.obj.labels
const labelRest = ['text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'textalign', 'tooltip', 'text_font_family', 'force_overlay', 'text_formatting']

objMethods.label!.new = {
  params: ['x', 'y', ...labelRest],
  byPoint: ['point', ...labelRest],
  build: (c, o, pts) => {
    const pt = placeOf(o, pts, 'point', 'x', 'y')
    const xl = o.num('xloc', xlocIndex)
    const yl = o.num('yloc', LocAbsolute)
    const col = o.num('color', colors.blue)
    const tcol = o.num('textcolor', c.version < 6 ? colors.black : colors.white)
    const st = o.num('style', ShapeLabelDown)
    const sz = o.num('size', 0)
    const align = o.num('textalign', AlignCenter)
    const text = o.text('text')
    const tip = o.text('tooltip')
    const ov = o.flag('force_overlay')
    const at = place()
    return objX('label', (m) => {
      const xloc = xl(m)
      pt(m, xloc, at)
      const { bar, price } = at
      const yloc = toInt(yl(m))
      const id = m.newID()
      m.obj.labels.add(
        id,
        {
          x: bar, y: price, yloc, text: text(m), style: toInt(st(m)), color: col(m), textColor: tcol(m), size: toInt(sz(m)), align: toInt(align(m)),
          tooltip: tip(m), overlay: ov(m), time: xloc === xlocTime,
        },
        m.s.maxLabels,
      )
      return id
    })
  },
}
common('label', labels, (m) => m.s.maxLabels, {
  get_x: (m, l) => m.xOf(l.x, l.time),
  get_y: (_, l) => l.y,
})
objMethods.label!.get_text = textGetter(labels)
setters('label', labels, {
  set_text: [['text'], (_, l, _v, s) => void (l.text = s)],
  set_tooltip: [['tooltip'], (_, l, _v, s) => void (l.tooltip = s)],
  set_textalign: [['textalign'], (_, l, v) => void (l.align = toInt(v[0]))],
  set_x: [['x'], (m, l, v) => void (l.x = m.barAt(v[0], xlocOf(l.time)))],
  set_y: [['y'], (_, l, v) => void (l.y = v[0])],
  set_xy: [
    ['x', 'y'],
    (m, l, v) => {
      l.x = m.barAt(v[0], xlocOf(l.time))
      l.y = v[1]
    },
  ],
  set_xloc: [
    ['x', 'xloc'],
    (m, l, v) => {
      l.x = m.barAt(v[0], v[1])
      l.time = v[1] === xlocTime
    },
  ],
  set_yloc: [['yloc'], (_, l, v) => void (l.yloc = toInt(v[0]))],
  set_color: [['color'], (_, l, v) => void (l.color = v[0])],
  set_textcolor: [['textcolor'], (_, l, v) => void (l.textColor = v[0])],
  set_style: [['style'], (_, l, v) => void (l.style = toInt(v[0]))],
  set_size: [['size'], (_, l, v) => void (l.size = toInt(v[0]))],
})
objMethods.label!.set_point = pointSetter(labels, (l, at) => {
  l.x = at.bar
  l.y = at.price
})
objMethods.label!.set_text_font_family = cosmetic('id', 'text_font_family')
objMethods.label!.set_text_formatting = cosmetic('id', 'text_formatting')

// ---- lines

const lines: Store<Segment> = (m) => m.obj.lines
const lineRest = ['xloc', 'extend', 'color', 'style', 'width', 'force_overlay']

objMethods.line!.new = {
  params: ['x1', 'y1', 'x2', 'y2', ...lineRest],
  byPoint: ['first_point', 'second_point', ...lineRest],
  build: (_, o, pts) => {
    const p1 = placeOf(o, pts, 'first_point', 'x1', 'y1')
    const p2 = placeOf(o, pts, 'second_point', 'x2', 'y2')
    const xl = o.num('xloc', xlocIndex)
    const ext = o.num('extend', 0)
    const col = o.num('color', colors.blue)
    const st = o.num('style', LineSolid)
    const w = o.num('width', 1)
    const ov = o.flag('force_overlay')
    const a = place()
    const b = place()
    return objX('line', (m) => {
      const xloc = xl(m)
      p1(m, xloc, a)
      p2(m, xloc, b)
      const id = m.newID()
      m.obj.lines.add(
        id,
        {
          x1: a.bar, y1: a.price, x2: b.bar, y2: b.price, extend: toInt(ext(m)), color: col(m), style: toInt(st(m)), width: w(m), overlay: ov(m),
          time: xloc === xlocTime,
        },
        m.s.maxLines,
      )
      return id
    })
  },
}
common('line', lines, (m) => m.s.maxLines, {
  get_x1: (m, l) => m.xOf(l.x1, l.time),
  get_x2: (m, l) => m.xOf(l.x2, l.time),
  get_y1: (_, l) => l.y1,
  get_y2: (_, l) => l.y2,
})
objMethods.line!.get_price = {
  params: ['id', 'x'],
  build: (_, o) => {
    const id = o.num('id', nan)
    const xf = o.num('x', nan)
    return numX((m) => {
      const l = m.obj.lines.get(id(m))
      if (l === undefined || l.x1 === l.x2) return nan
      return l.y1 + ((l.y2 - l.y1) * (xf(m) - l.x1)) / (l.x2 - l.x1)
    })
  },
}
setters('line', lines, {
  set_x1: [['x'], (m, l, v) => void (l.x1 = m.barAt(v[0], xlocOf(l.time)))],
  set_x2: [['x'], (m, l, v) => void (l.x2 = m.barAt(v[0], xlocOf(l.time)))],
  set_y1: [['y'], (_, l, v) => void (l.y1 = v[0])],
  set_y2: [['y'], (_, l, v) => void (l.y2 = v[0])],
  set_xy1: [
    ['x', 'y'],
    (m, l, v) => {
      l.x1 = m.barAt(v[0], xlocOf(l.time))
      l.y1 = v[1]
    },
  ],
  set_xy2: [
    ['x', 'y'],
    (m, l, v) => {
      l.x2 = m.barAt(v[0], xlocOf(l.time))
      l.y2 = v[1]
    },
  ],
  set_xloc: [
    ['x1', 'x2', 'xloc'],
    (m, l, v) => {
      l.x1 = m.barAt(v[0], v[2])
      l.x2 = m.barAt(v[1], v[2])
      l.time = v[2] === xlocTime
    },
  ],
  set_extend: [['extend'], (_, l, v) => void (l.extend = toInt(v[0]))],
  set_color: [['color'], (_, l, v) => void (l.color = v[0])],
  set_style: [['style'], (_, l, v) => void (l.style = toInt(v[0]))],
  set_width: [['width'], (_, l, v) => void (l.width = v[0])],
})
objMethods.line!.set_first_point = pointSetter(lines, (l, at) => {
  l.x1 = at.bar
  l.y1 = at.price
})
objMethods.line!.set_second_point = pointSetter(lines, (l, at) => {
  l.x2 = at.bar
  l.y2 = at.price
})

// ---- line fills

objMethods.linefill!.new = {
  params: ['line1', 'line2', 'color'],
  build: (_, o) => {
    const line1 = o.num('line1', nan)
    const line2 = o.num('line2', nan)
    const color = o.num('color', nan)
    return objX('linefill', (m) => {
      const first = line1(m)
      const second = line2(m)
      const col = color(m)
      if (first === second || !m.obj.lines.has(first) || !m.obj.lines.has(second)) return nan
      const k = m.obj.fills
      m.budget.spend(k.order.length)
      k.prune((id) => {
        const f = m.obj.liveFill(id)
        return f === undefined || (f.first === first && f.second === second) || (f.first === second && f.second === first)
      })
      const id = m.newID()
      k.add(id, { first, second, color: col }, k.order.length + 1)
      return id
    })
  },
}
objMethods.linefill!.copy = {
  params: ['id'],
  build: (_, o) => {
    const id = o.num('id', nan)
    return objX('linefill', (m) => {
      const f = m.obj.liveFill(id(m))
      if (f === undefined) return nan
      const n = m.newID()
      m.obj.fills.add(n, { ...f }, m.obj.fills.order.length + 1)
      return n
    })
  },
}
objMethods.linefill!.delete = remover('id', (m) => m.obj.fills)
for (const key of ['first', 'second'] as const) {
  objMethods.linefill![key === 'first' ? 'get_line1' : 'get_line2'] = {
    params: ['id'],
    build: (_, o) => {
      const id = o.num('id', nan)
      return objX('line', (m) => m.obj.liveFill(id(m))?.[key] ?? nan)
    },
  }
}
setters('linefill', (m) => m.obj.fills, { set_color: [['color'], (_, f, v) => void (f.color = v[0])] })

// ---- boxes

const boxes: Store<BoxObj> = (m) => m.obj.boxes
const boxRest = [
  'border_color', 'border_width', 'border_style', 'extend', 'xloc', 'bgcolor', 'text', 'text_size', 'text_color', 'text_halign', 'text_valign', 'text_wrap',
  'text_font_family', 'force_overlay', 'text_formatting',
]

objMethods.box!.new = {
  params: ['left', 'top', 'right', 'bottom', ...boxRest],
  byPoint: ['top_left', 'bottom_right', ...boxRest],
  build: (_, o, pts) => {
    const lt = placeOf(o, pts, 'top_left', 'left', 'top')
    const rb = placeOf(o, pts, 'bottom_right', 'right', 'bottom')
    const xl = o.num('xloc', xlocIndex)
    const ext = o.num('extend', 0)
    const border = o.num('border_color', colors.blue)
    const bw = o.num('border_width', 1)
    const bs = o.num('border_style', LineSolid)
    const bg = o.num('bgcolor', colors.blue)
    const text = o.text('text')
    const tc = o.num('text_color', colors.black)
    const ts = o.num('text_size', 0)
    const ha = o.num('text_halign', AlignCenter)
    const va = o.num('text_valign', AlignCenter)
    const ov = o.flag('force_overlay')
    const a = place()
    const b = place()
    return objX('box', (m) => {
      const xloc = xl(m)
      lt(m, xloc, a)
      rb(m, xloc, b)
      const id = m.newID()
      m.obj.boxes.add(
        id,
        {
          left: a.bar, top: a.price, right: b.bar, bottom: b.price, border: border(m), borderWidth: bw(m), borderStyle: toInt(bs(m)),
          extend: toInt(ext(m)), bg: bg(m), text: text(m), textColor: tc(m), textSize: toInt(ts(m)), halign: toInt(ha(m)), valign: toInt(va(m)),
          overlay: ov(m), time: xloc === xlocTime,
        },
        m.s.maxBoxes,
      )
      return id
    })
  },
}
common('box', boxes, (m) => m.s.maxBoxes, {
  get_left: (m, b) => m.xOf(b.left, b.time),
  get_right: (m, b) => m.xOf(b.right, b.time),
  get_top: (_, b) => b.top,
  get_bottom: (_, b) => b.bottom,
})
setters('box', boxes, {
  set_left: [['left'], (m, b, v) => void (b.left = m.barAt(v[0], xlocOf(b.time)))],
  set_right: [['right'], (m, b, v) => void (b.right = m.barAt(v[0], xlocOf(b.time)))],
  set_top: [['top'], (_, b, v) => void (b.top = v[0])],
  set_bottom: [['bottom'], (_, b, v) => void (b.bottom = v[0])],
  set_lefttop: [
    ['left', 'top'],
    (m, b, v) => {
      b.left = m.barAt(v[0], xlocOf(b.time))
      b.top = v[1]
    },
  ],
  set_rightbottom: [
    ['right', 'bottom'],
    (m, b, v) => {
      b.right = m.barAt(v[0], xlocOf(b.time))
      b.bottom = v[1]
    },
  ],
  set_xloc: [
    ['left', 'right', 'xloc'],
    (m, b, v) => {
      b.left = m.barAt(v[0], v[2])
      b.right = m.barAt(v[1], v[2])
      b.time = v[2] === xlocTime
    },
  ],
  set_extend: [['extend'], (_, b, v) => void (b.extend = toInt(v[0]))],
  set_border_color: [['color'], (_, b, v) => void (b.border = v[0])],
  set_border_width: [['width'], (_, b, v) => void (b.borderWidth = v[0])],
  set_border_style: [['style'], (_, b, v) => void (b.borderStyle = toInt(v[0]))],
  set_bgcolor: [['color'], (_, b, v) => void (b.bg = v[0])],
  set_text: [['text'], (_, b, _v, s) => void (b.text = s)],
  set_text_color: [['text_color'], (_, b, v) => void (b.textColor = v[0])],
  set_text_size: [['text_size'], (_, b, v) => void (b.textSize = toInt(v[0]))],
  set_text_halign: [['text_halign'], (_, b, v) => void (b.halign = toInt(v[0]))],
  set_text_valign: [['text_valign'], (_, b, v) => void (b.valign = toInt(v[0]))],
})
objMethods.box!.get_text = textGetter(boxes)
objMethods.box!.set_top_left_point = pointSetter(boxes, (b, at) => {
  b.left = at.bar
  b.top = at.price
})
objMethods.box!.set_bottom_right_point = pointSetter(boxes, (b, at) => {
  b.right = at.bar
  b.bottom = at.price
})
for (const p of anyParams) objMethods.box!['set_' + p] = cosmetic('id', p)
// neither has a tooltip in Pine; OpenBar lets a script set one all the same
objMethods.line!.set_tooltip = cosmetic('id', 'tooltip')
objMethods.box!.set_tooltip = cosmetic('id', 'tooltip')

// ---- polylines

objMethods.polyline!.new = {
  params: ['points', 'curved', 'closed', 'xloc', 'line_color', 'fill_color', 'line_style', 'line_width', 'force_overlay'],
  build: (_, o) => {
    const points = o.num('points', nan)
    const xloc = o.num('xloc', xlocIndex)
    const curved = o.flag('curved')
    const closed = o.flag('closed')
    const lc = o.num('line_color', defaultPlotColor)
    const fc = o.num('fill_color', nan)
    const style = o.num('line_style', LineSolid)
    const width = o.num('line_width', 1)
    const ov = o.flag('force_overlay')
    return objX('polyline', (m) => {
      const a = points(m)
      if (a !== a) return nan
      const pts: Point[] = []
      const ids = m.array(a)
      m.budget.spend(ids.length)

      for (const id of ids) {
        const p = m.obj.points.get(id)
        if (p !== undefined) pts.push(p)
      }
      const id = m.newID()
      m.obj.polylines.add(
        id,
        {
          points: pts, curved: curved(m), closed: closed(m), lineColor: lc(m), fillColor: fc(m), lineStyle: toInt(style(m)), lineWidth: width(m),
          overlay: ov(m), xloc: xloc(m),
        },
        m.s.maxPolylines,
      )
      return id
    })
  },
}
objMethods.polyline!.delete = remover('id', (m) => m.obj.polylines)

// ---- tables

// Grids of cells placed at one of the chart's nine places (position.*), not at
// bars or prices. A script keeps its newest maxTables; one asking for more
// than maxTableCells cells stops it.
const maxTables = 40
const maxTableCells = 10_000

const tables: Store<TableObj> = (m) => m.obj.tables

const emptyCell = (): TableCell => ({ set: false, text: '', tooltip: '', width: 0, height: 0, textColor: nan, bg: nan, halign: 0, valign: 0, textSize: 0 })

/** The cell at the column and row a script gives, null for na or one outside
 *  the table. */
function cellAt(t: TableObj, col: number, row: number): number {
  if (col !== col || row !== row) return -1
  const c = Math.trunc(col)
  const r = Math.trunc(row)
  return c < 0 || r < 0 || c >= t.cols || r >= t.rows ? -1 : r * t.cols + c
}

objMethods.table!.new = {
  params: ['position', 'columns', 'rows', 'bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width', 'force_overlay'],
  build: (_, o) => {
    const pos = o.num('position', 2)
    const cols = o.num('columns', nan)
    const rows = o.num('rows', nan)
    const bg = o.num('bgcolor', nan)
    const frame = o.num('frame_color', nan)
    const fw = o.num('frame_width', 0)
    const border = o.num('border_color', nan)
    const bw = o.num('border_width', 0)
    const ov = o.flag('force_overlay')
    return objX('table', (m) => {
      const nc = cols(m)
      const nr = rows(m)
      if (!(nc >= 1 && nr >= 1 && nc * nr <= maxTableCells)) {
        m.fail(`table.new's table must have 1 to ${maxTableCells} cells, here ${show(nc)} columns by ${show(nr)} rows`)
      }
      const t: TableObj = {
        position: toInt(pos(m)), cols: Math.trunc(nc), rows: Math.trunc(nr), bg: bg(m), frame: frame(m), frameWidth: fw(m), border: border(m),
        borderWidth: bw(m), cells: [], merges: [], overlay: ov(m),
      }
      const n = t.cols * t.rows
      m.budget.spend(n)
      for (let i = 0; i < n; i++) t.cells.push(emptyCell())
      const id = m.newID()
      m.obj.tables.add(id, t, maxTables)
      return id
    })
  },
}
objMethods.table!.delete = remover('table_id', tables)
objMethods.table!.cell = {
  params: [
    'table_id', 'column', 'row', 'text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip',
    'text_font_family', 'text_formatting',
  ],
  build: (_, o) => {
    const id = o.num('table_id', nan)
    const col = o.num('column', nan)
    const row = o.num('row', nan)
    const text = o.text('text')
    const tip = o.text('tooltip')
    const w = o.num('width', 0)
    const h = o.num('height', 0)
    const tc = o.num('text_color', colors.black)
    const bg = o.num('bgcolor', nan)
    const ha = o.num('text_halign', AlignCenter)
    const va = o.num('text_valign', AlignCenter)
    const ts = o.num('text_size', 3)
    return voidX((m) => {
      const v = id(m)
      if (!m.obj.tables.has(v)) return
      const t = m.obj.tables.edit(v)!
      const at = cellAt(t, col(m), row(m))
      if (at < 0) return
      t.cells[at] = {
        set: true, text: text(m), tooltip: tip(m), width: w(m), height: h(m), textColor: tc(m), bg: bg(m), halign: toInt(ha(m)), valign: toInt(va(m)),
        textSize: toInt(ts(m)),
      }
    })
  },
}
// The cell setters, by the parameter each takes: cell_set_text sets text.
const cellSetters: Record<string, (c: TableCell, v: number, s: string) => void> = {
  text: (c, _, s) => void (c.text = s),
  tooltip: (c, _, s) => void (c.tooltip = s),
  bgcolor: (c, v) => void (c.bg = v),
  text_color: (c, v) => void (c.textColor = v),
  text_size: (c, v) => void (c.textSize = toInt(v)),
  text_halign: (c, v) => void (c.halign = toInt(v)),
  text_valign: (c, v) => void (c.valign = toInt(v)),
  width: (c, v) => void (c.width = v),
  height: (c, v) => void (c.height = v),
}
for (const [param, set] of Object.entries(cellSetters)) {
  objMethods.table!['cell_set_' + param] = {
    params: ['table_id', 'column', 'row', param],
    build: (_, o) => {
      const id = o.num('table_id', nan)
      const col = o.num('column', nan)
      const row = o.num('row', nan)
      const v = textParams.has(param) ? () => nan : o.num(param, nan)
      const s = o.text(param)
      return voidX((m) => {
        const t = m.obj.tables.edit(id(m))
        if (t === undefined) return
        const at = cellAt(t, col(m), row(m))
        if (at < 0) return
        const c = t.cells[at]
        if (!c.set) Object.assign(c, { set: true, textColor: colors.black, bg: nan, halign: AlignCenter, valign: AlignCenter, textSize: 3 })
        set(c, v(m), s(m))
      })
    },
  }
}
objMethods.table!.cell_set_text_font_family = cosmetic('table_id', 'column', 'row', 'text_font_family')
objMethods.table!.cell_set_text_formatting = cosmetic('table_id', 'column', 'row', 'text_formatting')
// The table's setters, likewise: set_bgcolor sets bgcolor.
const tableSetters: Record<string, (t: TableObj, v: number) => void> = {
  position: (t, v) => void (t.position = toInt(v)),
  bgcolor: (t, v) => void (t.bg = v),
  frame_color: (t, v) => void (t.frame = v),
  frame_width: (t, v) => void (t.frameWidth = v),
  border_color: (t, v) => void (t.border = v),
  border_width: (t, v) => void (t.borderWidth = v),
}
for (const [param, set] of Object.entries(tableSetters)) {
  objMethods.table!['set_' + param] = {
    params: ['table_id', param],
    build: (_, o) => {
      const id = o.num('table_id', nan)
      const v = o.num(param, nan)
      return voidX((m) => {
        const t = m.obj.tables.edit(id(m))
        if (t !== undefined) set(t, v(m))
      })
    },
  }
}

/** The cells from c0, r0 to c1, r1 that are in t, in order; null for none. */
function span(t: TableObj, c0: number, r0: number, c1: number, r1: number): TableMerge | null {
  if (c0 !== c0 || r0 !== r0) return null
  if (c1 !== c1) c1 = c0
  if (r1 !== r1) r1 = r0
  const g = {
    col0: Math.max(Math.trunc(Math.min(c0, c1)), 0),
    row0: Math.max(Math.trunc(Math.min(r0, r1)), 0),
    col1: Math.min(Math.trunc(Math.max(c0, c1)), t.cols - 1),
    row1: Math.min(Math.trunc(Math.max(r0, r1)), t.rows - 1),
  }
  return g.col0 <= g.col1 && g.row0 <= g.row1 ? g : null
}

const overlaps = (g: TableMerge, h: TableMerge) => g.col0 <= h.col1 && h.col0 <= g.col1 && g.row0 <= h.row1 && h.row0 <= g.row1

function spanned(name: string, act: (t: TableObj, g: TableMerge) => void) {
  objMethods.table![name] = {
    params: ['table_id', 'start_column', 'start_row', 'end_column', 'end_row'],
    build: (_, o) => {
      const id = o.num('table_id', nan)
      const [c0, r0, c1, r1] = ['start_column', 'start_row', 'end_column', 'end_row'].map((p) => o.num(p, nan))
      return voidX((m) => {
        const t = m.obj.tables.edit(id(m))
        if (t === undefined) return
        const g = span(t, c0(m), r0(m), c1(m), r1(m))
        if (g !== null) act(t, g)
      })
    },
  }
}
spanned('clear', (t, g) => {
  for (let r = g.row0; r <= g.row1; r++) for (let c = g.col0; c <= g.col1; c++) t.cells[r * t.cols + c] = emptyCell()
  t.merges = t.merges.filter((o) => !overlaps(g, o))
})
spanned('merge_cells', (t, g) => {
  if ((g.col0 === g.col1 && g.row0 === g.row1) || t.merges.some((o) => overlaps(g, o))) return
  t.merges.push(g)
})

// ---- points

const pointParams: Record<string, string[] | undefined> = {
  new: ['time', 'index', 'price'],
  now: ['price'],
  from_index: ['index', 'price'],
  from_time: ['time', 'price'],
  copy: ['id'],
}

/** Compiles chart.point.name. */
export function pointCall(c: Compiler, name: string, raw: Argv[], t: Span): Cx {
  const params = Object.hasOwn(pointParams, name) ? pointParams[name] : undefined
  if (!params) return bad(t, `Unknown function chart.point.${name}`)
  const fn = 'chart.point.' + name
  const o = new ObjArgs(params, bindArgs(fn, raw, params))
  const wrong = o.misfit()
  if (wrong) bad(wrong.v.tok ?? t, `${fn}'s arguments must be numbers`)
  c.s.objects = true
  c.s.points = true
  const tf = o.num('time', nan)
  const xf = o.num('index', nan)
  const pf = o.num('price', nan)
  if (name === 'now') {
    const price = given(o.get('price')) ? pf : (m: Machine) => m.C[m.i]
    return objX('chart.point', (m) => m.addPoint({ index: m.i, time: m.T[m.i], price: price(m) }))
  }
  if (name === 'copy') {
    const id = o.num('id', nan)
    return objX('chart.point', (m) => {
      const p = m.obj.points.get(id(m))
      return p === undefined ? nan : m.addPoint(p)
    })
  }
  return objX('chart.point', (m) => m.addPoint({ index: xf(m), time: tf(m), price: pf(m) }))
}

// ---- constants

/** v, text from enumCodes, as its number; other values as they are. Other text
 *  is as if not given, its parameter's default, or na when it is only known on
 *  a bar. */
export function enumNum(v: Cx): Cx {
  if (v.k !== kStr) return v
  if (v.konst) {
    const n = enumCodes.get(v.ks)
    if (n === undefined) return bad(v.tok, `"${v.ks}" is not one of the values this argument takes`)
    const k = konstX(n)
    k.tok = v.tok
    return k
  }
  const s = v.s
  const out = numX((m) => enumCodes.get(s(m)) ?? nan)
  out.tok = v.tok
  out.simple = v.simple
  return out
}

for (const [name, [text]] of Object.entries(enums)) builtinVars[name] = () => strX(text)

// label.all and the others: an array of the ids, the oldest first.
const all: Record<string, (m: Machine) => number[]> = {
  label: (m) => m.obj.labels.order,
  line: (m) => m.obj.lines.order,
  box: (m) => m.obj.boxes.order,
  polyline: (m) => m.obj.polylines.order,
  table: (m) => m.obj.tables.order,
  linefill: (m) => m.obj.fills.order.filter((id) => m.obj.liveFill(id) !== undefined),
}
for (const [kind, ids] of Object.entries(all)) {
  builtinVars[kind + '.all'] = (c) => {
    c.s.arrays = true
    const out = numX((m) => m.newArray(ids(m).slice(), false))
    out.ref = arrRef(kind)
    return out
  }
}
