// bias.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Bias", "BIAS", precision = 2)
n1 = input.int(6, "Length 1", minval = 1)
n2 = input.int(12, "Length 2", minval = 1)
n3 = input.int(24, "Length 3", minval = 1)
bias(n) =>
    ma = ta.sma(close, n)
    (close - ma) / ma * 100
plot(bias(n1), "BIAS1", color = #f0b90b)
plot(bias(n2), "BIAS2", color = #e040fb)
plot(bias(n3), "BIAS3", color = #2962FF)
hline(0, "Zero line", color = #787B86)
`
