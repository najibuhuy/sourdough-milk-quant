// cci.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Commodity Channel Index", "CCI")
length = input.int(20, "Length", minval = 1)
src = input.source(hlc3, "Source")
ma = ta.sma(src, length)
cci = (src - ma) / (0.015 * ta.dev(src, length))
plot(cci, "CCI", color = #2962FF)
band1 = hline(100, "Upper", color = #787B86)
hline(0, "Middle line", color = color.new(#787B86, 50))
band0 = hline(-100, "Lower", color = #787B86)
fill(band1, band0, color = color.rgb(33, 150, 243, 90), title = "Background")
`
