# sourdough-milk-quant — quant dashboard frontend

React (Vite + TypeScript) frontend for the real-time quant dashboard. Backend
lives in [salt-bread-quant](https://github.com/najibuhuy/salt-bread-quant) —
system design is documented there in `ARCHITECTURE.md`.

| Page | What it is |
|---|---|
| **Home** | live news, stocks, currency pair picker, crypto |
| **Chart** | the chart workspace: up to 8 charts, drawings, indicators, Pine scripts, strategy tester, bar replay, alerts, order book and order flow |
| **Screener** | RSI, MACD, trend, volume and a rating for every market of a watchlist |
| **Heatmap** | markets as tiles, by size and by the day's change |
| **Options** | gamma exposure by strike, for BTC and ETH options |
| **Trade** | paper trading: market, limit and stop orders with target and stop |
| **Statistics** | order book and prediction methods |
| **Learning** | prediction history and outcomes |

## Quickstart

Run the backend first (in ../salt-bread-quant):

```bash
cargo run                    # or: MOCK_SOURCES=1 cargo run  (simulated data)
```

Then (this repo uses [Bun](https://bun.sh)):

```bash
bun install
bun run dev                  # http://localhost:5173 (proxies /api and /ws to :8080)
```

## The chart workspace

`/chart` opens the last layout; `/chart?id=IDX:BBCA&interval=1d` opens a market.
A market is written `EXCHANGE:CODE` everywhere. Press `?` on the page for the
shortcuts.

```
src/chart/              the canvas engine, drawings, indicators, feeds, layouts,
                        replay, order flow, and what the workspace keeps
src/components/chart/   its toolbars, panels and dialogs
src/pine/               Pine v5/v6: compiler, runtime, strategy tester, the
                        scripts that come with it
```

Charts, drawings, watchlists, notes and scripts are kept in the browser and, a
moment later, in the backend (`/api/workspace`), so another browser finds them.
The newer copy wins. Pine runs in the browser, in an interpreter: a script can
compute, draw and ask for other markets' candles, and nothing else.

Alerts on a price, an indicator or a drawn line are checked by the backend, with
no page open. Alerts from a Pine script or an order flow detector are checked
only while a chart that shows them is open.

Order flow (book heatmap, big trades, absorption, liquidations) is recorded from
the moment its indicator is on a chart; exchanges have no history of it.

## Quant Lab

`/lab` tests trading rules on past prices (`/lab?tab=portfolio`, `pricing`, `stats`
and `valuation` hold the calculators). The backend does all the calculating.

```
src/lab/                asks the backend, and reads its catalogue of calculators
src/components/lab/     the forms, charts and tables
```

Forms and results are drawn from `/api/quant/catalogue`, so a new calculator needs
no change here. What there is, its limits and where the list came from are in the
backend's `docs/quant-lab.md`.

## Tests

```bash
bun test                     # everything
bun test tests/chart         # scales, drawings, line alerts, order flow, sessions
bun test tests/pine          # the Pine engine
bun test tests/lab           # Quant Lab's forms and results
```

## How data flows

The chart workspace has a socket of its own, `/ws/market`: it asks for the
markets on screen and is sent only those. The routes and messages are in
`docs/market-api.md` of the backend.

One other WebSocket (`/ws`) feeds the rest of the app: the server replays a full
snapshot on connect, then streams every event. `src/state/store.tsx` holds the
single store (auto-reconnect with backoff); components subscribe via
`useMarket()`.

## Build / Docker

```bash
bun run build                # type-check + production bundle in dist/
docker build -t sourdough-milk-quant .   # Bun build stage + nginx runtime
```

The image serves the static build with nginx and proxies `/api` + `/ws` to
`$BACKEND_URL` (default `http://backend:8080`), so the same image works in
docker-compose and Kubernetes. For the full stack, use the `docker-compose.yml`
in the backend repo.

## Configuration

| Env (build-time) | Meaning |
|---|---|
| `VITE_API_URL` | REST base URL (default: same origin, dev-proxied) |
| `VITE_WS_URL` | WebSocket URL (default: same origin `/ws`) |
| `BACKEND_URL` (runtime, Docker) | where nginx proxies `/api` and `/ws` |

## Third-party work

The chart workspace replicates [OpenBar](https://github.com/margbug01/OpenBar)
(MIT). What came from it, and from two projects it builds on, is listed in
[public/licenses](public/licenses/README.txt) with the licences.
