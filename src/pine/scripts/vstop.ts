// vstop.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Volatility Stop", "VStop", overlay = true)
length = input.int(20, "ATR length", minval = 2)
factor = input.float(2.0, "Multiplier", minval = 0.25, step = 0.25)
src = input.source(close, "Source")

// The stop trails the highest src since the trend turned up by factor ATRs
// below it, or the lowest since it turned down by as much above it; src
// closing across it turns the trend and starts the stop again from src.
volStop(src, atrlen, atrfactor) =>
    var hi = src
    var lo = src
    var up = true
    var float stop = na
    atrM = nz(ta.atr(atrlen) * atrfactor, ta.tr)
    if not na(src)
        hi := math.max(hi, src)
        lo := math.min(lo, src)
        stop := nz(up ? math.max(stop, hi - atrM) : math.min(stop, lo + atrM), src)
        wasUp = up
        up := src - stop >= 0
        if up != wasUp
            hi := src
            lo := src
            stop := up ? hi - atrM : lo + atrM
    [stop, up]

[vStop, up] = volStop(src, length, factor)
plot(up ? vStop : na, "Uptrend", color = #009688, style = plot.style_cross, linewidth = 2)
plot(up ? na : vStop, "Downtrend", color = #F44336, style = plot.style_cross, linewidth = 2)
`
