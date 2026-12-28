// smc.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Smart Money Concepts", "SMC", overlay = true, max_lines_count = 300, max_boxes_count = 200, max_labels_count = 300)

// The order and the meaning of the first six inputs must stay: saved settings go by their places. New ones go after them.
swingLen = input.int(5, "Swing length", minval = 2, maxval = 50, tooltip = "An internal high or low has this many lower or higher bars on each side, so it is confirmed this many closes after it.")
showStructure = input.bool(true, "Show BOS / CHoCH")
showFVG = input.bool(true, "Show Fair Value Gaps (FVG)")
showOB = input.bool(true, "Show Order Blocks (OB)")
bullColor = input.color(#089981, "Bullish color")
bearColor = input.color(#F23645, "Bearish color")

showInternal = input.bool(true, "Internal structure (dashed)", group = "Market structure")
showSwing = input.bool(true, "Swing structure (solid)", group = "Market structure")
bigLen = input.int(50, "Swing structure length", minval = 10, maxval = 200, group = "Market structure", tooltip = "A swing high or low is the highest or lowest of this many bars to its left.")
bigConfirm = input.int(10, "Swing confirmation bars", minval = 2, maxval = 50, group = "Market structure", tooltip = "A swing high or low is confirmed this many closes after it. Fewer confirm it sooner, and it gives way to a later one more often.")
showPoints = input.bool(false, "Mark HH / HL / LH / LL", group = "Market structure")
obKeep = input.int(3, "Order blocks kept per side", minval = 1, maxval = 10, group = "Order blocks", tooltip = "An order block fades once price has touched it and goes once a bar closes through it.")
fvgKeep = input.int(3, "Gaps kept per side", minval = 1, maxval = 10, group = "Fair value gaps", tooltip = "A gap narrows as price fills it and goes once it is filled.")
fvgMin = input.float(0.25, "Smallest gap (× ATR)", minval = 0, step = 0.05, group = "Fair value gaps")
showEqual = input.bool(true, "Equal highs / lows (EQH / EQL)", group = "Liquidity")
equalTol = input.float(0.1, "Equal within (× ATR)", minval = 0, step = 0.05, group = "Liquidity")
showSweep = input.bool(true, "Liquidity sweeps", group = "Liquidity", tooltip = "A wick past a swing point or equal highs or lows, with the close back inside.")
showDay = input.bool(true, "Previous day high / low (PDH / PDL)", group = "Key levels", tooltip = "Shown below the daily interval, once the previous day's bars are loaded from its first.")
showWeek = input.bool(false, "Previous week high / low (PWH / PWL)", group = "Key levels", tooltip = "Shown below the weekly interval, once the previous week's bars are loaded from its first.")
showRange = input.bool(false, "Premium / discount zones", group = "Key levels", tooltip = "Between the latest swing high and swing low: above the middle is premium, below it is discount.")

type Level
    float price = na
    int bar = na
    bool broken = true
    bool swept = false

type Zone
    box area
    float top
    float bottom
    int side
    bool touched = false

// Structure, order blocks, gaps and sweeps are only noted as a bar closes: what is drawn does not go away as the newest bar moves.
bool closed = barstate.isconfirmed
atr = ta.atr(14)
smallHigh = ta.pivothigh(swingLen, swingLen)
smallLow = ta.pivotlow(swingLen, swingLen)
bigHigh = ta.pivothigh(bigLen, bigConfirm)
bigLow = ta.pivotlow(bigLen, bigConfirm)

var Level intHigh = Level.new()
var Level intLow = Level.new()
var Level bigTop = Level.new()
var Level bigBottom = Level.new()
var Level equalTop = Level.new()
var Level equalBottom = Level.new()
var int intTrend = 0
var int bigTrend = 0
var float rangeTop = na
var float rangeBottom = na
var int rangeTopBar = na
var int rangeBottomBar = na
var array<Zone> blocks = array.new<Zone>()
var array<Zone> gaps = array.new<Zone>()

tone(int side) => side > 0 ? bullColor : bearColor

mark(int bar, float price, string txt, int side, bool above, string sz) =>
    label.new(bar, price, txt, color = color.new(tone(side), 100), style = above ? label.style_label_down : label.style_label_up, textcolor = tone(side), size = sz)

// The close goes past lv: with the trend it is a BOS, against it a CHoCH.
drawBreak(Level lv, int side, int trend, bool big) =>
    line.new(lv.bar, lv.price, bar_index, lv.price, color = big ? tone(side) : color.new(tone(side), 35), style = big ? line.style_solid : line.style_dashed, width = 1)
    mark(int((lv.bar + bar_index) / 2), lv.price, trend == -side ? "CHoCH" : "BOS", side, side > 0, big ? size.normal : size.tiny)

// Past keep zones on a side, the oldest goes.
trim(array<Zone> zones, int side, int keep) =>
    int n = 0
    for z in zones
        if z.side == side
            n += 1
    if n > keep
        for i = 0 to zones.size() - 1
            Zone z = zones.get(i)
            if z.side == side
                z.area.delete()
                zones.remove(i)
                break

// Near the start of the move that led to the break, the last candle against it is the order block.
addBlock(Level lv, int side, bool big) =>
    int span = math.min(bar_index - lv.bar, 300)
    int origin = 0
    for k = 0 to span
        if side > 0 ? low[k] < low[origin] : high[k] > high[origin]
            origin := k
    int at = origin
    for k = origin to math.min(origin + 5, bar_index)
        if side > 0 ? close[k] < open[k] : close[k] > open[k]
            at := k
            break
    float top = high[at]
    float bottom = low[at]
    bool known = false
    for z in blocks
        if z.side == side and z.top == top and z.bottom == bottom
            known := true
    if not known and (side > 0 ? close > top : close < bottom)
        // Older blocks that overlap the new one go, so they do not pile up.
        if blocks.size() > 0
            for i = blocks.size() - 1 to 0
                Zone z = blocks.get(i)
                if z.side == side and z.bottom < top and z.top > bottom
                    z.area.delete()
                    blocks.remove(i)
        box area = box.new(bar_index - at, top, bar_index, bottom, border_color = color.new(tone(side), 40), border_width = big ? 2 : 1, bgcolor = color.new(tone(side), 85), text = "OB", text_color = tone(side), text_size = size.tiny, text_halign = text.align_right, text_valign = text.align_center)
        blocks.push(Zone.new(area, top, bottom, side))
        trim(blocks, side, obKeep)

addGap(int side, float top, float bottom) =>
    box area = box.new(bar_index - 2, top, bar_index, bottom, border_color = color.new(tone(side), 75), border_width = 1, bgcolor = color.new(tone(side), 90), text = "FVG", text_color = color.new(tone(side), 30), text_size = size.tiny, text_halign = text.align_center, text_valign = text.align_center)
    gaps.push(Zone.new(area, top, bottom, side))
    trim(gaps, side, fvgKeep)

// A wick goes past lv and the close comes back inside; each level counts once.
sweep(Level lv, int side) =>
    bool hit = not lv.broken and not lv.swept and (side > 0 ? low < lv.price and close > lv.price : high > lv.price and close < lv.price)
    if hit
        lv.swept := true
        line.new(lv.bar, lv.price, bar_index, lv.price, color = color.new(tone(side), 20), style = line.style_dotted, width = 1)
        mark(bar_index, side > 0 ? low : high, "Sweep", side, side < 0, size.tiny)
    hit

if closed
    // Swing points: ta.pivothigh / ta.pivotlow wait for the bars on the right to close, and the mark goes back on the bar of the point.
    if not na(smallHigh)
        int at = bar_index - swingLen
        if showEqual and not intHigh.broken and math.abs(smallHigh - intHigh.price) <= atr * equalTol
            line.new(intHigh.bar, intHigh.price, at, smallHigh, color = color.new(bearColor, 20), style = line.style_dotted, width = 1)
            mark(int((intHigh.bar + at) / 2), math.max(smallHigh, intHigh.price), "EQH", -1, true, size.tiny)
            equalTop := Level.new(math.max(smallHigh, intHigh.price), at, false)
        intHigh := Level.new(smallHigh, at, false)
    if not na(smallLow)
        int at = bar_index - swingLen
        if showEqual and not intLow.broken and math.abs(smallLow - intLow.price) <= atr * equalTol
            line.new(intLow.bar, intLow.price, at, smallLow, color = color.new(bullColor, 20), style = line.style_dotted, width = 1)
            mark(int((intLow.bar + at) / 2), math.min(smallLow, intLow.price), "EQL", 1, false, size.tiny)
            equalBottom := Level.new(math.min(smallLow, intLow.price), at, false)
        intLow := Level.new(smallLow, at, false)
    if not na(bigHigh)
        int at = bar_index - bigConfirm
        if showPoints and not na(bigTop.price)
            mark(at, bigHigh, bigHigh > bigTop.price ? "HH" : "LH", -1, true, size.small)
        bigTop := Level.new(bigHigh, at, false)
        rangeTop := bigHigh
        rangeTopBar := at
    if not na(bigLow)
        int at = bar_index - bigConfirm
        if showPoints and not na(bigBottom.price)
            mark(at, bigLow, bigLow < bigBottom.price ? "LL" : "HL", 1, false, size.small)
        bigBottom := Level.new(bigLow, at, false)
        rangeBottom := bigLow
        rangeBottomBar := at
    if high > rangeTop
        rangeTop := high
        rangeTopBar := bar_index
    if low < rangeBottom
        rangeBottom := low
        rangeBottomBar := bar_index

    // Sweeps are looked for before breaks: a close past the level is a break.
    if showSweep
        if not sweep(bigTop, -1)
            sweep(equalTop, -1)
        if not sweep(bigBottom, 1)
            sweep(equalBottom, 1)
    if close > equalTop.price
        equalTop.broken := true
    if close < equalBottom.price
        equalBottom.broken := true

    // The order blocks and gaps there are first meet this bar, then what it makes is added.
    if blocks.size() > 0
        for i = blocks.size() - 1 to 0
            Zone z = blocks.get(i)
            if z.side > 0 ? close < z.bottom : close > z.top
                z.area.delete()
                blocks.remove(i)
            else if not z.touched and (z.side > 0 ? low <= z.top : high >= z.bottom)
                z.touched := true
                z.area.set_bgcolor(color.new(tone(z.side), 94))
                z.area.set_border_color(color.new(tone(z.side), 70))
    if gaps.size() > 0
        for i = gaps.size() - 1 to 0
            Zone z = gaps.get(i)
            if z.side > 0 ? low <= z.bottom : high >= z.top
                z.area.delete()
                gaps.remove(i)
            else if z.side > 0 and low < z.top
                z.top := low
                z.area.set_top(low)
            else if z.side < 0 and high > z.bottom
                z.bottom := high
                z.area.set_bottom(high)

    // Breaks: when the swing and the internal structure break at the same price at once, only the swing one is drawn.
    bool bigUp = not bigTop.broken and close > bigTop.price
    bool bigDown = not bigBottom.broken and close < bigBottom.price
    if bigUp
        if showStructure and showSwing
            drawBreak(bigTop, 1, bigTrend, true)
        if showOB and showSwing
            addBlock(bigTop, 1, true)
        bigTrend := 1
        bigTop.broken := true
    if bigDown
        if showStructure and showSwing
            drawBreak(bigBottom, -1, bigTrend, true)
        if showOB and showSwing
            addBlock(bigBottom, -1, true)
        bigTrend := -1
        bigBottom.broken := true
    if not intHigh.broken and close > intHigh.price
        if showStructure and showInternal and not (bigUp and showSwing and intHigh.price == bigTop.price)
            drawBreak(intHigh, 1, intTrend, false)
        if showOB and showInternal
            addBlock(intHigh, 1, false)
        intTrend := 1
        intHigh.broken := true
    if not intLow.broken and close < intLow.price
        if showStructure and showInternal and not (bigDown and showSwing and intLow.price == bigBottom.price)
            drawBreak(intLow, -1, intTrend, false)
        if showOB and showInternal
            addBlock(intLow, -1, false)
        intTrend := -1
        intLow.broken := true

    // A gap of three candles: the middle one has to close past its edge.
    if showFVG and bar_index >= 2 and not na(atr)
        if low - high[2] > atr * fvgMin and close[1] > high[2]
            addGap(1, low, high[2])
        if low[2] - high > atr * fvgMin and close[1] < low[2]
            addGap(-1, low[2], high)

// The previous day's and week's high and low only count when that stretch is on the chart from its first bar.
type Period
    float top = na
    float bottom = na
    float lastTop = na
    float lastBottom = na
    int start = na
    bool whole = false

advance(Period p, bool changed) =>
    if changed
        p.lastTop := p.whole ? p.top : na
        p.lastBottom := p.whole ? p.bottom : na
        p.whole := true
        p.top := high
        p.bottom := low
        p.start := bar_index
    else
        p.top := math.max(nz(p.top, high), high)
        p.bottom := math.min(nz(p.bottom, low), low)

var Period day = Period.new()
var Period week = Period.new()
advance(day, timeframe.change("D") and bar_index > 0)
advance(week, timeframe.change("W") and bar_index > 0)

var line dayTop = na
var line dayBottom = na
var line weekTop = na
var line weekBottom = na
var label dayTopName = na
var label dayBottomName = na
var label weekTopName = na
var label weekBottomName = na
var box premium = na
var box discount = na
var line middle = na

const color KEY = #787B86

keyLine(line old, int from, float price) =>
    old.delete()
    na(price) ? line(na) : line.new(from, price, bar_index + 6, price, color = KEY, style = line.style_dashed, width = 1)

keyName(label old, int from, float price, string txt, bool above) =>
    old.delete()
    na(price) ? label(na) : label.new(from + 2, price, txt, color = color.new(KEY, 100), style = above ? label.style_label_down : label.style_label_up, textcolor = KEY, size = size.tiny)

if barstate.islast
    for z in blocks
        z.area.set_right(bar_index + 6)
    for z in gaps
        z.area.set_right(bar_index + 6)
    if showDay and timeframe.isintraday
        dayTop := keyLine(dayTop, day.start, day.lastTop)
        dayBottom := keyLine(dayBottom, day.start, day.lastBottom)
        dayTopName := keyName(dayTopName, day.start, day.lastTop, "PDH", true)
        dayBottomName := keyName(dayBottomName, day.start, day.lastBottom, "PDL", false)
    if showWeek and (timeframe.isintraday or timeframe.isdaily)
        weekTop := keyLine(weekTop, week.start, week.lastTop)
        weekBottom := keyLine(weekBottom, week.start, week.lastBottom)
        weekTopName := keyName(weekTopName, week.start, week.lastTop, "PWH", true)
        weekBottomName := keyName(weekBottomName, week.start, week.lastBottom, "PWL", false)
    if showRange and not na(rangeTop) and not na(rangeBottom)
        premium.delete()
        discount.delete()
        middle.delete()
        int from = math.min(rangeTopBar, rangeBottomBar)
        float mid = (rangeTop + rangeBottom) / 2
        premium := box.new(from, rangeTop, bar_index + 6, mid, border_color = color.new(bearColor, 100), bgcolor = color.new(bearColor, 94), text = "Premium", text_color = color.new(bearColor, 30), text_size = size.small, text_halign = text.align_left, text_valign = text.align_top)
        discount := box.new(from, mid, bar_index + 6, rangeBottom, border_color = color.new(bullColor, 100), bgcolor = color.new(bullColor, 94), text = "Discount", text_color = color.new(bullColor, 30), text_size = size.small, text_halign = text.align_left, text_valign = text.align_bottom)
        middle := line.new(from, mid, bar_index + 6, mid, color = KEY, style = line.style_dotted, width = 1)
`
