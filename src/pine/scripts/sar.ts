// sar.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Parabolic SAR", "SAR", overlay = true)
start = input.float(0.02, "Start", step = 0.001)
increment = input.float(0.02, "Increment", step = 0.001)
maximum = input.float(0.2, "Maximum", step = 0.01)
plot(ta.sar(start, increment, maximum), "SAR", style = plot.style_cross, color = #2962FF)
`
