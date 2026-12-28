// wma.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Weighted Moving Average", "WMA", overlay = true)
len = input.int(9, "Length", minval = 1)
src = input.source(close, "Source")
offset = input.int(0, "Offset", minval = -500, maxval = 500)
plot(ta.wma(src, len), "WMA", color = #2962FF, offset = offset)
`
