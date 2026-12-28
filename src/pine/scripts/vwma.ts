// vwma.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Volume Weighted Moving Average", "VWMA", overlay = true)
len = input.int(20, "Length", minval = 1)
src = input.source(close, "Source")
plot(ta.vwma(src, len), "VWMA", color = #2962FF)
`
