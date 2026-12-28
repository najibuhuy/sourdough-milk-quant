// strat_ma_cross.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
strategy("Dual EMA Crossover Strategy", "EMA Cross", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 100, commission_type = strategy.commission.percent, commission_value = 0.04)
fastLen = input.int(9, "Fast length", minval = 1)
slowLen = input.int(21, "Slow length", minval = 1)
allowShort = input.bool(true, "Allow short")
slPct = input.float(0.0, "Stop loss %", minval = 0.0, maxval = 50.0, step = 0.5)
tpPct = input.float(0.0, "Take profit %", minval = 0.0, maxval = 200.0, step = 0.5)

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast EMA", color = #f0b90b, linewidth = 2)
plot(slow, "Slow EMA", color = #2962ff, linewidth = 2)

longCond = ta.crossover(fast, slow)
shortCond = ta.crossunder(fast, slow)

if longCond
    strategy.entry("Long cross", strategy.long)
if shortCond
    if allowShort
        strategy.entry("Short cross", strategy.short)
    else
        strategy.close("Long cross")

if strategy.position_size > 0 and (slPct > 0 or tpPct > 0)
    strategy.exit("Long SL/TP", "Long cross", stop = slPct > 0 ? strategy.position_avg_price * (1 - slPct / 100) : na, limit = tpPct > 0 ? strategy.position_avg_price * (1 + tpPct / 100) : na)
if strategy.position_size < 0 and (slPct > 0 or tpPct > 0)
    strategy.exit("Short SL/TP", "Short cross", stop = slPct > 0 ? strategy.position_avg_price * (1 + slPct / 100) : na, limit = tpPct > 0 ? strategy.position_avg_price * (1 - tpPct / 100) : na)
`
