# What came from OpenBar

[OpenBar](https://github.com/margbug01/OpenBar) is a desktop program in Go. Its
features are rebuilt here as pages of this app and routes of
[salt-bread-quant](https://github.com/najibuhuy/salt-bread-quant). This list is
against OpenBar v0.20.11.

## Here

| OpenBar | Here |
|---|---|
| 8 chart types, 12 intervals and custom ones, second candles | Chart page; seconds for Binance spot only |
| Compare, log, percent and inverted scales, countdown, high and low marks | Chart page |
| 41 multi-chart layouts, synced symbol, interval, crosshair and time | layout menu; layouts can be saved by name |
| Drawing tools, Fibonacci, anchored VWAP, positions, measure, object list | left toolbar, `Alt+O` |
| Native and Pine indicators, templates, volume profile | indicators dialog (`/`) |
| Pine v5/v6 with an editor, import from a file, GitHub or a Gist | `Alt+E` |
| Strategy tester: equity, drawdown, trades, date range, CSV | `Alt+B` |
| Bar replay with a simulated account | Replay |
| Paper trading on the live chart | Paper; the same account as the Trade page |
| Alerts on price, indicators, up to four conditions, drawn lines, scripts | `Alt+A`, or a line's bell |
| Watchlists with sections, flags, sorting, TradingView import | right panel |
| Screener, market heatmap | their own pages |
| Order book, trades, footprint, delta, open interest, funding | `Alt+D`, and as indicators |
| Book heatmap, big trades, absorption, icebergs, spot against perpetual, liquidations and their estimated map | as indicators, for crypto |
| Gamma exposure | Options page |
| A day by the minute, up to 10 days side by side | right-click a daily candle |
| CME regular hours, US pre-market and after-hours | ETH and RTH on the toolbar |
| Notes, and news of the market | right panel |
| Themes, settings export and import, CSV and picture export | toolbar |
| Proxy | `MARKET_PROXY` of the backend; HTTP proxies only |
| API for programs | the backend's REST routes, in its `docs/market-api.md` |

## Not on every exchange

| | Has it | Seen working on live data |
|---|---|---|
| Candles, depth | Binance, Bybit, OKX, Gate, Bitget; MEXC spot | all but Bybit |
| Pushed as it happens | Binance, Bybit, OKX; the others are asked every 2 s | Binance spot |
| Open interest over time | Binance, Bybit, OKX, Gate perpetuals | all but Bybit |
| Liquidations | Binance, Bybit, OKX, Gate perpetuals | none has been seen arriving yet |
| Estimated liquidation map | Binance, Bybit, OKX, Gate perpetuals | all but Bybit |
| Gamma exposure | Deribit | not yet |

The last column is of 28 December 2026, from a network that blocks Bybit,
Deribit and, on and off, the rest but Binance spot and Gate. What could not be
seen live is tested on recorded or simulated answers only.

## Not here

| OpenBar | Why |
|---|---|
| Real orders at Binance, OKX, Bitget and Exness, and strategies that trade | The backend has no login and answers any web page. Anyone who reaches it could trade with your keys. It needs accounts and a locked-down API first |
| MetaTrader 5, Exness and OANDA prices | They need a program on your PC or an account of yours |
| China futures, A-shares from Eastmoney, Tencent and TDX | They need an account or a private protocol. Chinese and Hong Kong shares come from Yahoo instead, without price adjustment to choose |
| Hyperliquid, Bitstamp, MEXC perpetuals, Moscow, Pakistan, Dhaka, crypto market cap and dominance | Not built. Each is one more source in the backend's `src/market` |
| Twelve Data key for candles | Not built. Yahoo has the same markets without a key |
| Alerts to a webhook | The backend would call any address it is given, including those inside its own network |
| Telegram signal bot | Not built |
| Own keys for the shortcuts, export to Excel, sharing one chart as a file | Not built. CSV and the whole workspace's file are there |
| Pine `import` of libraries, `strategy.order`, `strategy.risk.*`, `math.random`, `ta.cog/iii/mode/pvt/wad/wvad`, `request.*` other than `security` and `security_lower_tf` | OpenBar has none either. The editor says so when a script uses one |
| Tabs, several windows, app updates, interface zoom | The browser does these. Two tabs share one workspace: the newer change wins |
