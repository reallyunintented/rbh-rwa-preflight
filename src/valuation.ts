import type { RegistryEntry } from './registry';

const SCALE = 10n ** 36n;
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** USD value scaled by 1e36. The feed price already includes the multiplier (CHAIN_FACTS F2). */
export function usdValue(amount: bigint, asset: RegistryEntry, price: bigint, round: 'up' | 'down'): bigint {
  const top = amount * price * SCALE;
  const bottom = 10n ** BigInt(asset.decimals! + asset.feed!.decimals);
  return round === 'up' ? ceilDiv(top, bottom) : top / bottom;
}

/** How much less `out` is worth than `paid`, in basis points, rounded up. Negative when it is worth more. */
export function lossBps(paid: bigint, out: bigint): number {
  return out <= paid ? Number(ceilDiv((paid - out) * 10_000n, paid)) : -Number(ceilDiv((out - paid) * 10_000n, paid));
}

/** USD value (1e36) in USDG units (6 decimals), rounded up. */
export const toQuoteUnits = (usd: bigint) => ceilDiv(usd, 10n ** 30n);
