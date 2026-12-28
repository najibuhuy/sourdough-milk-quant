// strat_trend.pine of OpenBar's indicators, with its texts in English.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

export default `//@version=6
strategy("Trend Follow Strategy", "Trend Follow", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 95, commission_type = strategy.commission.percent, commission_value = 0.05, pyramiding = 0)
fastLen = input.int(10, "Fast length", minval = 2)
slowLen = input.int(30, "Slow length", minval = 3)
trendLen = input.int(100, "Trend length", minval = 10)
atrLen = input.int(14, "ATR length", minval = 1)
riskMult = input.float(4.0, "Stop ATR multiple", minval = 0.5, step = 0.1)
rr = input.float(2.0, "Reward : risk", minval = 0.5, step = 0.1)
allowShort = input.bool(true, "Allow short")

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
trend = ta.ema(close, trendLen)
atr = ta.atr(atrLen)
plot(fast, "Fast line", color = color.blue, linewidth = 2)
plot(slow, "Slow line", color = color.orange, linewidth = 2)
plot(trend, "Trend line", color = color.gray, linewidth = 1)

bullStack = close > trend and fast > slow and slow > trend and fast > fast[1]
bearStack = close < trend and fast < slow and slow < trend and fast < fast[1]
longCond = ta.crossover(fast, slow) and bullStack
shortCond = ta.crossunder(fast, slow) and bearStack

if longCond
    strategy.entry("Trend long", strategy.long)
if shortCond
    if allowShort
        strategy.entry("Trend short", strategy.short)
    else
        strategy.close("Trend long")

if strategy.position_size > 0
    sl = strategy.position_avg_price - riskMult * atr
    tp = strategy.position_avg_price + riskMult * rr * atr
    strategy.exit("Long protection", "Trend long", stop = sl, limit = tp)
if strategy.position_size < 0
    sl = strategy.position_avg_price + riskMult * atr
    tp = strategy.position_avg_price - riskMult * rr * atr
    strategy.exit("Short protection", "Trend short", stop = sl, limit = tp)
`
