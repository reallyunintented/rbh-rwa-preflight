import type { Address, Hex } from './types';
import type { EvidenceItem, EvidenceSource } from './evidence';
import { LiveSource } from './evidence';
import { codehash } from './codehash';
import { decodeUniversalRouterV4, DECODER_ID, UNIVERSAL_ROUTER_ADDRESS, UNIVERSAL_ROUTER_CODEHASH } from './decoders/universal-router-v4';
import { g0Context } from './gates/g0';
import { g1Asset } from './gates/g1';
import { g2Sequencer } from './gates/g2';
import { g3Oracle } from './gates/g3';
import { g4CorporateAction } from './gates/g4';
import { g5Issuer } from './gates/g5';
import { g6Valuation } from './gates/g6';
import { g7Decode } from './gates/g7';
import { g8Simulation } from './gates/g8';
import { g9ExecutionQuality } from './gates/g9';
import { g10Policy } from './gates/g10';
import { g11Lending } from './gates/g11';
import { intentDecodeMismatch } from './intent';
import { assessLending } from './lending';
import { readChainState, readIssuerState } from './market-data';
import { buildReceipt } from './receipt';
import { findAsset, type RegistryEntry } from './registry';
import { ActionSchema, PolicySchema } from './schemas';
import { inSession } from './session';
import { runSimulation } from './simulator';
import { validateUserOp } from './smart-account';
import { lossBps, toQuoteUnits, usdValue } from './valuation';
import { aggregate } from './verdict';
import pkg from '../package.json';

const GATES = ['G0_CONTEXT', 'G1_ASSET', 'G2_SEQUENCER', 'G3_ORACLE', 'G4_CORPORATE_ACTION', 'G5_ISSUER_SIGNALS', 'G6_VALUATION', 'G7_DECODE', 'G8_SIMULATION', 'G9_EXECUTION_QUALITY', 'G10_POLICY'] as const;
type GateId = (typeof GATES)[number];

const ADVISORY = new Set<GateId>(['G3_ORACLE', 'G4_CORPORATE_ACTION', 'G5_ISSUER_SIGNALS', 'G6_VALUATION', 'G9_EXECUTION_QUALITY']);

/** A check that could not look at anything. Never a pass, and never a made-up reason to fail. */
const unknown = (gate: GateId, reason = 'EVIDENCE_INCOMPLETE') =>
  ({ gate, status: 'UNKNOWN', reasons: [reason], enforcement: ADVISORY.has(gate) ? 'advisory' : 'tx-enforced', details: {}, evidenceRefs: [] }) as any;

/** One result for a gate that ran once per asset: the worst one counts. */
function worst(results: any[]): any {
  const order = ['FAIL_HARD', 'UNKNOWN', 'FAIL_TRANSIENT', 'PASS', 'NOT_APPLICABLE'];
  const [first] = [...results].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return { ...first, reasons: [...new Set(results.flatMap((r) => r.reasons))] };
}

const isWeekend = (t: number) => [0, 6].includes(new Date(t * 1000).getUTCDay());

export async function assess(input: {
  rpcUrl?: string; source?: EvidenceSource; action: any; policy: any; policyProvenance?: any; operatorPolicy?: any;
  /** Replay only: the registry entries stored in the receipt, used instead of the current registry. */
  registrySlice?: RegistryEntry[];
}) {
  const parsedPolicy = PolicySchema.safeParse(input.policy);
  const parsedAction = ActionSchema.safeParse(input.action);
  if (!parsedPolicy.success || !parsedAction.success) throw new Error('INPUT_INCOMPLETE');
  const policy = parsedPolicy.data;
  const action = parsedAction.data;
  const { account, tx } = action;
  const src = input.source ?? new LiveSource(input.rpcUrl as string);
  const find = (address: string) => input.registrySlice ? input.registrySlice.find((e) => e.address.toLowerCase() === address.toLowerCase()) : findAsset(address);

  // Which block is "latest" cannot be checked again later, so it is not reverifiable. Everything read at that block is.
  const rpcChainId = Number((await src.rpc('eth_chainId', [])).response ?? NaN);
  const head = (await src.rpc('eth_getBlockByNumber', [policy.pinBlockTag, false], 'offchain-captured')).response as any;
  const blockNumber: string = head?.number ?? '0x0';
  const pinned = head?.number ? ((await src.rpc('eth_getBlockByNumber', [blockNumber, false])).response as any) : null;
  const now = Number(pinned?.timestamp ?? 0);
  const haveBlock = Boolean(pinned?.hash && now);

  const routerCodehash = haveBlock ? codehash((await src.rpc('eth_getCode', [tx.to, blockNumber])).response as string) : null;
  const decode = decodeUniversalRouterV4({
    to: tx.to as Address, data: tx.data as Hex, value: tx.value, account: account as Address,
    routerAddress: UNIVERSAL_ROUTER_ADDRESS, routerCodehash, supportedCodehashes: [UNIVERSAL_ROUTER_CODEHASH],
  });
  const d = decode.ok ? decode.decoded : null;

  const legs = d ? [find(d.tokenIn), find(d.tokenOut)] : [];
  const assets = legs.filter((a): a is RegistryEntry => Boolean(a));
  const known = assets.length === 2;
  const chain = known ? await readChainState(src, assets, blockNumber) : null;
  const issuers = known && policy.requireIssuerSignals
    ? await Promise.all(assets.map((a) => (a.kind === 'stock' ? readIssuerState(src, a).catch(() => null) : null)))
    : [];
  const sim = haveBlock ? await runSimulation(src, tx, { blockNumber, blockTimestamp: now, account, decoded: d }) : null;

  const session = inSession(now);
  const results = {} as Record<GateId, any>;

  results.G0_CONTEXT = haveBlock || rpcChainId !== action.chainId
    ? g0Context({ chainId: action.chainId, rpcChainId, blockNumber, blockHash: pinned?.hash, blockTimestamp: now, pinBlockTag: policy.pinBlockTag })
    : unknown('G0_CONTEXT');

  // Both sides must be known assets, and at least one a Stock Token. The registry is the allowlist for look-alikes.
  results.G1_ASSET = !d ? unknown('G1_ASSET')
    : !known || !assets.some((a) => a.kind === 'stock') ? g1Asset({ inRegistry: false, probeOk: false, pauseFlags: {} })
    : !chain ? unknown('G1_ASSET')
    : worst(assets.map((a, i) => {
        const c = chain[i];
        const answers = c.decimals === BigInt(a.decimals ?? -1) && c.paused !== undefined && (a.kind === 'quote' || (c.oraclePaused !== undefined && Boolean(c.uiMultiplier)));
        return g1Asset({ inRegistry: true, probeOk: answers, pauseFlags: { paused: c.paused !== 0n } });
      }));

  // No uptime feed exists on this chain (CHAIN_FACTS F8).
  results.G2_SEQUENCER = g2Sequencer({ feedKnown: false, up: false, graceElapsed: false });

  const prices = assets.map((a, i) => (a.feed ? chain?.[i].price : undefined));
  results.G3_ORACLE = !chain || prices.includes(undefined) ? unknown('G3_ORACLE')
    : worst(assets.map((a, i) => g3Oracle({
        paused: a.kind === 'stock' && chain[i].oraclePaused !== 0n,
        answer: prices[i]!.answer, updatedAt: prices[i]!.updatedAt, now,
        heartbeatSec: Math.min(a.feed!.heartbeat, policy.maxFeedAgeSecInSession ?? Infinity),
        // Stock feeds stop at the weekend, so a weekend price is old even when it is hours old.
        marketClosed: a.kind === 'stock' && isWeekend(now),
        inSession: a.kind === 'quote' || session.inSession, offSessionPolicy: policy.offSessionPolicy,
      })));

  const stocks = assets.map((a, i) => ({ a, c: chain?.[i], issuer: issuers[i] })).filter((x) => x.a.kind === 'stock');
  results.G4_CORPORATE_ACTION = !chain || !stocks.length || stocks.some(({ c }) => c?.uiMultiplier === undefined || c.newUIMultiplier === undefined || c.effectiveAt === undefined)
    ? unknown('G4_CORPORATE_ACTION')
    : worst(stocks.map(({ c }) => {
        const effectiveAt = Number(c!.effectiveAt);
        return g4CorporateAction({
          newMultiplier: c!.newUIMultiplier!, currentMultiplier: c!.uiMultiplier!, effectiveAt, now,
          lookaheadSec: policy.corporateActionLookaheadSec, lookbackSec: policy.corporateActionLookbackSec,
          // The token keeps the time of its last multiplier change here (CHAIN_FACTS O5).
          lastChangeUnix: effectiveAt > 0 && effectiveAt <= now ? effectiveAt : undefined,
        });
      }));

  results.G5_ISSUER_SIGNALS = !policy.requireIssuerSignals ? { ...unknown('G5_ISSUER_SIGNALS'), status: 'NOT_APPLICABLE', reasons: [] }
    : !stocks.length ? unknown('G5_ISSUER_SIGNALS')
    : worst(stocks.map(({ c, issuer: s }) => g5Issuer({
        available: Boolean(s), stale: !s || Math.abs(now - s.quotedAt) > policy.maxIssuerSignalAgeSec,
        multiplierMatch: s?.multiplier === c?.uiMultiplier, halt: Boolean(s?.halted),
        tradable: Boolean(session.inSession ? s?.tradable.market : s?.tradable.offHours),
        actionPending: Boolean(s?.pendingActionDays.some((day) => now < day + 86_400 && day <= now + policy.corporateActionLookaheadSec)),
      })));

  const goodPrices = prices.every((p) => p && p.answer > 0n) && known;
  const usd = (i: 0 | 1, amount: bigint) => usdValue(amount, assets[i], prices[i]!.answer, i === 0 ? 'up' : 'down');
  results.G6_VALUATION = d && known ? g6Valuation({ quoteResolved: goodPrices }) : unknown('G6_VALUATION');

  results.G7_DECODE = g7Decode({ decoderOk: decode.ok, decoderReason: decode.ok ? undefined : decode.reason });
  results.G8_SIMULATION = sim ? g8Simulation(sim) : unknown('G8_SIMULATION', 'SIM_UNAVAILABLE');

  const quality = d && goodPrices && sim?.available && sim.spent! > 0n
    ? { slippageBps: lossBps(usd(0, d.amountIn), usd(1, d.minAmountOut)), deviationBps: lossBps(usd(0, sim.spent!), usd(1, sim.received!)) }
    : null;
  const closed = !session.inSession && policy.offSessionPolicy === 'allow_wider';
  results.G9_EXECUTION_QUALITY = !quality ? unknown('G9_EXECUTION_QUALITY')
    : {
        ...g9ExecutionQuality({
          // A price far better than the oracle is as suspicious as a bad one.
          deviationBps: Math.abs(quality.deviationBps),
          policyBps: closed ? policy.offSessionMaxDeviationBps ?? policy.maxOracleDeviationBps : policy.maxOracleDeviationBps,
          minOutImpliedOk: quality.slippageBps <= policy.maxSlippageBps,
        }),
        details: quality,
      };

  const lower = (xs: string[] | undefined) => xs?.map((x) => x.toLowerCase());
  const notional = !d ? null : assets[0]?.kind === 'quote' ? d.amountIn : goodPrices ? toQuoteUnits(usd(0, d.amountIn)) : null;
  results.G10_POLICY = !d ? unknown('G10_POLICY')
    : policy.maxNotionalQuote !== undefined && notional === null ? unknown('G10_POLICY')
    : g10Policy({
        // Without an allowlist, G1 still limits tokens to the registry.
        tokenAllowed: !policy.allowTokens || [d.tokenIn, d.tokenOut].every((t) => lower(policy.allowTokens)!.includes(t.toLowerCase())),
        recipientAllowed: policy.allowedRecipients === 'self' ? d.recipient.toLowerCase() === account.toLowerCase() : lower(policy.allowedRecipients)!.includes(d.recipient.toLowerCase()),
        minAmountOutZero: d.minAmountOut === 0n,
        decodeMismatch: intentDecodeMismatch(action.intent, d, account),
        deadlineSec: d.deadline, nowSec: now, maxDeadlineSec: policy.maxDeadlineSec,
        poolAllowed: (BigInt(d.poolKey.hooks) === 0n || Boolean(lower(policy.allowedHooks)?.includes(d.poolKey.hooks.toLowerCase())))
          && (!policy.allowedPools || lower(policy.allowedPools)!.includes(poolId(d.poolKey))),
        poolFeePips: d.poolKey.fee, maxPoolFeeBps: policy.maxPoolFeeBps,
        notionalOk: policy.maxNotionalQuote === undefined || notional! <= BigInt(policy.maxNotionalQuote),
      });

  const gates: any[] = GATES.map((g) => results[g]);
  if (input.action.lending) gates.push(g11Lending({ safe: assessLending(input.action.lending).safe }));
  if (input.action.userOp) {
    const ur = validateUserOp(input.action.userOp);
    gates.push({ gate: 'G12_SMART_ACCOUNT', status: ur.ok ? 'PASS' : 'FAIL_HARD', reasons: ur.ok ? [] : [ur.reason ?? 'INVALID_USEROP'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] });
  }

  const g8Pass = results.G8_SIMULATION.status === 'PASS';
  const assessment: any = {
    schema: 'rwa-preflight/assessment/v0.4',
    verdict: aggregate(gates, { decoderOk: decode.ok, g8Pass, unresolvedAssumptions: 0 }, GATES),
    reasons: [...new Set(gates.flatMap((g) => g.reasons))],
    chain: { chainId: action.chainId, blockNumber, blockHash: pinned?.hash ?? '0x0', blockTimestamp: now, finality: 'unknown' },
    validity: { pinnedAtBlockTimestamp: now, maxAgeSec: policy.maxAssessmentAgeSec },
    gates,
    guarantees: {
      enforced: d && results.G10_POLICY.status === 'PASS' ? ['minAmountOut', 'recipient', 'deadline', 'pool'] : [],
      advisory: g8Pass ? ['simulated balance changes at the pinned block'] : [],
      notAssessed: ['eligibility'],
    },
    assumptions: policy.maxNotionalQuote !== undefined && assets[0]?.kind === 'stock' ? ['notional limit: 1 USDG counted as 1 USD'] : [],
    limitations: [
      'balances of other assets, including ETH, are not checked',
      'market hours are approximate and ignore holidays; a price too old for the policy is still caught',
      'sequencer status is not checked: this chain has no uptime feed',
    ],
    hashes: { inputs: '', evidence: '', assessment: '' },
  };
  if (d) {
    const { amountIn, minAmountOut, deadline, ...rest } = d;
    assessment.decoded = { ...rest, amountIn: amountIn.toString(), minAmountOut: minAmountOut.toString(), deadline: deadline.toString(), symbols: legs.map((a) => a?.symbol ?? null) };
  }
  if (sim?.available) assessment.simulated = { spent: sim.spent!.toString(), received: sim.received!.toString() };
  if (input.policyProvenance) assessment.policyProvenance = input.policyProvenance;

  return buildReceipt(assessment, {
    action: input.action, policy: input.policy, ...(input.operatorPolicy ? { operatorPolicy: input.operatorPolicy } : {}),
    registrySlice: assets, calendarSlice: { model: 'utc-approximation-v1' },
    decoders: [{ id: DECODER_ID, version: pkg.version, routerCodehash: UNIVERSAL_ROUTER_CODEHASH }], libraryVersion: pkg.version, schemaVersions: {},
  }, uniqueById(src.items()));
}

/** The form used in `policy.allowedPools`: currency0/currency1/fee/tickSpacing/hooks, lower case. */
export const poolId = (k: { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string }) =>
  [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks].join('/').toLowerCase();

const uniqueById = (items: EvidenceItem[]) => [...new Map(items.map((i) => [i.id, i])).values()];
