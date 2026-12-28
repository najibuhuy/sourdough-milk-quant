// dmi.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Directional Movement Index", "DMI")
lensig = input.int(14, "ADX smoothing", minval = 1, maxval = 50)
len = input.int(14, "DI length", minval = 1)
[diplus, diminus, adx] = ta.dmi(len, lensig)
plot(adx, "ADX", color = #F50057)
plot(diplus, "+DI", color = #2962FF)
plot(diminus, "-DI", color = #FF6D00)
`
