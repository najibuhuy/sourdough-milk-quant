// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The scripts OpenBar comes with.

import aroon from './scripts/aroon'
import atr from './scripts/atr'
import bias from './scripts/bias'
import cci from './scripts/cci'
import chan from './scripts/chan'
import cmf from './scripts/cmf'
import dmi from './scripts/dmi'
import donchian from './scripts/donchian'
import hma from './scripts/hma'
import ichimoku from './scripts/ichimoku'
import kc from './scripts/kc'
import linreg from './scripts/linreg'
import mfi from './scripts/mfi'
import obv from './scripts/obv'
import patterns from './scripts/patterns'
import pivots from './scripts/pivots'
import roc from './scripts/roc'
import rsiDiv from './scripts/rsi_div'
import sar from './scripts/sar'
import smc from './scripts/smc'
import stochrsi from './scripts/stochrsi'
import stratMaCross from './scripts/strat_ma_cross'
import stratSupertrend from './scripts/strat_supertrend'
import stratTrend from './scripts/strat_trend'
import supertrend from './scripts/supertrend'
import trendlines from './scripts/trendlines'
import trix from './scripts/trix'
import vstop from './scripts/vstop'
import vwap from './scripts/vwap'
import vwma from './scripts/vwma'
import wma from './scripts/wma'
import wr from './scripts/wr'
import type { BuiltinScript } from './types'

export const BUILTIN_SCRIPTS: BuiltinScript[] = [
  { key: 'smc', category: 'pattern', aliases: 'smart money concepts market structure bos choch fvg fair value gap order block liquidity luxalgo', source: smc },
  { key: 'patterns', category: 'pattern', aliases: 'candlestick patterns engulfing hammer shooting star doji morning star evening star ta-lib', source: patterns },
  { key: 'chan', category: 'pattern', aliases: 'chan theory chanlun fractal stroke segment pivot zone buy sell point', source: chan },
  { key: 'wma', category: 'average', aliases: 'weighted moving average wma', source: wma },
  { key: 'hma', category: 'average', aliases: 'hull moving average hma', source: hma },
  { key: 'vwma', category: 'average', aliases: 'volume weighted moving average vwma', source: vwma },
  { key: 'kc', category: 'channel', aliases: 'keltner channels kc', source: kc },
  { key: 'donchian', category: 'channel', aliases: 'donchian channels turtle breakout', source: donchian },
  { key: 'linreg', category: 'channel', aliases: 'linear regression channel r2 pearson', source: linreg },
  { key: 'ichimoku', category: 'trend', aliases: 'ichimoku cloud kinko hyo kumo tenkan kijun', source: ichimoku },
  { key: 'sar', category: 'trend', aliases: 'parabolic sar psar stop and reverse', source: sar },
  { key: 'supertrend', category: 'trend', aliases: 'supertrend atr trend', source: supertrend },
  { key: 'vstop', category: 'trend', aliases: 'volatility stop vstop atr trailing stop', source: vstop },
  { key: 'dmi', category: 'trend', aliases: 'directional movement index dmi adx', source: dmi },
  { key: 'aroon', category: 'trend', aliases: 'aroon up down', source: aroon },
  { key: 'pivots', category: 'trend', aliases: 'pivots high low hl swing points', source: pivots },
  { key: 'trendlines', category: 'trend', aliases: 'auto trendlines trend line fractals', source: trendlines },
  { key: 'stochrsi', category: 'oscillator', aliases: 'stochastic rsi stoch rsi', source: stochrsi },
  { key: 'cci', category: 'oscillator', aliases: 'commodity channel index cci', source: cci },
  { key: 'wr', category: 'oscillator', aliases: 'williams %r wr', source: wr },
  { key: 'roc', category: 'oscillator', aliases: 'rate of change roc', source: roc },
  { key: 'trix', category: 'oscillator', aliases: 'triple exponential trix', source: trix },
  { key: 'bias', category: 'oscillator', aliases: 'bias deviation from average', source: bias },
  { key: 'rsi_div', category: 'oscillator', aliases: 'rsi divergence hidden divergence bullish bearish', source: rsiDiv },
  { key: 'atr', category: 'volatility', aliases: 'average true range atr', source: atr },
  { key: 'vwap', category: 'volume', aliases: 'volume weighted average price vwap bands', source: vwap },
  { key: 'obv', category: 'volume', aliases: 'on balance volume obv', source: obv },
  { key: 'mfi', category: 'volume', aliases: 'money flow index mfi', source: mfi },
  { key: 'cmf', category: 'volume', aliases: 'chaikin money flow cmf', source: cmf },
  { key: 'strat_ma_cross', category: 'strategy', aliases: 'strategy backtest dual ema moving average crossover', source: stratMaCross },
  { key: 'strat_supertrend', category: 'strategy', aliases: 'strategy backtest supertrend', source: stratSupertrend },
  { key: 'strat_trend', category: 'strategy', aliases: 'strategy backtest trend following ema atr', source: stratTrend },
]
