// cmf.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Chaikin Money Flow", "CMF", precision = 4)
length = input.int(20, "Length", minval = 1)
ad = close == high and close == low or high == low ? 0 : ((2 * close - low - high) / (high - low)) * volume
mf = math.sum(ad, length) / math.sum(volume, length)
plot(mf, "CMF", color = #43A047)
hline(0, "Zero line", color = #787B86)
`
