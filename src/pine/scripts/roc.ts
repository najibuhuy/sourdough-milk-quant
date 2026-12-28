// roc.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Rate of Change", "ROC", precision = 2)
length = input.int(9, "Length", minval = 1)
source = input.source(close, "Source")
roc = 100 * (source - source[length]) / source[length]
plot(roc, "ROC", color = #2962FF)
hline(0, "Zero line", color = #787B86)
`
