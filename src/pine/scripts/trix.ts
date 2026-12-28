// trix.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("TRIX", "TRIX", precision = 4)
length = input.int(18, "Length", minval = 1)
out = 10000 * ta.change(ta.ema(ta.ema(ta.ema(math.log(close), length), length), length))
plot(out, "TRIX", color = #F44336)
hline(0, "Zero line", color = #787B86)
`
