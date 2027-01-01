import { hashValue } from './hash';
import { validateTightening } from './policy-tighten';
import { verifyHashes } from './receipt';
import { ReplaySource, rpcFetch } from './evidence';
import { assess } from './assess';

export interface VerifyResult { level: number; result: 'PASS' | 'FAIL' | 'SKIPPED' | 'NOT_APPLICABLE'; checked?: number; of?: number; }
export function verifyL1(receipt: any): VerifyResult {
  try {
    return { level: 1, result: verifyHashes(receipt) ? 'PASS' : 'FAIL' };
  } catch {
    return { level: 1, result: 'FAIL' }; // not a receipt
  }
}
export async function verifyL2(receipt: any): Promise<VerifyResult> {
  if (!receipt?.inputs || !receipt?.evidence || !receipt?.assessment) return { level: 2, result: 'FAIL' };
  // When an operator set the limits, the receipt carries that policy. Its hash must match, and the policy
  // actually used may only be stricter. Broken inputs fail closed.
  try {
    const pp = receipt.assessment.policyProvenance;
    if (pp?.operatorPolicyHash) {
      const base = receipt.inputs.operatorPolicy ?? receipt.inputs.policy ?? null;
      if (hashValue(base) !== pp.operatorPolicyHash) return { level: 2, result: 'FAIL' };
      if (!validateTightening(base, receipt.inputs.policy).ok) return { level: 2, result: 'FAIL' };
    }
  } catch {
    return { level: 2, result: 'FAIL' };
  }
  try {
    const src = new ReplaySource(receipt.evidence as any[]);
    const rebuilt = await assess({ source: src as any, action: receipt.inputs.action, policy: receipt.inputs.policy, registrySlice: receipt.inputs.registrySlice });
    const a = receipt.assessment;
    const b = (rebuilt as any).assessment;
    const derived = (x: any) => hashValue({ ...x, hashes: undefined, policyProvenance: undefined });
    if (derived(a) !== derived(b)) return { level: 2, result: 'FAIL' };
    if (!verifyHashes(receipt)) return { level: 2, result: 'FAIL' };
    return { level: 2, result: 'PASS' };
  } catch {
    return { level: 2, result: 'FAIL' };
  }
}
export async function verifyL3(receipt: any, rpcProvided: boolean, rpcUrl?: string): Promise<VerifyResult> {
  if (!rpcProvided || !rpcUrl) return { level: 3, result: 'SKIPPED' };
  const chain = receipt?.assessment?.chain ?? receipt?.chain;
  if (!chain?.blockNumber || !chain?.blockHash) return { level: 3, result: 'SKIPPED' };
  const items = (receipt?.evidence ?? []).filter((e: any) => e?.source === 'rpc' && e?.class === 'onchain-reverifiable');
  if (!Array.isArray(receipt?.evidence) || items.length === 0) {
    // No onchain-reverifiable evidence to check: never claim success for unchecked evidence.
    return { level: 3, result: 'FAIL', checked: 0, of: 0 };
  }
  let checked = 0;
  for (const it of items) {
    try {
      const { method, params } = it.request;
      const json = await rpcFetch(rpcUrl, method, params);
      if (json?.error) return { level: 3, result: 'FAIL', checked, of: items.length };
      if (json?.result === undefined || json?.result === null) return { level: 3, result: 'FAIL', checked, of: items.length };
      if (hashValue(json.result) !== hashValue(it.response)) return { level: 3, result: 'FAIL', checked, of: items.length };
      checked++;
    } catch {
      // Network/RPC exceptions mid-verification are failures, not skips.
      return { level: 3, result: 'FAIL', checked, of: items.length };
    }
  }
  return { level: 3, result: 'PASS', checked, of: items.length };
}
export async function verify(receipt: any, levels: number[] = [1, 2], rpcProvided: boolean = false, rpcUrl?: string): Promise<VerifyResult[]> {
  const out: VerifyResult[] = [];
  for (const l of levels) {
    if (l === 1) out.push(verifyL1(receipt));
    else if (l === 2) out.push(await verifyL2(receipt));
    else if (l === 3) out.push(await verifyL3(receipt, rpcProvided, rpcUrl));
    else out.push({ level: l, result: 'SKIPPED' });
  }
  return out;
}