import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeUniversalRouterV4, UNIVERSAL_ROUTER_ADDRESS, UNIVERSAL_ROUTER_CODEHASH } from '../src/decoders/universal-router-v4';
import { codehash } from '../src/codehash';

// Recorded from the chain, not written by hand: what the router really accepts, and what really moved.
const { swaps } = JSON.parse(readFileSync('fixtures/real-router-swaps.json', 'utf8'));

const decode = (s: any, over: any = {}) => decodeUniversalRouterV4({
  to: s.to, data: s.data, value: s.value, account: s.from,
  routerAddress: UNIVERSAL_ROUTER_ADDRESS, routerCodehash: UNIVERSAL_ROUTER_CODEHASH, supportedCodehashes: [UNIVERSAL_ROUTER_CODEHASH], ...over,
});
const results = swaps.map((s: any) => ({ s, r: decode(s) }));
const ok = results.filter((x: any) => x.r.ok);

describe('decoder on recorded swaps', () => {
  it('reads the supported format, including stock-token swaps', () => {
    expect(ok.length).toBeGreaterThanOrEqual(30);
    expect(ok.filter((x: any) => x.s.stock).length).toBeGreaterThanOrEqual(12);
  });

  it('agrees with the tokens and amounts that actually moved', () => {
    let compared = 0;
    for (const { s, r } of ok) {
      const d = r.decoded;
      expect(d.recipient.toLowerCase()).toBe(s.from.toLowerCase());
      if (s.sent.length === 1) {
        expect(s.sent[0].token.toLowerCase()).toBe(d.tokenIn.toLowerCase());
        expect(BigInt(s.sent[0].amount)).toBe(d.amountIn);
        compared++;
      }
      if (s.received.length === 1) {
        expect(s.received[0].token.toLowerCase()).toBe(d.tokenOut.toLowerCase());
        expect(BigInt(s.received[0].amount) >= d.minAmountOut).toBe(true);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(30);
  });

  it('rejects everything else as unsupported instead of guessing', () => {
    for (const { r } of results.filter((x: any) => !x.r.ok)) expect(r.reason).toBe('TX_FORMAT_UNSUPPORTED');
  });

  it('rejects ETH sent along with a token swap: the router would keep it', () => {
    const erc20 = ok.find((x: any) => x.s.value === '0x0').s;
    expect(decode(erc20, { value: '0x1' }).ok).toBe(false);
  });

  it('rejects any changed or added byte that the strict encoding would not produce', () => {
    const s = ok[0].s;
    expect(decode(s, { data: s.data + '00' }).ok).toBe(false);
  });
});

describe('router fingerprint', () => {
  it('hashes the code bytes, as the chain does (EXTCODEHASH)', () => {
    // keccak256 of the single byte 0x00, a published constant.
    expect(codehash('0x00')).toBe('0xbc36789e7a1e281436464229828f817d6612f7b477d66591ff96a9e064bcc98a');
    expect(codehash('0x')).toBeNull();
  });
});
