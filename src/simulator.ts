import { encodeFunctionData, parseAbi } from 'viem';
import type { Address, Hex } from './types.js';

export interface SimulationResult {
  available: boolean;
  reverted: boolean;
  unexpectedBalance: boolean;
  unexpectedAllowance: boolean;
  prerequisiteMissing: boolean;
  /** What the account really paid and the recipient really received. Only set when available. */
  spent?: bigint;
  received?: bigint;
}

export const UNAVAILABLE_SIMULATION: SimulationResult = {
  available: false,
  reverted: false,
  unexpectedBalance: false,
  unexpectedAllowance: false,
  prerequisiteMissing: false,
};

export interface DecodedSwapEffects {
  tokenIn: string;
  tokenOut: string;
  recipient: string;
  amountIn: bigint;
  minAmountOut: bigint;
}

export interface SimRpcSource {
  rpc(m: string, p: unknown[]): Promise<{ response?: unknown; error?: { message: string } }>;
}

export interface SimCall { status?: string; returnData?: string; error?: unknown }

// Canonical Permit2 deployment, docs/CHAIN_FACTS.md fact O9. The router pulls tokens through it.
export const PERMIT2_ADDRESS = '0x000000000022D473030F116dDEE9F6B43aC78BA3' as const;

const ERC20 = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
]);
const PERMIT2 = parseAbi(['function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)']);

/** Splits a successful call's return data into `count` full 32-byte words, or null. */
export function words(call: SimCall | undefined, count = 1): bigint[] | null {
  const d = call?.returnData;
  if (call?.status !== '0x1' || typeof d !== 'string' || !new RegExp(`^0x[0-9a-fA-F]{${64 * count}}$`).test(d)) return null;
  return Array.from({ length: count }, (_, i) => BigInt('0x' + d.slice(2 + 64 * i, 66 + 64 * i)));
}

/** Runs blocks of calls one after another on top of `blockNumber`. Null when the node gives no usable answer. */
export async function simulateBlocks(source: SimRpcSource, blocks: object[][], blockNumber: string): Promise<SimCall[][] | null> {
  const item = await source.rpc('eth_simulateV1', [{ blockStateCalls: blocks.map((calls) => ({ calls })) }, blockNumber]);
  if (item.error || !Array.isArray(item.response) || item.response.length !== blocks.length) return null;
  const out = item.response.map((b: any) => b?.calls);
  return out.every((calls, i) => Array.isArray(calls) && calls.length === blocks[i].length) ? out : null;
}

const reverted = (c: SimCall) => Boolean(c?.error) || c?.status === '0x0';

export async function runSimulation(
  source: SimRpcSource,
  tx: { to: string; data: string; value: string },
  opts: { blockNumber: string; blockTimestamp?: number; account: string; decoded: DecodedSwapEffects | null },
): Promise<SimulationResult> {
  const swap = { from: opts.account, to: tx.to, data: tx.data, value: tx.value };
  const dec = opts.decoded;
  if (!dec) {
    // Without decoded tokens no effect can be claimed. A revert is still a fact.
    const blocks = await simulateBlocks(source, [[swap]], opts.blockNumber);
    return { ...UNAVAILABLE_SIMULATION, reverted: blocks ? reverted(blocks[0][0]) : false };
  }

  const account = opts.account as Address;
  const recipient = dec.recipient as Address;
  const tokenIn = dec.tokenIn as Address;
  const balance = (token: string, who: Address) => ({ to: token, data: encodeFunctionData({ abi: ERC20, functionName: 'balanceOf', args: [who] }) });
  const allowance = (spender: string) => ({ to: tokenIn, data: encodeFunctionData({ abi: ERC20, functionName: 'allowance', args: [account, spender as Address] }) });
  const reads = [
    balance(tokenIn, account),
    balance(dec.tokenOut, account),
    balance(tokenIn, recipient),
    balance(dec.tokenOut, recipient),
    allowance(tx.to),
  ];
  const permit: { to: string; data: Hex } = {
    to: PERMIT2_ADDRESS,
    data: encodeFunctionData({ abi: PERMIT2, args: [account, tokenIn, tx.to as Address] }),
  };

  const blocks = await simulateBlocks(source, [[...reads, allowance(PERMIT2_ADDRESS), permit], [swap], reads], opts.blockNumber);
  if (!blocks) return { ...UNAVAILABLE_SIMULATION };
  const [preCalls, [swapCall], postCalls] = blocks;
  const pre = preCalls.slice(0, reads.length).map((c) => words(c)?.[0]);

  if (reverted(swapCall)) {
    const toPermit2 = words(preCalls[5])?.[0];
    const toRouter = words(preCalls[6], 3);
    const prerequisiteMissing =
      (pre[0] !== undefined && pre[0] < dec.amountIn) ||
      (toPermit2 !== undefined && toPermit2 < dec.amountIn) ||
      (toRouter !== null && (toRouter[0] < dec.amountIn || (opts.blockTimestamp !== undefined && toRouter[1] < BigInt(opts.blockTimestamp))));
    return { ...UNAVAILABLE_SIMULATION, reverted: true, prerequisiteMissing };
  }

  const post = postCalls.map((c) => words(c)?.[0]);
  if (swapCall.status !== '0x1' || pre.includes(undefined) || post.includes(undefined)) return { ...UNAVAILABLE_SIMULATION };
  const change = (i: number) => post[i]! - pre[i]!;

  const spent = -change(0);
  const received = change(3);
  const sameAccount = dec.recipient.toLowerCase() === opts.account.toLowerCase();
  const unexpectedBalance =
    spent <= 0n || spent > dec.amountIn || received < dec.minAmountOut ||
    // With a separate recipient, nothing else may move. Otherwise these reads are the same two balances again.
    (!sameAccount && (change(1) !== 0n || change(2) !== 0n));

  return { available: true, reverted: false, unexpectedBalance, unexpectedAllowance: change(4) !== 0n, prerequisiteMissing: false, spent, received };
}
