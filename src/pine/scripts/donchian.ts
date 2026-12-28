// donchian.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Donchian Channels", "DC", overlay = true)
length = input.int(20, "Length", minval = 1)
offset = input.int(0, "Offset", minval = -500, maxval = 500)
lower = ta.lowest(length)
upper = ta.highest(length)
basis = math.avg(upper, lower)
plot(basis, "Basis", color = #FF6D00, offset = offset)
u = plot(upper, "Upper", color = #2962FF, offset = offset)
l = plot(lower, "Lower", color = #2962FF, offset = offset)
fill(u, l, color = color.rgb(33, 150, 243, 95), title = "Background")
`
