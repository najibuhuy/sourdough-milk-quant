// ichimoku.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Ichimoku Cloud", "Ichimoku", overlay = true)
conversionPeriods = input.int(9, "Conversion line length", minval = 1)
basePeriods = input.int(26, "Base line length", minval = 1)
laggingSpan2Periods = input.int(52, "Leading span B length", minval = 1)
displacement = input.int(26, "Displacement", minval = 1)
donchian(len) => math.avg(ta.lowest(len), ta.highest(len))
conversionLine = donchian(conversionPeriods)
baseLine = donchian(basePeriods)
leadLine1 = math.avg(conversionLine, baseLine)
leadLine2 = donchian(laggingSpan2Periods)
plot(conversionLine, "Conversion line", color = #2962FF)
plot(baseLine, "Base line", color = #B71C1C)
plot(close, "Lagging span", offset = -displacement + 1, color = #43A047)
p1 = plot(leadLine1, "Leading span A", offset = displacement - 1, color = #A5D6A7)
p2 = plot(leadLine2, "Leading span B", offset = displacement - 1, color = #EF9A9A)
fill(p1, p2, color = leadLine1 > leadLine2 ? color.rgb(67, 160, 71, 90) : color.rgb(244, 67, 54, 90), title = "Cloud")
`
