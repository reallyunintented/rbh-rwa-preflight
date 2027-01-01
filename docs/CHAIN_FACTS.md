# CHAIN_FACTS.md

Date: 2026-10-21. Chain: Robinhood Chain mainnet, chain id 4663.

## F (SPEC section 5)
| ID | Status | Fact | Source |
|----|--------|------|--------|
| F1 | VERIFIED | One ERC-20 per ticker, ERC-8056 scaled UI; uiMultiplier() shares-per-token (wad). | on-chain probe (CRM token) + Robinhood docs |
| F2 | VERIFIED | Chainlink feed returns token price = underlying x multiplier (already adjusted). | https://docs.robinhood.com/chain/oracles-and-price-feeds/ |
| F3 | VERIFIED | sharePrice = feedPrice*1e18/uiMultiplier; share-equiv balance = balance*uiMultiplier/1e18. | same |
| F4 | VERIFIED | Token exposes oraclePaused(), newUIMultiplier(), effectiveAt(); emits UIMultiplierUpdated. | on-chain probe |
| F5 | ASSUMED | oraclePaused() advisory; staleness primary guard. | Robinhood docs (not independently tested) |
| F6 | ASSUMED | Feed freezes during split while paused. | Chainlink docs |
| F7 | ASSUMED | Feeds 24/5; off-hours hold last price, no heartbeats. | Chainlink docs |
| F8 | VERIFIED (gap) | No Chainlink L2 sequencer uptime feed published for 4663. | Chainlink docs + robinhood-chain-kit |
| F9 | VERIFIED | Chainlink supplies no corporate-action calendar. | Chainlink docs |
| F10 | VERIFIED | chain id 4663; Arbitrum Orbit/Nitro. | RPC eth_chainId = 0x1237 |
| F11 | VERIFIED | REST /prices is NOT multiplier-adjusted; apply currentMultiplier from /assets. | /prices sample: tokenBid/tokenAsk vs bid/ask |
| F12 | VERIFIED | Read-only REST under https://api.robinhood.com/rhj/: /assets, /prices/{symbol}, /corporate-actions. | live probe |
| F13 | VERIFIED | Finality stages: soft (sequencer), posted (L1 ordering), L1 finality ~13 min. | Uniswap/Arbitrum docs |

## O (open facts)
| ID | Status | Finding | Source |
|----|--------|---------|--------|
| O1 | VERIFIED (2027-01-01) | 33 of 216 Stock Tokens have a `primaryTokenizedPrice` USD feed (us_equities_24/5, heartbeat 86400, 8 decimals). Names are "Robinhood AAPL / USD" or "Robinhood SGOV-USD". "GLD / USD" is listed as crypto, not a stock feed. | reference-data-directory.vercel.app |
| O2 | VERIFIED (none) | No Chainlink sequencer uptime feed for 4663. Sequencer endpoint/WS exist but are offchain. | Chainlink docs |
| O3 | VERIFIED | eth_simulateV1 available and exposes state via sequential read calls; debug_traceCall NOT available. | RPC probe |
| O4 | VERIFIED (limited) | Historical eth_call works for ~1h only on public RPC; 1d/7d unavailable. | RPC probe |
| O5 | VERIFIED | newUIMultiplier()==uiMultiplier() when nothing staged; effectiveAt() can be past timestamp; flips not lazily observable (no staged update seen). | on-chain probe CRM |
| O5b | ASSUMED (2027-01-01) | `effectiveAt()` in the past is the time of the last multiplier change. Used instead of a log scan. | inferred from O5 |
| O6 | VERIFIED | latest/safe/finalized map to different blocks (safe/finalized lag latest); default pinBlockTag recommend 'latest' for soft? Decision pending. | RPC probe |
| O7 | VERIFIED | USDG has Chainlink feed USDG/USD (proxy 0x61B7...). | Chainlink directory |
| O8 | VERIFIED (partial) | REST unauthenticated; cache headers (CloudFront x-cache); timestamps generatedAt; no rate-limit headers observed. | live probe |
| O9 | VERIFIED (2027-01-01) | Universal Router `0x8876789976dEcBfCbBbe364623C63652db8C0904`, EXTCODEHASH `0x2ce6aaaf9f4151f5e1cbf774668772f17f532ae11b15e9284fd0a072a8b0fbde` (earlier value hashed the hex text, same code). Swap struct includes `minHopPriceX36`; layout confirmed on recorded swaps (fixtures/real-router-swaps.json). Permit2 canonical. | Uniswap/v4-periphery IV4Router.sol, eth_getProof, eth_getTransactionByHash |
| O10 | ASSUMED | NYSE holiday calendar not yet sourced; tradingCapabilities from /assets. | - |
| O11 | VERIFIED (partial) | Confirmed pause flags: paused(), oraclePaused(). No other pause selectors responded. | on-chain probe |
| O12 | VERIFIED (partial) | Pool landscape not surveyed on-chain; third party reports many pools/extreme fees. | docs only |
| O13 | VERIFIED (2027-01-01) | USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`, 6 decimals. | docs.robinhood.com/chain/contracts, docs.paxos.com |
| O14 | VERIFIED (2027-01-01) | The public node rate-limits by reads inside eth_simulateV1 (20 passed, 50 refused). Multicall3 is deployed at its canonical address. | live probe |
