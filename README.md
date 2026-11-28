# TAP — First Reaction Hunter

Standalone research bot, paper only. Existing Scalper is not touched. No private API keys or live order endpoints.

## Run (Node 22+)
```sh
npm test
npm start
# or
docker compose build
docker compose run --rm tap npm test
MODE=observe docker compose up -d
docker compose logs -f
# After validating live feed and signals:
# MODE=paper docker compose up -d --force-recreate
# docker compose exec -T tap node src/report.mjs
```
Settings: EXCHANGES=binance,bybit; MAX_SYMBOLS=12 (per venue); MIN_VOLUME=10000000 (24h quote turnover); NOTIONAL=100; FEE_BPS=6 (per side, configurable, not verified account tariff); LATENCY_MS=150; MODE=observe (default; use paper to simulate orders); DATA_DIR=./data. All values are experimental. Public production endpoints, not testnet. Synchronize the host clock with NTP.

Discovery selects liquid USDT perpetuals at process start, independently of HookChart. Levels use only closed 5m/15m/1h/4h/1d candles, confirmed pivots and reaction size. Refresh every 15 minutes. Completed London (08:00–16:30 local) and New York (09:30–16:00 local) research session highs/lows use 600 five-minute candles, timezone-aware DST, and reject incomplete sessions. Sessions are time windows, not a holiday calendar. Ranking, rejection and order-flow thresholds are hypotheses, not validated trading rules. First contact is based on a trade after approach from outside the watch band. Public depth is bounded: Binance 20 levels, Bybit 50; visible liquidity is not a guarantee of fills. Binance trades are aggregated. No hidden iceberg identification or true queue modelling.

Audit: data/events.ndjson, append-only. Observe mode records watched approaches, independent contacts (up to 32 concurrent per symbol), rapid breakthroughs, rejection counts, and causal reaction horizons without simulated orders. It cannot observe every market or every event during disconnected periods. Paper mode simulates delayed market entries/exits at future visible depth, with fees and spread already embedded in prices. Entry is full-or-reject; exit can be partial. No fabricated prices on missing data. A position interrupted by feed loss remains unresolved in the audit; no further trading on that symbol until review. Startup audit replay quarantines symbols with unmatched entries and restores consumed level IDs/zones from the preceding 24 hours. An invalid audit blocks paper startup. There is no automatic reconciliation or operator release yet. Do not interpret closed-trade PnL alone as full account equity. No funding or exchange quantity-step validation yet. No actual exchange fills, no profitability claim, no live deployment validated.

Initial scope: futures only, bounded startup universe, no web dashboard, session levels supported. Next: rotating universe, full durable position recovery, calibrated market-impact model and live data validation. Keep observe/paper independent of existing Scalper.

## 0.2.0 checks
13 deterministic unit scenarios were evaluated in an isolated JavaScript runtime with a lightweight assertion harness. Full Node test runner, Docker integration and live exchange connectivity remain unverified. No VPS deployment. Recorded fill evidence includes consumed depth prices/quantities and exchange timestamp. Reaction horizon samples do not incorporate later observed trades; last observed trade time is reported. Bybit snapshot resets and duplicate trade IDs are handled conservatively. Rejection evaluation counts are not counts of distinct missed trades.
