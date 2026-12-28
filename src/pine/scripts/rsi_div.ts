// rsi_div.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("RSI Divergence", "RSI Div", overlay = false, precision = 2, max_lines_count = 150, max_labels_count = 150)

rsiLen = input.int(14, "RSI length", minval = 2)
pivotLeft = input.int(5, "Pivot lookback left", minval = 1)
pivotRight = input.int(5, "Pivot lookback right", minval = 1)
showHidden = input.bool(false, "Show hidden divergence")
maxBars = input.int(60, "Max lookback bars", minval = 10, maxval = 200)

rsi = ta.rsi(close, rsiLen)
plot(rsi, "RSI", color = #7E57C2, linewidth = 2)

h70 = hline(70, "Overbought", color = #787B86, linestyle = hline.style_dashed)
hline(50, "Middle line", color = color.new(#787B86, 55), linestyle = hline.style_dotted)
h30 = hline(30, "Oversold", color = #787B86, linestyle = hline.style_dashed)
fill(h70, h30, color = color.rgb(126, 87, 194, 90), title = "Background")

plRsi = ta.pivotlow(rsi, pivotLeft, pivotRight)
phRsi = ta.pivothigh(rsi, pivotLeft, pivotRight)

var float prevPLRsi = na
var float prevPLPrice = na
var int prevPLIdx = na

var float prevPHRsi = na
var float prevPHPrice = na
var int prevPHIdx = na

bullCol = #089981
bearCol = #F23645

if not na(plRsi)
    int curIdx = bar_index - pivotRight
    float curPrice = low[pivotRight]
    if not na(prevPLIdx)
        int span = curIdx - prevPLIdx
        if span >= 5 and span <= maxBars
            if curPrice < prevPLPrice and plRsi > prevPLRsi
                line.new(prevPLIdx, prevPLRsi, curIdx, plRsi, color = bullCol, width = 2)
                label.new(curIdx, plRsi, "Bull", style = label.style_label_up, color = bullCol, textcolor = color.white, size = size.tiny)
            else if showHidden and curPrice > prevPLPrice and plRsi < prevPLRsi
                line.new(prevPLIdx, prevPLRsi, curIdx, plRsi, color = bullCol, style = line.style_dashed, width = 1)
                label.new(curIdx, plRsi, "H.Bull", style = label.style_label_up, color = color.new(bullCol, 25), textcolor = color.white, size = size.tiny)
    prevPLRsi := plRsi
    prevPLPrice := curPrice
    prevPLIdx := curIdx

if not na(phRsi)
    int curIdx = bar_index - pivotRight
    float curPrice = high[pivotRight]
    if not na(prevPHIdx)
        int span = curIdx - prevPHIdx
        if span >= 5 and span <= maxBars
            if curPrice > prevPHPrice and phRsi < prevPHRsi
                line.new(prevPHIdx, prevPHRsi, curIdx, phRsi, color = bearCol, width = 2)
                label.new(curIdx, phRsi, "Bear", style = label.style_label_down, color = bearCol, textcolor = color.white, size = size.tiny)
            else if showHidden and curPrice < prevPHPrice and phRsi > prevPHRsi
                line.new(prevPHIdx, prevPHRsi, curIdx, phRsi, color = bearCol, style = line.style_dashed, width = 1)
                label.new(curIdx, phRsi, "H.Bear", style = label.style_label_down, color = color.new(bearCol, 25), textcolor = color.white, size = size.tiny)
    prevPHRsi := phRsi
    prevPHPrice := curPrice
    prevPHIdx := curIdx
`
