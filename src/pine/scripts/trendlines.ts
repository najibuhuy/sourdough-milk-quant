// trendlines.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `// This source code is subject to the terms of the Mozilla Public License 2.0 at https://mozilla.org/MPL/2.0/
// © DojiEmoji — adapted for OpenBar's Pine v6 engine.
// Ported from https://www.tradingview.com/script/xYaiqwD8-Auto-Trendline-Indicator-based-on-fractals/

//@version=6
indicator("Auto Trendlines", "Trendlines", overlay = true, max_lines_count = 500)

// ---------------------------------------------------------------------------
// Fractals
// ---------------------------------------------------------------------------
var string G_FRACT = "Fractals"
int n = input.int(10, "Fractal period", minval = 2, maxval = 100, group = G_FRACT, tooltip = "A high/low over this many bars on each side counts as a fractal; confirmed fractals are drawn back at their own bar.")
bool showHL = input.bool(true, "HL higher low", group = G_FRACT)
color colHL = input.color(#089981, "HL color", group = G_FRACT, inline = "hl")
bool showLL = input.bool(false, "LL lower low", group = G_FRACT)
color colLL = input.color(color.gray, "LL color", group = G_FRACT, inline = "ll")
bool showLH = input.bool(true, "LH lower high", group = G_FRACT)
color colLH = input.color(#F23645, "LH color", group = G_FRACT, inline = "lh")
bool showHH = input.bool(false, "HH higher high", group = G_FRACT)
color colHH = input.color(color.gray, "HH color", group = G_FRACT, inline = "hh")

// ---------------------------------------------------------------------------
// Auto trendlines
// ---------------------------------------------------------------------------
var string G_LINE = "Auto Trendlines"
int keepPairs = input.int(3, "Line pairs to keep", minval = 1, maxval = 100, group = G_LINE, tooltip = "Recent lines per direction: the newest is highlighted, older ones fade.")
color recentColor = input.color(color.purple, "Recent line", group = G_LINE, inline = "recent")
int recentWidth = input.int(2, "Recent width", minval = 1, maxval = 5, group = G_LINE, inline = "recent")
color prevColor = input.color(color.new(color.gray, 50), "Historical line", group = G_LINE, inline = "prev")
int prevWidth = input.int(1, "Historical width", minval = 1, maxval = 5, group = G_LINE, inline = "prev")
string extendMode = input.string("Right", "Extend lines", options = ["Right", "Both ways"], group = G_LINE)
int strExtend = extendMode == "Both ways" ? extend.both : extend.right
bool showCrosses = input.bool(false, "Show crosses", group = G_LINE, tooltip = "Mark when close crosses the most recent upper/lower trendline.")

// Joins the two newest fractals of a kind, and deletes the old lines past the number kept.
drawTrend(array<line> arr, int x1, float y1, int x2, float y2) =>
    if not na(x1) and not na(y1) and not na(x2) and not na(y2)
        line ln = line.new(x1, y1, x2, y2, xloc.bar_index, strExtend, color = recentColor, width = recentWidth)
        arr.unshift(ln)
        if arr.size() > 1
            line.set_color(arr.get(1), prevColor)
            line.set_width(arr.get(1), prevWidth)
        while arr.size() > keepPairs
            line.delete(arr.pop())

var float recentDn1 = na
var int iRecentDn1 = na
var float recentDn2 = na
var int iRecentDn2 = na
var float recentUp1 = na
var int iRecentUp1 = na
var float recentUp2 = na
var int iRecentUp2 = na
var array<line> lnDn = array.new<line>()
var array<line> lnUp = array.new<line>()

// [1] leaves out the bar that confirms, so the line does not move with the live price.
float ph = ta.pivothigh(n, n)[1]
float pl = ta.pivotlow(n, n)[1]
bool upFract = not na(ph)
bool downFract = not na(pl)

if downFract
    recentDn2 := recentDn1
    iRecentDn2 := iRecentDn1
    recentDn1 := low[n + 1]
    iRecentDn1 := bar_index - n - 1
    drawTrend(lnDn, iRecentDn2, recentDn2, iRecentDn1, recentDn1)

if upFract
    recentUp2 := recentUp1
    iRecentUp2 := iRecentUp1
    recentUp1 := high[n + 1]
    iRecentUp1 := bar_index - n - 1
    drawTrend(lnUp, iRecentUp2, recentUp2, iRecentUp1, recentUp1)

alertcondition(upFract or downFract, title = "New trendline formed", message = "New trendline formed")

// ---------------------------------------------------------------------------
// Fractal markers
// ---------------------------------------------------------------------------
float hh = upFract and not na(recentUp2) and recentUp1 > recentUp2 ? high[n + 1] : na
float lh = upFract and not na(recentUp2) and recentUp1 < recentUp2 ? high[n + 1] : na
float hl = downFract and not na(recentDn2) and recentDn1 > recentDn2 ? low[n + 1] : na
float ll = downFract and not na(recentDn2) and recentDn1 < recentDn2 ? low[n + 1] : na

plotshape(showHH and not na(hh), style = shape.circle, size = size.tiny, offset = -(n + 1), title = "HH", text = "HH", location = location.abovebar, textcolor = colHH, color = na, editable = false)
plotshape(showLH and not na(lh), style = shape.circle, size = size.tiny, offset = -(n + 1), title = "LH", text = "LH", location = location.abovebar, textcolor = colLH, color = na, editable = false)
plotshape(showHL and not na(hl), style = shape.circle, size = size.tiny, offset = -(n + 1), title = "HL", text = "HL", location = location.belowbar, textcolor = colHL, color = na, editable = false)
plotshape(showLL and not na(ll), style = shape.circle, size = size.tiny, offset = -(n + 1), title = "LL", text = "LL", location = location.belowbar, textcolor = colLL, color = na, editable = false)

// ---------------------------------------------------------------------------
// Crosses of the most recent support / resistance trendlines
// ---------------------------------------------------------------------------
getSlope(int xA, float yA, int xB, float yB) =>
    (yB - yA) / (xB - xA)

float mDn = getSlope(iRecentDn2, recentDn2, iRecentDn1, recentDn1)
float yDn = mDn * (bar_index - iRecentDn1) + recentDn1
float mUp = getSlope(iRecentUp2, recentUp2, iRecentUp1, recentUp1)
float yUp = mUp * (bar_index - iRecentUp1) + recentUp1

// The bar before is held against the line of now too: when a new fractal changes the line, a price that did not go through it is no cross.
crossed(float y, float m) =>
    close > y and close[1] <= y - m or close < y and close[1] >= y - m
bool crossUpper = crossed(yUp, mUp)
bool crossLower = crossed(yDn, mDn)
plotshape(showCrosses and crossUpper, title = "Upper trendline crossed", style = shape.xcross, location = location.belowbar, color = color.new(color.blue, 50), size = size.small)
plotshape(showCrosses and crossLower, title = "Lower trendline crossed", style = shape.xcross, location = location.abovebar, color = color.new(#F23645, 50), size = size.small)

alertcondition(crossUpper or crossLower, title = "Trendline crossed", message = "Trendline crossed")
`
