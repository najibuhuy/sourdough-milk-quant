// vwap.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Volume Weighted Average Price", "VWAP", overlay = true)
src = input.source(hlc3, "Source")
showBands = input.bool(false, "Show standard deviation bands")
mult = input.float(1.0, "Standard deviation multiplier", minval = 0, step = 0.5)
[vwap, upper, lower] = ta.vwap(src, timeframe.change("D"), mult)
plot(vwap, "VWAP", color = #2962FF)
u = plot(showBands ? upper : na, "Upper", color = #4CAF50)
l = plot(showBands ? lower : na, "Lower", color = #4CAF50)
fill(u, l, color = color.new(color.green, 95), title = "Band background")
`
