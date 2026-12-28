// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// Pine's constants that several modules share, and the numbers the drawn ones
// go by.

import {
  LocAboveBar, LocAbsolute, LocBelowBar, LocBottom, LocTop, ShapeArrowDown, ShapeArrowUp, ShapeChar, ShapeCircle, ShapeCross, ShapeDiamond, ShapeFlag,
  ShapeLabelDown, ShapeLabelUp, ShapeSquare, ShapeTriangleDown, ShapeTriangleUp, ShapeXCross, xlocIndex, xlocTime,
} from './core'

export const colors: Record<string, number> = {
  aqua: 0x00bcd4ff, black: 0x363a45ff, blue: 0x2196f3ff, fuchsia: 0xe040fbff, gray: 0x787b86ff, green: 0x4caf50ff, lime: 0x00e676ff,
  maroon: 0x880e4fff, navy: 0x311b92ff, olive: 0x808000ff, orange: 0xff9800ff, purple: 0x9c27b0ff, red: 0xff5252ff, silver: 0xb2b5beff,
  teal: 0x00897bff, white: 0xffffffff, yellow: 0xffeb3bff,
}

export const defaultPlotColor = 0x2962ffff
export const defaultHlineColor = 0x787b86ff

export const LineSolid = 0
export const LineDashed = 1
export const LineDotted = 2
// Solid, with an arrow at the first point, the second, or both.
export const LineArrowLeft = 10
export const LineArrowRight = 11
export const LineArrowBoth = 12

// Label styles past the shapes, which a label takes too.
export const LabelNone = ShapeChar + 1
export const LabelCenter = ShapeChar + 2
export const LabelLeft = ShapeChar + 3
export const LabelRight = ShapeChar + 4
export const LabelUpperLeft = ShapeChar + 5
export const LabelUpperRight = ShapeChar + 6
export const LabelLowerLeft = ShapeChar + 7
export const LabelLowerRight = ShapeChar + 8

export const AlignLeft = 0
export const AlignCenter = 1
export const AlignRight = 2
export const AlignTop = 3
export const AlignBottom = 4

/** The constants that TradingView has as text, as size.small and
 *  line.style_dashed: by name, that text, TradingView's own, and the number it
 *  goes by here. Text, a script can keep one in a string, a field or an
 *  input's options; the parameters of enumParams read it back as its number. */
export const enums: Record<string, [text: string, code: number]> = {
  'size.auto': ['auto', 0], 'size.tiny': ['tiny', 1], 'size.small': ['small', 2], 'size.normal': ['normal', 3], 'size.large': ['large', 4],
  'size.huge': ['huge', 5],
  'shape.triangleup': ['shape_triangle_up', ShapeTriangleUp], 'shape.triangledown': ['shape_triangle_down', ShapeTriangleDown],
  'shape.circle': ['shape_circle', ShapeCircle], 'shape.cross': ['shape_cross', ShapeCross], 'shape.xcross': ['shape_xcross', ShapeXCross],
  'shape.arrowup': ['shape_arrow_up', ShapeArrowUp], 'shape.arrowdown': ['shape_arrow_down', ShapeArrowDown],
  'shape.labelup': ['shape_label_up', ShapeLabelUp], 'shape.labeldown': ['shape_label_down', ShapeLabelDown],
  'shape.square': ['shape_square', ShapeSquare], 'shape.diamond': ['shape_diamond', ShapeDiamond], 'shape.flag': ['shape_flag', ShapeFlag],
  'location.abovebar': ['AboveBar', LocAboveBar], 'location.belowbar': ['BelowBar', LocBelowBar], 'location.top': ['Top', LocTop],
  'location.bottom': ['Bottom', LocBottom], 'location.absolute': ['Absolute', LocAbsolute],
  'label.style_none': ['none', LabelNone], 'label.style_text_outline': ['none', LabelNone], 'label.style_label_center': ['label_center', LabelCenter],
  'label.style_label_left': ['label_left', LabelLeft], 'label.style_label_right': ['label_right', LabelRight],
  'label.style_label_up': ['label_up', ShapeLabelUp], 'label.style_label_down': ['label_down', ShapeLabelDown],
  'label.style_label_upper_left': ['label_upper_left', LabelUpperLeft], 'label.style_label_upper_right': ['label_upper_right', LabelUpperRight],
  'label.style_label_lower_left': ['label_lower_left', LabelLowerLeft], 'label.style_label_lower_right': ['label_lower_right', LabelLowerRight],
  'label.style_xcross': ['xcross', ShapeXCross], 'label.style_cross': ['cross', ShapeCross], 'label.style_circle': ['circle', ShapeCircle],
  'label.style_triangleup': ['triangleup', ShapeTriangleUp], 'label.style_triangledown': ['triangledown', ShapeTriangleDown],
  'label.style_arrowup': ['arrowup', ShapeArrowUp], 'label.style_arrowdown': ['arrowdown', ShapeArrowDown],
  'label.style_square': ['square', ShapeSquare], 'label.style_diamond': ['diamond', ShapeDiamond], 'label.style_flag': ['flag', ShapeFlag],
  'line.style_solid': ['solid', LineSolid], 'line.style_dashed': ['dashed', LineDashed], 'line.style_dotted': ['dotted', LineDotted],
  'line.style_arrow_left': ['arrow_left', LineArrowLeft], 'line.style_arrow_right': ['arrow_right', LineArrowRight],
  'line.style_arrow_both': ['arrow_both', LineArrowBoth],
  'extend.none': ['n', 0], 'extend.left': ['l', 1], 'extend.right': ['r', 2], 'extend.both': ['b', 3],
  'text.align_left': ['left', AlignLeft], 'text.align_center': ['center', AlignCenter], 'text.align_right': ['right', AlignRight],
  'text.align_top': ['top', AlignTop], 'text.align_bottom': ['bottom', AlignBottom],
  'yloc.price': ['pr', LocAbsolute], 'yloc.abovebar': ['ab', LocAboveBar], 'yloc.belowbar': ['bl', LocBelowBar],
  'xloc.bar_index': ['bi', xlocIndex], 'xloc.bar_time': ['bt', xlocTime],
  'position.top_left': ['top_left', 0], 'position.top_center': ['top_center', 1], 'position.top_right': ['top_right', 2],
  'position.middle_left': ['middle_left', 3], 'position.middle_center': ['middle_center', 4], 'position.middle_right': ['middle_right', 5],
  'position.bottom_left': ['bottom_left', 6], 'position.bottom_center': ['bottom_center', 7], 'position.bottom_right': ['bottom_right', 8],
}

/** The numbers of enums by their text. */
export const enumCodes = new Map<string, number>(Object.values(enums))

/** The parameters that take one of enumCodes. */
export const enumParams = new Set([
  'style', 'size', 'shape', 'location', 'extend', 'xloc', 'yloc', 'textalign', 'text_size', 'text_halign', 'text_valign', 'border_style', 'line_style',
  'position',
])
