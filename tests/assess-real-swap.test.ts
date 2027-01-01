import { describe, it, expect } from 'vitest';
import { assess, poolId } from '../src/assess';
import { verify } from '../src/verify';
import { buildReceipt } from '../src/receipt';
import { applyOperatorPolicy } from '../src/policy-tighten';
import { hashValue } from '../src/hash';
import { action, decoded, fakeChain, MU, NOW, policy, USDG, type World } from './helpers-chain';

const WAD = 10n ** 18n;
const run = async (world: Partial<World> = {}, p: any = {}, a: any = {}) => {
  const receipt: any = await assess({ source: fakeChain(world), action: action(a), policy: policy(p) });
  const gate = (id: string) => receipt.assessment.gates.find((g: any) => g.gate.startsWith(id + '_'));
  return { receipt, gate, verdict: receipt.assessment.verdict, reasons: receipt.assessment.reasons };
};

describe('a healthy real swap', () => {
  it('passes every check except the missing sequencer feed, so a human decides', async () => {
    const r = await run();
    expect(r.receipt.assessment.gates.filter((g: any) => g.status !== 'PASS').map((g: any) => [g.gate, g.status])).toEqual([['G2_SEQUENCER', 'UNKNOWN']]);
    expect(r.verdict).toBe('HUMAN_REVIEW');
    expect(r.receipt.assessment.decoded.symbols).toEqual(['MU', 'USDG']);
    expect(r.receipt.assessment.simulated.spent).toBe(decoded.amountIn.toString());
  });
  it('its receipt verifies', async () => {
    const { receipt } = await run();
    const stored = JSON.parse(JSON.stringify(receipt)); // as read back from a file
    expect((await verify(stored, [1, 2])).map((x) => x.result)).toEqual(['PASS', 'PASS']);
  });
  it('a changed simulation amount is caught even when the hashes are repaired', async () => {
    const { receipt } = await run();
    receipt.assessment.simulated.received = '1';
    const forged = buildReceipt(receipt.assessment, receipt.inputs, receipt.evidence);
    expect((await verify(forged, [1, 2])).map((x) => x.result)).toEqual(['PASS', 'FAIL']);
  });
});

describe('each problem is reported by its own check', () => {
  const day = (t: number) => { const d = new Date(t * 1000); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }; };
  it.each<[string, Partial<World>, any, string, string, string]>([
    ['token paused', { muPaused: 1n }, {}, 'G1', 'FAIL_TRANSIENT', 'PAUSE_FLAG_SET'],
    ['oracle paused', { oraclePaused: 1n }, {}, 'G3', 'FAIL_TRANSIENT', 'ORACLE_PAUSED'],
    ['price too old', { priceAge: 90_000 }, {}, 'G3', 'FAIL_TRANSIENT', 'PRICE_STALE'],
    ['weekend price', { now: NOW + 5 * 86_400 }, {}, 'G3', 'FAIL_TRANSIENT', 'PRICE_STALE_MARKET_CLOSED'],
    ['feed changed its decimals', { feedDecimals: 18n }, {}, 'G3', 'UNKNOWN', 'EVIDENCE_INCOMPLETE'],
    ['split staged for tomorrow', { newMultiplier: 2n * WAD, effectiveAt: BigInt(NOW + 3600) }, {}, 'G4', 'FAIL_TRANSIENT', 'CA_PENDING'],
    ['split an hour ago', { effectiveAt: BigInt(NOW - 1800) }, {}, 'G4', 'FAIL_TRANSIENT', 'CA_RECENT'],
    ['trading halt', { halted: true }, {}, 'G5', 'FAIL_TRANSIENT', 'ISSUER_HALT'],
    ['dividend due tomorrow', { corpActions: [{ status: 'CORPORATE_ACTION_STATUS_IN_PROGRESS', exDate: day(NOW + 30_000) }] }, {}, 'G5', 'FAIL_TRANSIENT', 'CA_PENDING'],
    ['issuer and chain disagree', { issuerMultiplier: '2.000000000000000000' }, {}, 'G5', 'UNKNOWN', 'CA_STATE_INCONSISTENT'],
    ['issuer unreachable', { issuerDown: true }, {}, 'G5', 'UNKNOWN', 'ISSUER_SIGNAL_UNAVAILABLE'],
    ['swap reverts', { revert: true }, {}, 'G8', 'FAIL_HARD', 'SIM_REVERT'],
    ['minimum far below fair value', {}, { maxSlippageBps: 50 }, 'G9', 'FAIL_HARD', 'SLIPPAGE_EXCEEDS_POLICY'],
    ['result far above fair value', { received: decoded.minAmountOut * 2n }, {}, 'G9', 'FAIL_HARD', 'ORACLE_DEVIATION_EXCEEDS_POLICY'],
    ['token not on the allowlist', {}, { allowTokens: [USDG.address] }, 'G10', 'FAIL_HARD', 'TOKEN_NOT_ALLOWED'],
    ['too large', {}, { maxNotionalQuote: '1000000' }, 'G10', 'FAIL_HARD', 'NOTIONAL_EXCEEDS_POLICY'],
    ['deadline too far', {}, { maxDeadlineSec: 1 }, 'G10', 'FAIL_HARD', 'DEADLINE_TOO_FAR'],
    ['pool fee too high', {}, { maxPoolFeeBps: 4 }, 'G10', 'FAIL_HARD', 'POOL_FEE_EXCEEDS_POLICY'],
    ['pool not on the list', {}, { allowedPools: ['x'] }, 'G10', 'FAIL_HARD', 'POOL_NOT_ALLOWED'],
  ])('%s', async (_name, world, p, id, status, reason) => {
    const g = (await run(world, p)).gate(id);
    expect([g.status, g.reasons]).toEqual([status, expect.arrayContaining([reason])]);
  });
  it('allows the same swap when the lists name it', async () => {
    const r = await run({}, { allowTokens: [MU.address.toLowerCase(), USDG.address], allowedPools: [poolId(decoded.poolKey)], maxNotionalQuote: (decoded.minAmountOut * 2n).toString(), maxPoolFeeBps: 5 });
    expect(r.gate('G10').status).toBe('PASS');
  });
  it('catches a declared amount that differs from the transaction', async () => {
    expect((await run({}, {}, { intent: { amountIn: '1' } })).gate('G10').reasons).toEqual(['DECODE_MISMATCH']);
  });
});

describe('never invents an answer', () => {
  it('no chain state -> unknown, not "asset unknown" or "price invalid"', async () => {
    const r = await run({ chainDown: true });
    for (const id of ['G1', 'G3', 'G4', 'G8', 'G9']) expect(r.gate(id).status).toBe('UNKNOWN');
    expect(r.verdict).toBe('HUMAN_REVIEW');
  });
  it('a transaction it cannot read -> unknown everywhere', async () => {
    const r = await run({}, {}, { tx: { ...action().tx, data: '0x12345678' } });
    for (const id of ['G1', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10']) expect(r.gate(id).status).toBe('UNKNOWN');
  });
  it('a misspelled limit is an error', async () => {
    await expect(run({}, { maxNotionalQoute: '1' })).rejects.toThrow('INPUT_INCOMPLETE');
  });
});

describe('operator limits', () => {
  const operator = policy({ maxNotionalQuote: '2000000000' });
  const hash = hashValue(operator);
  it.each([
    ['higher limit', { maxNotionalQuote: '3000000000' }, 'maxNotionalQuote'],
    ['hooks the operator never allowed', { allowedHooks: ['0x' + '11'.repeat(20)] }, 'allowedHooks'],
    ['another recipient', { allowedRecipients: ['0x' + '11'.repeat(20)] }, 'allowedRecipients'],
  ])('an agent cannot loosen them: %s', (_n, asked, field) => {
    expect(() => applyOperatorPolicy(operator, hash, asked)).toThrow(`POLICY_LOOSENED: ${field}`);
  });
  it('leaving a limit out does not drop it, and stricter values count', async () => {
    const limits = applyOperatorPolicy(operator, hash, { maxSlippageBps: 150 });
    expect(limits.policy).toEqual({ ...operator, maxSlippageBps: 150 });
    expect(limits.policyProvenance.overrides).toEqual(['maxSlippageBps']);
    const receipt: any = await assess({ source: fakeChain(), action: action(), ...limits });
    expect((await verify(receipt, [2]))[0].result).toBe('PASS');
    receipt.inputs.policy.maxNotionalQuote = '9000000000';
    expect((await verify(buildReceipt(receipt.assessment, receipt.inputs, receipt.evidence), [2]))[0].result).toBe('FAIL');
  });
});
