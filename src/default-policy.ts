/** Defaults from SPEC.md section 7. */
export const DEFAULT_POLICY = {
  maxSlippageBps: 100, maxOracleDeviationBps: 150, maxPoolFeeBps: 100, offSessionPolicy: 'defer', requireIssuerSignals: true,
  maxIssuerSignalAgeSec: 300, corporateActionLookaheadSec: 86400, corporateActionLookbackSec: 3600, maxDeadlineSec: 300,
  allowedRecipients: 'self', maxAssessmentAgeSec: 30, pinBlockTag: 'latest',
} as const;
