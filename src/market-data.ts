import { encodeFunctionData, parseAbi, parseUnits } from 'viem';
import type { EvidenceSource } from './evidence';
import { readMany, toWords } from './multicall';
import type { RegistryEntry } from './registry';

const TOKEN = parseAbi([
  'function decimals() view returns (uint8)',
  'function paused() view returns (bool)',
  'function oraclePaused() view returns (bool)',
  'function uiMultiplier() view returns (uint256)',
  'function newUIMultiplier() view returns (uint256)',
  'function effectiveAt() view returns (uint256)',
]);
const FEED = parseAbi([
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
]);
const token = (functionName: 'decimals' | 'paused' | 'oraclePaused' | 'uiMultiplier' | 'newUIMultiplier' | 'effectiveAt') => encodeFunctionData({ abi: TOKEN, functionName });
const feed = (functionName: 'decimals' | 'latestRoundData') => encodeFunctionData({ abi: FEED, functionName });

/** What the chain says about one asset at the pinned block. Undefined means the read gave no answer. */
export interface ChainState {
  decimals?: bigint;
  paused?: bigint;
  oraclePaused?: bigint;
  uiMultiplier?: bigint;
  newUIMultiplier?: bigint;
  effectiveAt?: bigint;
  price?: { answer: bigint; updatedAt: number };
}

/** Null when the node did not answer at all. */
export async function readChainState(source: EvidenceSource, assets: RegistryEntry[], blockNumber: string): Promise<ChainState[] | null> {
  const plan = assets.map((a) => [
    { to: a.address, data: token('decimals') },
    { to: a.address, data: token('paused') },
    ...(a.kind === 'stock' ? (['oraclePaused', 'uiMultiplier', 'newUIMultiplier', 'effectiveAt'] as const).map((f) => ({ to: a.address, data: token(f) })) : []),
    ...(a.feed ? [{ to: a.feed.proxyAddress, data: feed('decimals') }, { to: a.feed.proxyAddress, data: feed('latestRoundData') }] : []),
  ]);
  const answers = await readMany(source, plan.flat(), blockNumber);
  if (!answers) return null;
  return assets.map((a, i) => {
    const mine = answers.splice(0, plan[i].length);
    const next = () => toWords(mine.shift())?.[0];
    const state: ChainState = { decimals: next(), paused: next() };
    if (a.kind === 'stock') Object.assign(state, { oraclePaused: next(), uiMultiplier: next(), newUIMultiplier: next(), effectiveAt: next() });
    if (a.feed) {
      const feedDecimals = next();
      const round = toWords(mine.shift(), 5);
      // A feed that changed its decimals would silently change every price.
      if (round && feedDecimals === BigInt(a.feed.decimals)) state.price = { answer: BigInt.asIntN(256, round[1]), updatedAt: Number(round[3]) };
    }
    return state;
  });
}

const API = 'https://api.robinhood.com/rhj';
const sameToken = (address: string) => (x: any) =>
  Array.isArray(x?.deployments) && x.deployments.some((d: any) => d?.chainId === 4663 && String(d?.contractAddress).toLowerCase() === address.toLowerCase());

/** What the issuer says. Null when any part is missing. */
export interface IssuerState {
  halted: boolean;
  tradable: { market: boolean; offHours: boolean };
  multiplier: bigint;
  quotedAt: number;
  /** Start of each day (UTC) on which an unfinished corporate action takes effect. */
  pendingActionDays: number[];
}

export async function readIssuerState(source: EvidenceSource, asset: RegistryEntry): Promise<IssuerState | null> {
  const mine = sameToken(asset.address);
  const [assets, prices, actions] = await Promise.all([
    source.http(`${API}/assets#${asset.symbol}`, (j) => j?.assets?.filter(mine)),
    source.http(`${API}/prices/${asset.symbol}`, (j) => j?.quotes?.filter(mine)),
    source.http(`${API}/corporate-actions#${asset.symbol}`, (j) => j?.corpActions?.filter(mine)),
  ]);
  try {
    const a = (assets.response as any)[0];
    const q = (prices.response as any)[0];
    const tradable = (s: any) => s.whole === 'TRADING_STATUS_TRADABLE';
    const quotedAt = Math.floor(Date.parse(q.generatedAt) / 1000);
    if (typeof q.isTradingHalt !== 'boolean' || !Number.isFinite(quotedAt) || !Array.isArray(actions.response)) return null;
    const day = (d: any) => (d?.year ? [Date.UTC(d.year, d.month - 1, d.day) / 1000] : []);
    return {
      halted: q.isTradingHalt || a.status !== 'ASSET_STATUS_ACTIVE',
      tradable: { market: tradable(a.tradingCapabilities.market), offHours: tradable(a.tradingCapabilities.extended) && tradable(a.tradingCapabilities.overnight) },
      multiplier: parseUnits(a.currentMultiplier, 18),
      quotedAt,
      pendingActionDays: actions.response
        .filter((x: any) => x.status !== 'CORPORATE_ACTION_STATUS_COMPLETED')
        .flatMap((x: any) => [...day(x.exDate), ...day(x.processDate)]),
    };
  } catch {
    return null;
  }
}
