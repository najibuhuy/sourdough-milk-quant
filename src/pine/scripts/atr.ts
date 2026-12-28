// atr.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
indicator("Average True Range", "ATR")
length = input.int(14, "Length", minval = 1)
smoothing = input.string("RMA", "Smoothing", options = ["RMA", "SMA", "EMA", "WMA"])
ma_function(source, length) =>
    switch smoothing
        "RMA" => ta.rma(source, length)
        "SMA" => ta.sma(source, length)
        "EMA" => ta.ema(source, length)
        => ta.wma(source, length)
plot(ma_function(ta.tr(true), length), "ATR", color = #B71C1C)
`
