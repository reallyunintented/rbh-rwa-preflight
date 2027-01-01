import { z } from 'zod';

export const AddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
export const HexSchema = z.string().regex(/^0x[0-9a-fA-F]*$/);

const bps = z.number().int().min(0);
const sec = z.number().int().min(0);

// Strict: a misspelled limit must be an error, not a limit that silently does nothing.
export const PolicySchema = z.strictObject({
  allowTokens: z.array(AddressSchema).optional(),
  /** USDG base units (6 decimals). */
  maxNotionalQuote: z.string().regex(/^\d+$/).optional(),
  maxSlippageBps: bps,
  maxOracleDeviationBps: bps,
  maxPoolFeeBps: bps,
  /** currency0/currency1/fee/tickSpacing/hooks */
  allowedPools: z.array(z.string()).optional(),
  /** Pools with a hook are refused unless the hook is listed here. */
  allowedHooks: z.array(AddressSchema).optional(),
  maxFeedAgeSecInSession: sec.optional(),
  offSessionPolicy: z.enum(['defer', 'warn', 'allow_wider']),
  offSessionMaxDeviationBps: bps.optional(),
  requireIssuerSignals: z.boolean(),
  maxIssuerSignalAgeSec: sec,
  corporateActionLookaheadSec: sec,
  corporateActionLookbackSec: sec,
  maxDeadlineSec: sec,
  allowedRecipients: z.union([z.array(AddressSchema), z.literal('self')]),
  maxAssessmentAgeSec: sec,
  pinBlockTag: z.enum(['latest', 'safe', 'finalized']),
  sequencerAssurance: z.enum(['strict', 'degraded']).optional(),
  sequencerMaxGapSec: sec.optional(),
  sequencerMaxHeadLagSec: sec.optional(),
});

export const ActionSchema = z.object({
  kind: z.literal('swap_exact_in'),
  chainId: z.number().int().positive(),
  account: AddressSchema,
  tx: z.object({ to: AddressSchema, data: HexSchema, value: z.string().regex(/^(0x[0-9a-fA-F]+|\d+)$/) }),
  intent: z.record(z.string(), z.unknown()).optional(),
});
