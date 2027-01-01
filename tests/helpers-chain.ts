// A stand-in chain that answers like the real node, around one recorded swap (MU -> USDG).
import { readFileSync } from 'node:fs';
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, toFunctionSelector, toHex } from 'viem';
import type { EvidenceItem, EvidenceSource } from '../src/evidence';
import { hashValue } from '../src/hash';
import { findAsset } from '../src/registry';
import { decodeUniversalRouterV4, UNIVERSAL_ROUTER_ADDRESS, UNIVERSAL_ROUTER_CODEHASH } from '../src/decoders/universal-router-v4';

export const recorded = JSON.parse(readFileSync('fixtures/real-router-swaps.json', 'utf8')).swaps;
const ROUTER_CODE = readFileSync('fixtures/universal-router.code.hex', 'utf8').trim();
const decode = (s: any): any => decodeUniversalRouterV4({ to: s.to, data: s.data, value: s.value, account: s.from, routerAddress: UNIVERSAL_ROUTER_ADDRESS, routerCodehash: UNIVERSAL_ROUTER_CODEHASH, supportedCodehashes: [UNIVERSAL_ROUTER_CODEHASH] });
export const MU = findAsset('MU')!;
export const USDG = findAsset('USDG')!;
export const swap = recorded.find((s: any) => { const r = decode(s); return r.ok && r.decoded.tokenIn === MU.address && r.decoded.tokenOut === USDG.address; });
export const decoded = decode(swap).decoded;

// A Tuesday, 15:00 UTC, shortly before the swap's deadline.
export const NOW = 1_798_556_400;
export const policy = (over: any = {}) => ({
  maxSlippageBps: 200, maxOracleDeviationBps: 150, maxPoolFeeBps: 100, offSessionPolicy: 'defer', requireIssuerSignals: true, maxIssuerSignalAgeSec: 300,
  corporateActionLookaheadSec: 86400, corporateActionLookbackSec: 3600, maxDeadlineSec: 10 * 86400, allowedRecipients: 'self', maxAssessmentAgeSec: 30, pinBlockTag: 'latest', ...over,
});
export const action = (over: any = {}) => ({ kind: 'swap_exact_in', chainId: 4663, account: swap.from, tx: { to: swap.to, data: swap.data, value: '0x0' }, ...over });

const word = (n: bigint) => n.toString(16).padStart(64, '0');
const WAD = 10n ** 18n;

export interface World {
  now: number; received: bigint; muPrice: bigint; priceAge: number; muPaused: bigint; oraclePaused: bigint; newMultiplier: bigint; effectiveAt: bigint;
  halted: boolean; issuerMultiplier: string; corpActions: any[]; issuerDown: boolean; chainDown: boolean; feedDecimals: bigint; revert: boolean;
}

export function fakeChain(over: Partial<World> = {}): EvidenceSource {
  // Price chosen so the swap's minimum is 1% below fair value.
  const fair = (decoded.minAmountOut * 10_000n) / 9_900n;
  const w: World = {
    now: NOW, received: fair, muPrice: (fair * 10n ** 2n * WAD) / decoded.amountIn, priceAge: 60, muPaused: 0n, oraclePaused: 0n, newMultiplier: WAD, effectiveAt: 0n,
    halted: false, issuerMultiplier: '1.000000000000000000', corpActions: [], issuerDown: false, chainDown: false, feedDecimals: 8n, revert: false, ...over,
  };
  const items: EvidenceItem[] = [];
  const read = (to: string, selector: string): `0x${string}` => {
    const is = (sig: string) => selector === toFunctionSelector(sig);
    const mu = to.toLowerCase() === MU.address.toLowerCase();
    const feed = [MU, USDG].find((a) => a.feed!.proxyAddress.toLowerCase() === to.toLowerCase());
    if (feed && is('latestRoundData()')) return `0x${[1n, feed === MU ? w.muPrice : 10n ** 8n, 0n, BigInt(w.now - w.priceAge), 1n].map(word).join('')}`;
    if (feed) return `0x${word(w.feedDecimals)}`;
    if (is('decimals()')) return `0x${word(mu ? 18n : 6n)}`;
    if (is('paused()')) return `0x${word(mu ? w.muPaused : 0n)}`;
    if (is('oraclePaused()')) return `0x${word(w.oraclePaused)}`;
    if (is('uiMultiplier()')) return `0x${word(WAD)}`;
    if (is('newUIMultiplier()')) return `0x${word(w.newMultiplier)}`;
    return `0x${word(w.effectiveAt)}`;
  };
  const answer = (method: string, params: any[]): unknown => {
    if (method === 'eth_chainId') return '0x1237';
    if (method === 'eth_getBlockByNumber') return { number: '0x9000000', hash: '0x' + 'ab'.repeat(32), timestamp: toHex(w.now) };
    if (method === 'eth_getCode') return ROUTER_CODE;
    if (w.chainDown) return null;
    if (method === 'eth_call') {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
      return encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: (args![0] as any[]).map((c) => ({ success: true, returnData: read(c.target, c.callData.slice(0, 10)) })) as any });
    }
    const ok = (hex: string) => ({ status: '0x1', returnData: '0x' + hex });
    const MAX = (1n << 160n) - 1n;
    const state = (inn: bigint, out: bigint) => [inn, out, inn, out, 0n].map((v) => ok(word(v)));
    return [
      { calls: [...state(decoded.amountIn, 0n), ok(word(MAX)), ok([MAX, 1n << 40n, 0n].map(word).join(''))] },
      { calls: [{ status: w.revert ? '0x0' : '0x1', returnData: '0x' }] },
      { calls: state(0n, w.received) },
    ];
  };
  const dep = (address: string) => [{ chainId: 4663, contractAddress: address }];
  const both = { whole: 'TRADING_STATUS_TRADABLE' };
  return {
    async rpc(method, params, cls = 'onchain-reverifiable') {
      const item: EvidenceItem = { id: hashValue({ source: 'rpc', method, params }), source: 'rpc', class: cls, request: { method, params }, response: answer(method, params as any[]) };
      items.push(item);
      return item;
    },
    async http(url, reduce = (j) => j) {
      const body = url.includes('/assets') ? { assets: [{ deployments: dep(MU.address), status: 'ASSET_STATUS_ACTIVE', currentMultiplier: w.issuerMultiplier, tradingCapabilities: { market: both, extended: both, overnight: both } }] }
        : url.includes('/prices') ? { quotes: [{ deployments: dep(MU.address), isTradingHalt: w.halted, generatedAt: new Date(w.now * 1000).toISOString() }] }
        : { corpActions: w.corpActions.map((c) => ({ deployments: dep(MU.address), ...c })) };
      const item: EvidenceItem = { id: hashValue({ source: 'http', url }), source: 'http', class: 'offchain-captured', request: { url }, ...(w.issuerDown ? { error: { message: 'down' } } : { response: reduce(body) }) };
      items.push(item);
      return item;
    },
    items: () => [...items],
  };
}
