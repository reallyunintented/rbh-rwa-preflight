# rwa-preflight

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-193%20passing-brightgreen)](#development)
[![Node](https://img.shields.io/badge/node-%3E%3D20-blue)](#quick-start)

**rwa-preflight tells an AI agent whether a concrete transaction involving Robinhood Chain Stock Tokens may be sent right now, and produces a self-contained, block-pinned, replayable and tamper-evident receipt.**

## Why this exists
AI agents can suggest trades, but they need a deterministic, verifiable pre-trade check before anything is sent. rwa-preflight provides that check without signing or sending anything.

## What it does
- Reads the exact transaction: Uniswap v4 single-pool exact-input swaps through the Universal Router, pinned by the router's on-chain codehash. Any other format is reported as unknown.
- Checks both tokens against a generated registry (216 Stock Tokens and USDG) and their live state: pauses, splits, trading halts, dividends.
- Simulates the swap and compares real balances before and after with what the transaction promises.
- Compares the result and the minimum with Chainlink prices.
- Applies your limits: size, slippage, pool fee, deadline, recipient, tokens, pools, hooks.
- Writes a receipt that can be checked for changes (L1), re-derived (L2) and compared with the chain (L3).
- A check that could not be made is `UNKNOWN`. It never passes and never gets a made-up reason.

## Current honesty status
**The best verdict today is `HUMAN_REVIEW`, not `READY`.** Robinhood Chain has no sequencer uptime feed, so that check stays `UNKNOWN`. On recorded swaps, every other check can pass.

33 of the 216 tokens have a Chainlink stock price feed. Swaps of the others also stay at `HUMAN_REVIEW`.

## What it does not do
- Does not sign or send transactions.
- Does not guarantee safety; READY is a snapshot.
- Does not assess legal/eligibility.

## Quick start (agents)
```bash
pnpm install
pnpm test
```

Check a swap from the command line. `input.json` holds `{ "action": {...}, "policy": {...} }`; policy is optional.

```bash
RHC_RPC_URL=https://rpc.mainnet.chain.robinhood.com npx tsx src/cli.ts assess input.json > receipt.json
npx tsx src/cli.ts verify receipt.json
```

### Connect an AI agent (MCP)
```bash
claude mcp add rwa-preflight -e RHC_RPC_URL=https://rpc.mainnet.chain.robinhood.com -e OPERATOR_POLICY=/path/to/policy.json \
  -- npx tsx /path/to/rwa-preflight/src/mcp-server.ts --policy-env OPERATOR_POLICY
```
The policy file sets your limits. Agents can make them stricter, never looser. Without `--policy-env`, the agent chooses its own limits.

## Optional modules (M8/M9)
- Lending/collateral preflight (`src/lending.ts`, `src/gates/g11.ts`).
- Smart-account (ERC-4337) envelope validation (`src/smart-account.ts`).
These are experimental and not part of the v0.1 READY path.

## What READY means
READY is a snapshot verdict: supported format, state-verified constraints, state-verified effects, no unresolved critical assumptions.

## Known limitations
- No sequencer uptime feed on chain 4663, so `READY` is unreachable.
- Only single-pool swaps sent directly to the Universal Router. Multi-hop, ETH and aggregator transactions are unknown.
- Market hours are approximate and ignore holidays and daylight saving. A price older than its limit is still caught.
- Recent splits are read from the token's `effectiveAt()`, assumed to hold the last change.
- Simulation checks the two swapped tokens, not ETH or other assets.
- Public nodes keep about an hour of history, so L3 fails on older receipts.
- L1 and L2 cannot tell a forged but consistent receipt from a real one. L3 can, for on-chain evidence.

## Development
```bash
pnpm test
pnpm lint
pnpm build
pnpm secret-scan
```

## Documentation
- [SPEC.md](SPEC.md)
- [plan.md](plan.md)
- [docs/CHAIN_FACTS.md](docs/CHAIN_FACTS.md)
- [docs/DECISIONS.md](docs/DECISIONS.md)
- [docs/REMAINING-PLAN.md](docs/REMAINING-PLAN.md)
- [docs/VERIFICATION-HANDOFF.md](docs/VERIFICATION-HANDOFF.md) — standing verify-by-execution process
- [docs/HANDOFF_SESSION.md](docs/HANDOFF_SESSION.md)
- [STATUS.md](STATUS.md)

## License
MIT. See [LICENSE](LICENSE).