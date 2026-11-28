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

Discovery selects liquid USDT perpetuals at process start, independently of HookChart. Levels use only closed 5m/15m/1h/4h/1d candles, confirmed pivots and reaction size. Refresh every 15 minutes. Ranking, rejection and order-flow thresholds are hypotheses, not validated trading rules. First contact is based on a trade after approach from outside the watch band. Public depth is bounded: Binance 20 levels, Bybit 50; visible liquidity is not a guarantee of fills. Binance trades are aggregated. No hidden iceberg identification or true queue modelling.

Audit: data/events.ndjson, append-only. Observe mode records all watched contacts and outcomes without simulated orders. Paper mode simulates delayed market entries/exits at future visible depth, with fees and spread already embedded in prices. Entry is full-or-reject; exit can be partial. No fabricated prices on missing data. A position interrupted by feed loss remains unresolved in the audit; no further trading on that symbol until restart/review. An interrupted process may also leave an unmatched entry. Do not interpret closed-trade PnL alone as full account equity. No funding or exchange quantity-step validation yet. No actual exchange fills, no profitability claim, no live deployment validated.

Initial scope: futures only, bounded startup universe, no web dashboard, no session levels yet. Next: rotating universe, durable positions/recovery, calibrated market-impact model and live data validation. Keep observe/paper independent of existing Scalper.
