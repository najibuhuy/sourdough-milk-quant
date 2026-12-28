// wr.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Williams %R", "WR", precision = 2)
length = input.int(14, "Length", minval = 1)
src = input.source(close, "Source")
_pr(length) =>
    max = ta.highest(length)
    min = ta.lowest(length)
    100 * (src - max) / (max - min)
percentR = _pr(length)
obLevel = hline(-20, "Overbought", color = #787B86)
hline(-50, "Middle line", color = color.new(#787B86, 50))
osLevel = hline(-80, "Oversold", color = #787B86)
fill(obLevel, osLevel, color = color.rgb(126, 87, 194, 90), title = "Background")
plot(percentR, "%R", color = #7E57C2)
`
