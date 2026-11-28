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

Discovery reranks liquid USDT perpetuals by 24h quote turnover every SCAN_SECONDS (default 120), independently of HookChart. It retains a rank buffer, rotates at most two idle instruments per venue per scan, and preserves active contacts and positions with separate symbol feeds. It now probes closed one-minute quote turnover across a rotating eligible pool, ranking six-minute average and last-minute spike. ACTIVITY_PROBES defaults to 30 per scan; MIN_AV1M defaults to zero (no hard floor). This is not a simultaneous full-market or live rolling-60-second scan. Levels use only closed 5m/15m/1h/4h/1d candles, confirmed pivots and reaction size. Refresh every 15 minutes. Completed London (08:00–16:30 local) and New York (09:30–16:00 local) research session highs/lows use 600 five-minute candles, timezone-aware DST, and reject incomplete sessions. Sessions are time windows, not a holiday calendar. Ranking, rejection and order-flow thresholds are hypotheses, not validated trading rules. First contact is based on a trade after approach from outside the watch band. Public depth is bounded: Binance 20 levels, Bybit 50; visible liquidity is not a guarantee of fills. Binance trades are aggregated. No hidden iceberg identification or true queue modelling.

Audit: data/events.ndjson, append-only. Observe mode records watched approaches, independent contacts (up to 32 concurrent per symbol), rapid breakthroughs, rejection counts, and causal reaction horizons without simulated orders. It cannot observe every market or every event during disconnected periods. Paper mode simulates delayed market entries/exits at future visible depth, with fees and spread already embedded in prices. Entry is full-or-reject; exit can be partial. No fabricated prices on missing data. A position interrupted by feed loss remains unresolved in the audit; no further trading on that symbol until review. Startup audit replay quarantines symbols with unmatched entries and restores consumed level IDs/zones from the preceding 24 hours. An invalid audit blocks paper startup. There is no automatic reconciliation or operator release yet. Do not interpret closed-trade PnL alone as full account equity. No funding or exchange quantity-step validation yet. No actual exchange fills, no profitability claim, no live deployment validated.

Initial scope: futures only, bounded rotating universe, no web dashboard, session levels supported. Next: full-market live activity, full durable position recovery, calibrated market-impact model and live data validation. Keep observe/paper independent of existing Scalper.

## 0.2.0 checks
13 deterministic unit scenarios were evaluated in an isolated JavaScript runtime with a lightweight assertion harness. Full Node test runner, Docker integration and live exchange connectivity remain unverified. No VPS deployment. Recorded fill evidence includes consumed depth prices/quantities and exchange timestamp. Reaction horizon samples do not incorporate later observed trades; last observed trade time is reported. Bybit snapshot resets and duplicate trade IDs are handled conservatively. Rejection evaluation counts are not counts of distinct missed trades.

## 0.3.0
Compression filter: three observed approach bounces with shrinking amplitudes and shorter intervals. Absorption proxy: adverse trades close to the level with retained displayed liquidity on subsequent depth updates; this cannot prove hidden orders or identify an iceberg. Cost-aware plan uses a fraction of historical reaction, nearest opposing level, volatility and spread buffer, configured fees and IMPACT_BPS (default 3 per side) as a conservative screening heuristic, not a prediction. Stops and targets are adapted at signal time; delayed entries recheck net room. Observed sweep price and extra adverse impact stress are logged separately; stressed prices are used in paper PnL. No actual impact calibration yet. 16 core scenarios passed in an isolated JavaScript assertion harness; full Node/Docker and live market checks remain pending. Per-symbol WebSocket count increases with MAX_SYMBOLS; monitor exchange limits and VPS resource use. No VPS deployment.

## 0.4.0
Added rotating closed-minute activity probes (Binance quote volume, Bybit turnover); missing or stale minutes are not treated as measured zero. Depth changes are matched by price to observed adverse prints, with out-of-range changes marked unknown. Unexplained reductions are only a withdrawal proxy because public depth and trade events are asynchronous. Added clean bounce, sweep/reclaim, deep break categories, sampled trade-size anomaly baseline, and multi-timeframe confluence. 20 core and 3 activity deterministic scenarios passed in isolated JavaScript harnesses, including synthetic reclaim reaching a delayed paper entry and deep break being rejected. Full Node/Docker and live feeds remain unverified. No deployment.

## 0.5.0 paper account and replay
The shared paper ledger is rebuilt from events.ndjson and checks entries at modeled execution time. Defaults: START_BALANCE=1000 USD, MAX_POSITIONS=3, DAILY_LOSS_PCT=2 (UTC day, realized net PnL), DRAWDOWN_PCT=5 (peak realized equity), no leverage. Full entry notional plus estimated round-trip cost is reserved until complete closure. Unresolved exposure freezes all new paper entries, including after restart; no automatic reconciliation yet. These guards are not a mark-to-market or guaranteed maximum-loss model: open losses and execution gaps can exceed limits. Keep START_BALANCE fixed for a given audit history. Account snapshots are logged at start and every minute.

Optional recording: RECORD_TAPE=1 TAPE_MAX_MB=256 captures normalized received books, trades, levels, seeds and resets into a unique data/tape-*.ndjson file. Recording stops explicitly at size limit or backpressure; multiple runs require manual disk retention. Run `npm run replay -- data/tape-....ndjson` for offline observe-only analysis; order is validated and incomplete recordings return a nonzero exit code. Replay does not reconstruct the historical paper account, exchange fills, or raw WebSocket packet stream; a tape from paper mode can differ in quarantine behavior. Capture is off by default to protect disk. 21 core, 4 account and 2 replay scenarios passed in isolated JS harnesses. Node/Docker integration and live exchange feeds remain untested. No deployment.
