import { describe, it, expect } from 'vitest';
import { encodeAbiParameters, encodeFunctionData, parseAbiParameters } from 'viem';
import { decodeUniversalRouterV4 } from '../src/decoders/universal-router-v4';

const ROUTER = '0x8876789976dEcBfCbBbe364623C63652db8C0904' as const;
const CODEHASH = '0x' + '11'.repeat(32) as any;

describe('decoder', () => {
  it('decodes a single V4 swap', () => {
    const poolKey = {
      currency0: '0x0000000000000000000000000000000000000001' as const,
      currency1: '0x0000000000000000000000000000000000000002' as const,
      fee: 3000,
      tickSpacing: 60,
      hooks: '0x0000000000000000000000000000000000000000' as const,
    };
    const swap = parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData) swap');
    const pair = parseAbiParameters('address, uint256');
    const paramBytes = encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), ['0x060c0f', [
      encodeAbiParameters(swap, [{ poolKey, zeroForOne: true, amountIn: 1000n, amountOutMinimum: 900n, minHopPriceX36: 0n, hookData: '0x' }]),
      encodeAbiParameters(pair, [poolKey.currency0, 1000n]),
      encodeAbiParameters(pair, [poolKey.currency1, 950n]),
    ]]);

    const execAbi = [{ type: 'function', name: 'execute', inputs: [
        { type: 'bytes', name: 'commands' },
        { type: 'bytes[]', name: 'inputs' },
        { type: 'uint256', name: 'deadline' },
      ], outputs: [] }] as const;
    const data = encodeFunctionData({
      abi: execAbi as any,
      functionName: 'execute',
      args: [ '0x10', [paramBytes], 123n ],
    });

    const res = decodeUniversalRouterV4({
      to: ROUTER,
      data,
      value: '0x0', account: '0x0000000000000000000000000000000000000003',
      routerAddress: ROUTER,
      routerCodehash: CODEHASH,
      supportedCodehashes: [CODEHASH],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.decoded.amountIn).toBe(1000n);
      expect(res.decoded.minAmountOut).toBe(950n) // the stricter of the two minimums;
      expect(res.decoded.deadline).toBe(123n);
      expect(res.decoded.poolKey.fee).toBe(3000);
    }
  });

  it('rejects unknown command', () => {
    const execAbi2 = [{ type: 'function', name: 'execute', inputs: [
        { type: 'bytes', name: 'commands' },
        { type: 'bytes[]', name: 'inputs' },
      ], outputs: [] }] as const;
    const data = encodeFunctionData({
      abi: execAbi2 as any,
      functionName: 'execute',
      args: [ '0x08', ['0x'], ],
    });
    const res = decodeUniversalRouterV4({
      to: ROUTER, data, value: '0x0', account: '0x0000000000000000000000000000000000000003',
      routerAddress: ROUTER, routerCodehash: CODEHASH, supportedCodehashes: [CODEHASH],
    });
    expect(res.ok).toBe(false);
  });

  it('rejects unknown codehash', () => {
    const res = decodeUniversalRouterV4({
      to: ROUTER, data: '0x' as any, value: '0x0', account: '0x0000000000000000000000000000000000000003',
      routerAddress: ROUTER, routerCodehash: ('0x' + '22'.repeat(32)) as any, supportedCodehashes: [CODEHASH],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('CODEHASH_UNKNOWN');
  });
});
