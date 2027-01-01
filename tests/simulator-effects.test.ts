import { describe, it, expect } from 'vitest';
import { runSimulation } from '../src/simulator';
import { g8Simulation } from '../src/gates/g8';

const BLOCK = '0x5a16b7b';
const ACCOUNT = '0x1111111111111111111111111111111111111111';
const RECIPIENT = '0x2222222222222222222222222222222222222222';
const TOKEN_IN = '0x3311111111111111111111111111111111111111';
const TOKEN_OUT = '0x4411111111111111111111111111111111111111';

const wad = (n: bigint) => '0x' + n.toString(16).padStart(64, '0');

// State of the four balances and the router allowance, before and after the swap.
// When account == recipient the "recipient" reads hit the same balance, so they always match the account's.
type State = { inAcc: bigint; outAcc: bigint; inRcp: bigint; outRcp: bigint; allow: bigint };
const self = (inn: bigint, out: bigint, allow = 1000n): State => ({ inAcc: inn, outAcc: out, inRcp: inn, outRcp: out, allow });
const other = (inAcc: bigint, outAcc: bigint, inRcp: bigint, outRcp: bigint): State => ({ inAcc, outAcc, inRcp, outRcp, allow: 1000n });
const MAX160 = (1n << 160n) - 1n;

// Shape of a real eth_simulateV1 answer: an array of blocks with calls[].returnData.
function resp(pre: State, post: State, o: { swapOk?: boolean; permit2?: bigint; erc20ToPermit2?: bigint; expiration?: bigint } = {}) {
  const ok = (data: string) => ({ status: '0x1', returnData: data });
  const reads = (s: State) => [s.inAcc, s.outAcc, s.inRcp, s.outRcp, s.allow].map((v) => ok(wad(v)));
  const permit = '0x' + [o.permit2 ?? MAX160, o.expiration ?? 2000n, 0n].map((v) => wad(v).slice(2)).join('');
  return [
    { calls: [...reads(pre), ok(wad(o.erc20ToPermit2 ?? MAX160)), ok(permit)] },
    { calls: [{ status: o.swapOk === false ? '0x0' : '0x1', returnData: '0x' }] },
    { calls: reads(post) },
  ];
}

const SELF = { tokenIn: TOKEN_IN, tokenOut: TOKEN_OUT, recipient: ACCOUNT, amountIn: 1000n, minAmountOut: 900n };
const OTHER = { ...SELF, recipient: RECIPIENT };
const SELF_CLEAN: [State, State] = [self(1000n, 0n), self(0n, 950n)];
const OTHER_CLEAN: [State, State] = [other(1000n, 0n, 0n, 0n), other(0n, 0n, 0n, 950n)];

const run = (src: any, decoded: any) =>
  runSimulation(src, { to: '0x5511111111111111111111111111111111111111', data: '0x', value: '0x0' },
    { blockNumber: BLOCK, account: ACCOUNT, blockTimestamp: 1000, decoded });

describe('simulation: effects verified from STATE (AUDIT F-04)', () => {
  it('clean self-swap -> available, all clean -> G8 PASS', async () => {
    const src = { async rpc() { return { response: resp(...SELF_CLEAN), error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.available).toBe(true);
    expect(sim.unexpectedBalance).toBe(false);
    expect(sim.unexpectedAllowance).toBe(false);
    expect(g8Simulation(sim).status).toBe('PASS');
  });

  it('clean cross-swap (recipient != account) -> PASS', async () => {
    const src = { async rpc() { return { response: resp(...OTHER_CLEAN), error: undefined }; } };
    const sim = await run(src, OTHER);
    expect(sim.available).toBe(true);
    expect(sim.unexpectedBalance).toBe(false);
  });

  it('inflow < minAmountOut -> unexpectedBalance -> G8 FAIL_HARD', async () => {
    const src = { async rpc() { return { response: resp(self(1000n, 0n), self(0n, 850n)), error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.unexpectedBalance).toBe(true);
    expect(g8Simulation(sim).status).toBe('FAIL_HARD');
  });

  it('outflow > decoded amountIn -> unexpectedBalance', async () => {
    const src = { async rpc() { return { response: resp(self(2000n, 0n), self(100n, 950n)), error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.unexpectedBalance).toBe(true);
  });

  it('allowance changed during swap -> unexpectedAllowance -> G8 FAIL_HARD', async () => {
    const src = { async rpc() { return { response: resp(self(1000n, 0n), self(0n, 950n, 0n)), error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.unexpectedAllowance).toBe(true);
    expect(g8Simulation(sim).status).toBe('FAIL_HARD');
  });

  it('unexpected tokenIn at recipient (recipient != account) -> unexpectedBalance', async () => {
    const src = { async rpc() { return { response: resp(other(1000n, 0n, 0n, 0n), other(0n, 0n, 50n, 950n)), error: undefined }; } };
    const sim = await run(src, OTHER);
    expect(sim.unexpectedBalance).toBe(true);
  });

  it('reverted swap -> reverted -> G8 FAIL_HARD (SIM_REVERT even though simply unavailable would be UNKNOWN)', async () => {
    const src = { async rpc() { return { response: resp(...SELF_CLEAN, { swapOk: false }), error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.reverted).toBe(true);
    expect(sim.unexpectedBalance).toBe(false);
  });

  it('a stateDiff-SHAPED field alone must NEVER flip available:true (fence for the truthy-field shortcut)', async () => {
    const bogus = { stateDiff: { some: 'field' }, calls: [{ calls: [{ status: '0x1', output: '0x' }] }] };
    const src = { async rpc() { return { response: bogus, error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.available).toBe(false);
    expect(g8Simulation(sim).status).toBe('UNKNOWN');
  });

  it('short hex that looks like a status can never be parsed as a balance (unparseable -> UNAVAILABLE)', async () => {
    const bogus = {
      calls: [
        { calls: [{ output: '0x1' }] }, // status-like short value -> not a word
        { calls: [{ status: '0x1' }] },
        { calls: [{}, {}, {}, {}, {}] },
      ],
    };
    const src = { async rpc() { return { response: bogus, error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.available).toBe(false);
    expect(g8Simulation(sim).status).toBe('UNKNOWN');
  });

  it('all-zero deltas with success -> outflow must be positive -> unexpectedBalance (weird success is not clean)', async () => {
    const src = { async rpc() { return { response: resp(self(1000n, 0n), self(1000n, 0n)), error: undefined }; } };
    const sim = await run(src, SELF);
    expect(sim.available).toBe(true);
    expect(sim.unexpectedBalance).toBe(true);
  });
});

describe('simulation: amounts and missing approvals', () => {
  const sim = (r: any) => run({ async rpc() { return { response: r, error: undefined }; } }, SELF);
  it('reports what was really spent and received', async () => {
    const r = await sim(resp(...SELF_CLEAN));
    expect([r.spent, r.received]).toEqual([1000n, 950n]);
  });
  it.each([
    ['token not approved for Permit2', { erc20ToPermit2: 999n }],
    ['Permit2 not approved for the router', { permit2: 999n }],
    ['Permit2 approval expired', { expiration: 999n }],
  ])('a revert with %s -> PREREQUISITE_MISSING', async (_n, o) => {
    const g = g8Simulation(await sim(resp(...SELF_CLEAN, { swapOk: false, ...o })));
    expect([g.status, g.reasons]).toEqual(['FAIL_HARD', ['PREREQUISITE_MISSING']]);
  });
  it('a revert with too little balance -> PREREQUISITE_MISSING', async () => {
    expect(g8Simulation(await sim(resp(self(999n, 0n), self(999n, 0n), { swapOk: false }))).reasons).toEqual(['PREREQUISITE_MISSING']);
  });
  it('any other revert -> SIM_REVERT', async () => {
    expect(g8Simulation(await sim(resp(...SELF_CLEAN, { swapOk: false }))).reasons).toEqual(['SIM_REVERT']);
  });
});

describe('runSimulation revert-only mode (decoded null)', () => {
  it('revert is still an honest verified fact; otherwise unavailable', async () => {
    const r1 = await runSimulation(
      { async rpc() { return { response: [{ calls: [{ status: '0x0' }] }], error: undefined }; } },
      { to: '0x5555', data: '0x', value: '0x0' },
      { blockNumber: BLOCK, account: ACCOUNT, decoded: null },
    );
    expect(r1.reverted).toBe(true);
    // a verified revert is FAIL_HARD even when state reads were unavailable
    expect(g8Simulation(r1).status).toBe('FAIL_HARD');
    const r2 = await runSimulation(
      { async rpc() { return { response: [{ calls: [{ status: '0x1' }] }], error: undefined }; } },
      { to: '0x5555', data: '0x', value: '0x0' },
      { blockNumber: BLOCK, account: ACCOUNT, decoded: null },
    );
    expect(r2.reverted).toBe(false);
    expect(r2.available).toBe(false);
  });
});
