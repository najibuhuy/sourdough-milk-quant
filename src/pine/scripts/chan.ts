// chan.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Chan Theory", "Chan", overlay = true, max_lines_count = 500, max_boxes_count = 200, max_labels_count = 500)

biGap = input.int(4, "Min bars per stroke (merged)", minval = 3, maxval = 10)
showFx = input.bool(false, "Show fractals")
showBi = input.bool(true, "Show strokes")
showSeg = input.bool(true, "Show segments")
showZs = input.bool(true, "Show pivot zones")
showBsp = input.bool(true, "Show type-3 buy/sell points")
biColor = input.color(#787B86, "Stroke color")
segColor = input.color(#2962FF, "Segment color")
zsColor = input.color(#FF9800, "Pivot zone color")
buyColor = input.color(#089981, "Buy point color")
sellColor = input.color(#F23645, "Sell point color")

// 1. Merging candles: neighbours of which one holds the other become one, going by the direction: the higher high and low on the way up, the lower ones on the way down.
var float curH = na
var float curL = na
var int curHi = na
var int curLi = na
var float preH = na
var float preL = na
var int preHi = na
var int preLi = na
var float pre2H = na
var float pre2L = na
var int mDir = 1
var int mCount = 0

// 2. Fractals: of three merged candles, the middle one with the highest high is a top, with the lowest low a bottom.
int fxType = 0
float fxPrice = na
int fxBar = na
int fxM = na
bool shifted = false

if na(curH)
    curH := high
    curL := low
    curHi := bar_index
    curLi := bar_index
else if (high <= curH and low >= curL) or (high >= curH and low <= curL)
    if mDir == 1
        if high >= curH
            curHi := bar_index
        if low > curL
            curLi := bar_index
        curH := math.max(curH, high)
        curL := math.max(curL, low)
    else
        if high < curH
            curHi := bar_index
        if low <= curL
            curLi := bar_index
        curH := math.min(curH, high)
        curL := math.min(curL, low)
else
    pre2H := preH
    pre2L := preL
    preH := curH
    preL := curL
    preHi := curHi
    preLi := curLi
    mDir := high > curH ? 1 : -1
    curH := high
    curL := low
    curHi := bar_index
    curLi := bar_index
    mCount += 1
    shifted := true
    if not na(pre2H)
        if preH > pre2H and preH > curH
            fxType := 1
            fxPrice := preH
            fxBar := preHi
        else if preL < pre2L and preL < curL
            fxType := -1
            fxPrice := preL
            fxBar := preLi
        fxM := mCount - 1

if showFx and fxType != 0
    label.new(fxBar, fxPrice, "", style = fxType == 1 ? label.style_triangledown : label.style_triangleup, color = fxType == 1 ? sellColor : buyColor, size = size.tiny)

// 3. Strokes: tops and bottoms take turns, far enough apart for a stroke; a higher top or a lower bottom on the same side extends it.
// A stroke runs from the highest point of its stretch to the lowest: while a merged candle between the last end and this fractal
// has a lower low (for a down stroke) or a higher high, the fractal is no end yet. midH and midL are the highest and lowest between.
// A broken stroke: a fractal past the start of the last stroke, too close for a new one, is noted (kP) and the last stroke still stands;
// if the last stroke would run on past it before it makes one, only then does the last stroke go, and the one before extends to kP,
// where the next begins. Only one stroke goes that way: the ends before biFixed are used by segments and pivot zones and stay.
var float midH = na
var float midL = na
var float kP = na
var int kB = na
var int kM = na
var array<int> bT = array.new<int>()
var array<float> bP = array.new<float>()
var array<int> bB = array.new<int>()
var array<int> bM = array.new<int>()
var array<line> bL = array.new<line>()
var int biFixed = -1
bool biNew = false
bool biUp = false

if fxType != 0
    n = bP.size()
    if n == 0
        bT.push(fxType)
        bP.push(fxPrice)
        bB.push(fxBar)
        bM.push(fxM)
    else
        lp = bP.last()
        further = fxType == 1 ? fxPrice > lp : fxPrice < lp
        if fxType == bT.last()
            if further and not na(kP) and n >= 2 and n - 2 > biFixed and (fxType == 1 ? kP < bP.get(n - 2) : kP > bP.get(n - 2)) and (n == 2 or (fxType == 1 ? lp <= bP.get(n - 3) : lp >= bP.get(n - 3)))
                bT.pop()
                bP.pop()
                bB.pop()
                bM.pop()
                bP.set(n - 2, kP)
                bB.set(n - 2, kB)
                bM.set(n - 2, kM)
                if showBi
                    bL.pop().delete()
                    if n > 2
                        bL.last().set_xy2(kB, kP)
                // None goes further than kP, nor than this fractal: those would only be fractals after kP.
                if fxM - kM >= biGap
                    if showBi
                        bL.push(line.new(kB, kP, fxBar, fxPrice, color = biColor, width = 1))
                    bT.push(fxType)
                    bP.push(fxPrice)
                    bB.push(fxBar)
                    bM.push(fxM)
                    biNew := true
                    biUp := fxType == 1
                    biFixed := n - 3
                else
                    midH := fxType == 1 ? fxPrice : kP
                    midL := fxType == 1 ? kP : fxPrice
                kP := na
            else if further
                bP.set(n - 1, fxPrice)
                bB.set(n - 1, fxBar)
                bM.set(n - 1, fxM)
                if showBi and n > 1
                    bL.last().set_xy2(fxBar, fxPrice)
                kP := na
        else if further and fxM - bM.last() >= biGap and (na(midH) or (fxType == 1 ? midH <= fxPrice and midL >= lp : midL >= fxPrice and midH <= lp))
            if showBi
                bL.push(line.new(bB.last(), lp, fxBar, fxPrice, color = biColor, width = 1))
            bT.push(fxType)
            bP.push(fxPrice)
            bB.push(fxBar)
            bM.push(fxM)
            biNew := true
            biUp := fxType == 1
            biFixed := n - 2
            kP := na
        else if n >= 2 and (fxType == 1 ? fxPrice > bP.get(n - 2) : fxPrice < bP.get(n - 2)) and (na(kP) or (fxType == 1 ? fxPrice > kP : fxPrice < kP))
            kP := fxPrice
            kB := fxBar
            kM := fxM

if shifted and bP.size() > 0
    if bM.last() == mCount - 1
        midH := na
        midL := na
    else
        midH := na(midH) ? preH : math.max(midH, preH)
        midL := na(midL) ? preL : math.min(midL, preL)

// Once a new stroke stands, the third end from the last cannot move any more: segments and pivot zones only see strokes up to it.
nb = bP.size()

// 4. Segments (a simple form of the characteristic sequence): of the settled stroke ends, a top above the tops before and after it
// (or a bottom below) turns the segment, with three strokes at least between turns.
var array<int> sT = array.new<int>()
var array<float> sP = array.new<float>()
var array<int> sI = array.new<int>()
var line segLine = na
bool segUp = false
bool segDown = false

if biNew and nb >= 7
    i = nb - 5
    t = bT.get(i)
    p = bP.get(i)
    turn = t == 1 ? p > bP.get(i - 2) and p > bP.get(i + 2) : p < bP.get(i - 2) and p < bP.get(i + 2)
    if turn
        sn = sP.size()
        if sn == 0
            sT.push(t)
            sP.push(p)
            sI.push(i)
        else
            further = t == 1 ? p > sP.last() : p < sP.last()
            if t == sT.last()
                if further
                    sP.set(sn - 1, p)
                    sI.set(sn - 1, i)
                    if showSeg and sn > 1
                        segLine.set_xy2(bB.get(i), p)
            else if further and i - sI.last() >= 3
                if showSeg
                    segLine := line.new(bB.get(sI.last()), sP.last(), bB.get(i), p, color = segColor, width = 2)
                sT.push(t)
                sP.push(p)
                sI.push(i)
                segUp := t == 1
                segDown := t == -1

// 5. Pivot zones: the range [ZD, ZG] three strokes in a row share; later strokes that touch it extend it.
// It ends when a stroke starts clear of it, and one that pulls back without reaching it is a type-3 point.
// That stroke is also the earliest first one of the next zone (zsFrom): after a type-3 buy the zone moves up,
// and its upper edge is the high this stroke starts from.
var bool zsOn = false
var float zg = na
var float zd = na
var box zsBox = na
var int zsFrom = 0
bool zsNew = false
bool buy3 = false
bool sell3 = false

if biNew and nb >= 4
    j = nb - 4
    hi = math.max(bP.get(j), bP.get(j + 1))
    lo = math.min(bP.get(j), bP.get(j + 1))
    if zsOn
        if lo <= zg and hi >= zd
            if showZs
                zsBox.set_right(bB.get(j + 1))
        else
            zsOn := false
            zsFrom := j
            if bT.get(j + 1) == -1 and lo > zg
                buy3 := true
                if showBsp
                    label.new(bB.get(j + 1), lo, "3B", style = label.style_label_up, color = buyColor, textcolor = color.white, size = size.small)
            else if bT.get(j + 1) == 1 and hi < zd
                sell3 := true
                if showBsp
                    label.new(bB.get(j + 1), hi, "3S", style = label.style_label_down, color = sellColor, textcolor = color.white, size = size.small)
    if not zsOn and j - 2 >= zsFrom
        g = math.min(math.max(bP.get(j - 2), bP.get(j - 1)), math.max(bP.get(j - 1), bP.get(j)), hi)
        d = math.max(math.min(bP.get(j - 2), bP.get(j - 1)), math.min(bP.get(j - 1), bP.get(j)), lo)
        if g > d
            zsOn := true
            zg := g
            zd := d
            zsNew := true
            if showZs
                zsBox := box.new(bB.get(j - 2), g, bB.get(j + 1), d, border_color = zsColor, bgcolor = color.new(zsColor, 88))

alertcondition(biNew and biUp, "Chan: up stroke formed")
alertcondition(biNew and not biUp, "Chan: down stroke formed")
alertcondition(segUp, "Chan: up segment ended")
alertcondition(segDown, "Chan: down segment ended")
alertcondition(zsNew, "Chan: new pivot zone")
alertcondition(buy3, "Chan: type-3 buy point")
alertcondition(sell3, "Chan: type-3 sell point")
`
