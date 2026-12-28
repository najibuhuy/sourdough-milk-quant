// kc.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Keltner Channels", "KC", overlay = true)
length = input.int(20, "Length", minval = 1)
mult = input.float(2.0, "Multiplier")
src = input.source(close, "Source")
exp = input.bool(true, "Use exponential MA")
bandsStyle = input.string("Average True Range", "Channel width", options = ["Average True Range", "True Range", "Range"])
atrlength = input.int(10, "ATR length")
esma(source, length) =>
    s = ta.sma(source, length)
    e = ta.ema(source, length)
    exp ? e : s
ma = esma(src, length)
rangema = bandsStyle == "True Range" ? ta.tr(true) : bandsStyle == "Average True Range" ? ta.atr(atrlength) : ta.rma(high - low, length)
upper = ma + rangema * mult
lower = ma - rangema * mult
u = plot(upper, "Upper", color = #2962FF)
plot(ma, "Basis", color = #2962FF)
l = plot(lower, "Lower", color = #2962FF)
fill(u, l, color = color.rgb(33, 150, 243, 95), title = "Background")
`
