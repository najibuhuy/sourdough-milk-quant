// supertrend.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("SuperTrend", "SuperTrend", overlay = true)
atrPeriod = input.int(10, "ATR length", minval = 1)
factor = input.float(3.0, "Multiplier", minval = 0.01, step = 0.01)
[supertrend, direction] = ta.supertrend(factor, atrPeriod)
supertrend := barstate.isfirst ? na : supertrend
upTrend = plot(direction < 0 ? supertrend : na, "Uptrend", color = color.green, style = plot.style_linebr)
downTrend = plot(direction < 0 ? na : supertrend, "Downtrend", color = color.red, style = plot.style_linebr)
bodyMiddle = plot(barstate.isfirst ? na : (open + close) / 2, "Body middle", display = display.none)
fill(bodyMiddle, upTrend, color.new(color.green, 90), title = "Uptrend background")
fill(bodyMiddle, downTrend, color.new(color.red, 90), title = "Downtrend background")
`
