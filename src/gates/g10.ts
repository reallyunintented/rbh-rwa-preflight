// Uniswap v4 marks pools whose hook sets the fee per swap with this value.
const DYNAMIC_FEE = 0x800000;

export function g10Policy(input: { tokenAllowed: boolean; recipientAllowed: boolean; minAmountOutZero: boolean; decodeMismatch?: boolean; /** Unix time from the calldata. */ deadlineSec?: number | bigint; /** Pinned block time. */ nowSec?: number; maxDeadlineSec?: number; poolAllowed?: boolean; /** Uniswap pips: 1 bps = 100 pips. */ poolFeePips?: number; maxPoolFeeBps?: number; notionalOk?: boolean; }) {
  if (!input.tokenAllowed) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['TOKEN_NOT_ALLOWED'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  if (input.decodeMismatch) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['DECODE_MISMATCH'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  if (!input.recipientAllowed) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['RECIPIENT_NOT_ALLOWED'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  if (input.minAmountOutZero) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['SLIPPAGE_UNBOUNDED'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  if (input.deadlineSec !== undefined) {
    if (BigInt(input.deadlineSec) === 0n) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['DEADLINE_MISSING'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
    if (input.maxDeadlineSec !== undefined && BigInt(input.deadlineSec) > BigInt(input.nowSec ?? 0) + BigInt(input.maxDeadlineSec)) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['DEADLINE_TOO_FAR'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  }
  if (input.poolAllowed === false) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['POOL_NOT_ALLOWED'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  if (input.poolFeePips !== undefined && input.maxPoolFeeBps !== undefined && (input.poolFeePips === DYNAMIC_FEE || input.poolFeePips > input.maxPoolFeeBps * 100)) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['POOL_FEE_EXCEEDS_POLICY'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  if (input.notionalOk === false) return { gate: 'G10_POLICY', status: 'FAIL_HARD', reasons: ['NOTIONAL_EXCEEDS_POLICY'], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  return { gate: 'G10_POLICY', status: 'PASS', reasons: [], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
}