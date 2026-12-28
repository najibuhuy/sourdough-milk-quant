// aroon.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Aroon", "Aroon", precision = 2)
length = input.int(14, "Length", minval = 1)
upper = 100 * (ta.highestbars(high, length + 1) + length) / length
lower = 100 * (ta.lowestbars(low, length + 1) + length) / length
plot(upper, "Up", color = #FB8C00)
plot(lower, "Down", color = #2962FF)
`
