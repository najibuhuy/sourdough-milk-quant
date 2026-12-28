// hma.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Hull Moving Average", "HMA", overlay = true)
length = input.int(9, "Length", minval = 1)
src = input.source(close, "Source")
hullma = ta.wma(2 * ta.wma(src, math.floor(length / 2)) - ta.wma(src, length), math.floor(math.sqrt(length)))
plot(hullma, "HMA", color = #2962FF)
`
