// mfi.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Money Flow Index", "MFI", precision = 2)
length = input.int(14, "Length", minval = 1, maxval = 2000)
src = hlc3
mf = ta.mfi(src, length)
plot(mf, "MF", color = #7E57C2)
overbought = hline(80, "Overbought", color = #787B86)
hline(50, "Middle line", color = color.new(#787B86, 50))
oversold = hline(20, "Oversold", color = #787B86)
fill(overbought, oversold, color = color.rgb(126, 87, 194, 90), title = "Background")
`
