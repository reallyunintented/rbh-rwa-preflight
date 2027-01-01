import { hashValue } from './hash';

const TIGHTER: Record<string, (a: any, b: any) => boolean> = {
  maxSlippageBps: (a, b) => b <= a,
  maxOracleDeviationBps: (a, b) => b <= a,
  maxPoolFeeBps: (a, b) => b <= a,
  maxNotionalQuote: (a, b) => BigInt(b) <= BigInt(a),
  maxFeedAgeSecInSession: (a, b) => b <= a,
  maxIssuerSignalAgeSec: (a, b) => b <= a,
  maxDeadlineSec: (a, b) => b <= a,
  maxAssessmentAgeSec: (a, b) => b <= a,
  corporateActionLookaheadSec: (a, b) => b >= a,
  corporateActionLookbackSec: (a, b) => b >= a,
  requireIssuerSignals: (a, b) => (!a && b) || a === b,
  pinBlockTag: (a, b) => (['latest', 'safe', 'finalized'].indexOf(b) >= ['latest', 'safe', 'finalized'].indexOf(a)),
  offSessionMaxDeviationBps: (a, b) => b <= a,
  sequencerMaxGapSec: (a, b) => b <= a,
  sequencerMaxHeadLagSec: (a, b) => b <= a,
  sequencerAssurance: (a, b) => (a === 'degraded' && b === 'strict') || a === b,
};

export function validateTightening(base: any, requested: any): { ok: boolean; loosened: string[] } {
  const loosened: string[] = [];
  for (const field of Object.keys(TIGHTER)) {
    if (requested[field] !== undefined && base[field] !== undefined) {
      if (!TIGHTER[field](base[field], requested[field])) loosened.push(field);
    }
  }
  // Lists may only shrink. No list means "no extra limit", except for hooks, where it means "none allowed".
  const subset = (wanted: string[], allowed: string[]) => wanted.every((x) => allowed.some((y) => x.toLowerCase() === y.toLowerCase()));
  for (const field of ['allowTokens', 'allowedPools']) {
    if (requested[field] !== undefined && base[field] !== undefined && !subset(requested[field], base[field])) loosened.push(field);
  }
  if (requested.allowedHooks !== undefined && !subset(requested.allowedHooks, base.allowedHooks ?? [])) loosened.push('allowedHooks');
  const want = requested.allowedRecipients;
  const have = base.allowedRecipients;
  // 'self' depends on the sender, so it cannot be compared with a list of addresses.
  if (want !== undefined && have !== undefined && want !== have && !(Array.isArray(want) && Array.isArray(have) && subset(want, have))) loosened.push('allowedRecipients');
  if (requested.offSessionPolicy && base.offSessionPolicy) {
    const order = ['allow_wider', 'warn', 'defer'];
    if (order.indexOf(requested.offSessionPolicy) < order.indexOf(base.offSessionPolicy)) loosened.push('offSessionPolicy');
  }
  return { ok: loosened.length === 0, loosened };
}


/**
 * The policy to use when the operator set one. A request may only add or tighten limits.
 * Anything it leaves out comes from the operator, so a request cannot drop a limit.
 */
export function applyOperatorPolicy(operatorPolicy: any, operatorPolicyHash: string, requested?: any) {
  const extra = requested ?? {};
  const { ok, loosened } = validateTightening(operatorPolicy, extra);
  if (!ok) throw new Error(`POLICY_LOOSENED: ${loosened.join(', ')}`);
  return {
    policy: { ...operatorPolicy, ...extra },
    operatorPolicy,
    policyProvenance: { source: 'operator-file', operatorPolicyHash, overrides: Object.keys(extra).filter((k) => hashValue(extra[k]) !== hashValue(operatorPolicy[k] ?? null)) },
  };
}
