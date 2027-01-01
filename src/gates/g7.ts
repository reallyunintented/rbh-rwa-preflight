export function g7Decode(input: { decoderOk: boolean; decoderReason?: string; }) {
  if (!input.decoderOk) {
    const reason = input.decoderReason ?? 'TX_FORMAT_UNSUPPORTED';
    return { gate: 'G7_DECODE', status: 'UNKNOWN', reasons: [reason], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
  }
  return { gate: 'G7_DECODE', status: 'PASS', reasons: [], enforcement: 'tx-enforced', details: {}, evidenceRefs: [] } as any;
}