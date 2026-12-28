// strat_supertrend.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
strategy("SuperTrend Strategy", "ST Strategy", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 100, commission_type = strategy.commission.percent, commission_value = 0.04)
atrPeriod = input.int(10, "ATR length", minval = 1)
factor = input.float(3.0, "Multiplier", minval = 0.1, step = 0.1)

[supertrend, direction] = ta.supertrend(factor, atrPeriod)
supertrend := barstate.isfirst ? na : supertrend
plot(supertrend, "SuperTrend", color = direction < 0 ? color.green : color.red, linewidth = 2)

if ta.change(direction) < 0
    strategy.entry("Trend long", strategy.long)
if ta.change(direction) > 0
    strategy.entry("Trend short", strategy.short)
`
