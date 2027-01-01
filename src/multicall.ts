import { decodeFunctionResult, encodeFunctionData, multicall3Abi } from 'viem';
import type { Hex } from './types.js';
import type { SimRpcSource } from './simulator';

// Canonical deployment, same address on every chain: https://www.multicall3.com. Code confirmed on 4663, 2027-01-01.
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;

/** Many reads at one block in a single eth_call. Each answer is its return data, or null if that read failed. */
export async function readMany(source: SimRpcSource, calls: { to: string; data: Hex }[], blockNumber: string): Promise<(Hex | null)[] | null> {
  const data = encodeFunctionData({
    abi: multicall3Abi, functionName: 'aggregate3',
    args: [calls.map((c) => ({ target: c.to as Hex, allowFailure: true, callData: c.data }))],
  });
  const item = await source.rpc('eth_call', [{ to: MULTICALL3_ADDRESS, data }, blockNumber]);
  if (item.error || typeof item.response !== 'string' || item.response === '0x') return null;
  const results = decodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', data: item.response as Hex });
  return results.length === calls.length ? results.map((r) => (r.success ? r.returnData : null)) : null;
}

/** First 32-byte words of an answer. Null unless it has at least `count` full words. */
export function toWords(data: Hex | null | undefined, count = 1): bigint[] | null {
  if (!data || data.length < 2 + 64 * count) return null;
  return Array.from({ length: count }, (_, i) => BigInt('0x' + data.slice(2 + 64 * i, 66 + 64 * i)));
}
