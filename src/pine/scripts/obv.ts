// obv.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("On Balance Volume", "OBV", format = format.volume)
src = input.source(close, "Source")
obv = ta.cum(math.sign(ta.change(src)) * volume)
plot(obv, "OBV", color = #2962FF)
`
