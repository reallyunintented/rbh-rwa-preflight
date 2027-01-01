import { decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters, zeroAddress } from 'viem';
import type { Address, Hex } from '../types.js';

export const DECODER_ID = 'universal-router-v4-exact-in-single';
// Address: docs/CHAIN_FACTS.md fact O9. Codehash: docs/probes/router-codehash-probe.json.
export const UNIVERSAL_ROUTER_ADDRESS = '0x8876789976dEcBfCbBbe364623C63652db8C0904' as const;
export const UNIVERSAL_ROUTER_CODEHASH = '0x2ce6aaaf9f4151f5e1cbf774668772f17f532ae11b15e9284fd0a072a8b0fbde' as const;

const V4_SWAP_COMMAND = '0x10';
// SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL: the sender pays and the sender receives.
const ACTIONS = '0x060c0f';

const EXECUTE = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']);
const V4_INPUT = parseAbiParameters('bytes actions, bytes[] params');
// IV4Router.ExactInputSingleParams, Uniswap/v4-periphery src/interfaces/IV4Router.sol.
const SWAP = parseAbiParameters([
  'Swap swap',
  'struct Swap { PoolKey poolKey; bool zeroForOne; uint128 amountIn; uint128 amountOutMinimum; uint256 minHopPriceX36; bytes hookData; }',
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
]);
const CURRENCY_AMOUNT = parseAbiParameters('address currency, uint256 amount');

export interface PoolKey {
  currency0: Address;
  currency1: Address;
  /** Pips: 1_000_000 = 100%. 0x800000 marks a dynamic fee. */
  fee: number;
  tickSpacing: number;
  hooks: Address;
}

export interface DecodedUniversalRouterV4 {
  decoderId: string;
  routerCodehash: Hex;
  poolKey: PoolKey;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  minAmountOut: bigint;
  recipient: Address;
  /** Unix time. */
  deadline: bigint;
}

export type DecodeResult =
  | { ok: true; decoded: DecodedUniversalRouterV4 }
  | { ok: false; reason: 'CODEHASH_UNKNOWN' | 'TX_FORMAT_UNSUPPORTED' };

const UNSUPPORTED = { ok: false, reason: 'TX_FORMAT_UNSUPPORTED' } as const;

/**
 * Supports one shape: a single-pool exact-input swap, paid by and delivered to the sender.
 * Every level must re-encode to the same bytes. The router reads calldata by its own rules, so an unusual
 * encoding could mean something else there than it does here.
 */
export function decodeUniversalRouterV4(input: {
  to: Address;
  data: Hex;
  value: string;
  account: Address;
  routerAddress: Address;
  routerCodehash: Hex | null;
  supportedCodehashes: readonly Hex[];
}): DecodeResult {
  if (input.to.toLowerCase() !== input.routerAddress.toLowerCase()) return { ok: false, reason: 'CODEHASH_UNKNOWN' };
  if (!input.routerCodehash || !input.supportedCodehashes.includes(input.routerCodehash)) return { ok: false, reason: 'CODEHASH_UNKNOWN' };

  try {
    const { args } = decodeFunctionData({ abi: EXECUTE, data: input.data });
    const [commands, inputs, deadline] = args;
    if (commands !== V4_SWAP_COMMAND || inputs.length !== 1) return UNSUPPORTED;
    if (encodeFunctionData({ abi: EXECUTE, args }) !== input.data.toLowerCase()) return UNSUPPORTED;

    const v4 = decodeAbiParameters(V4_INPUT, inputs[0]);
    const [actions, params] = v4;
    if (actions !== ACTIONS || params.length !== 3) return UNSUPPORTED;
    if (encodeAbiParameters(V4_INPUT, v4) !== inputs[0]) return UNSUPPORTED;

    const swapArgs = decodeAbiParameters(SWAP, params[0]);
    const settle = decodeAbiParameters(CURRENCY_AMOUNT, params[1]);
    const take = decodeAbiParameters(CURRENCY_AMOUNT, params[2]);
    if (encodeAbiParameters(SWAP, swapArgs) !== params[0]) return UNSUPPORTED;
    if (encodeAbiParameters(CURRENCY_AMOUNT, settle) !== params[1]) return UNSUPPORTED;
    if (encodeAbiParameters(CURRENCY_AMOUNT, take) !== params[2]) return UNSUPPORTED;

    const [swap] = swapArgs;
    const { poolKey } = swap;
    const [tokenIn, tokenOut] = swap.zeroForOne
      ? [poolKey.currency0, poolKey.currency1]
      : [poolKey.currency1, poolKey.currency0];
    // Paying or collecting another currency than the swap's, or amount 0 ("use whatever the router holds").
    if (settle[0] !== tokenIn || take[0] !== tokenOut || swap.amountIn === 0n) return UNSUPPORTED;
    // ETH sent along with a token swap stays in the router, where anyone can take it.
    if (BigInt(input.value) !== (tokenIn === zeroAddress ? swap.amountIn : 0n)) return UNSUPPORTED;

    return {
      ok: true,
      decoded: {
        decoderId: DECODER_ID,
        routerCodehash: input.routerCodehash,
        poolKey,
        tokenIn,
        tokenOut,
        amountIn: swap.amountIn,
        // The router enforces both minimums, so the higher one counts.
        minAmountOut: swap.amountOutMinimum > take[1] ? swap.amountOutMinimum : take[1],
        recipient: input.account,
        deadline,
      },
    };
  } catch {
    return UNSUPPORTED;
  }
}
