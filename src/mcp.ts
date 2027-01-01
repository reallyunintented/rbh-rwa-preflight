import pkg from '../package.json';
import { assess } from './assess';
import { DEFAULT_POLICY } from './default-policy';
import type { EvidenceSource } from './evidence';
import { applyOperatorPolicy } from './policy-tighten';
import { redactText } from './redact';
import { findAsset } from './registry';
import { verify } from './verify';

const object = (properties: object, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const address = { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' };

export const MCP_TOOLS = [
  {
    name: 'preflight_assess',
    description: 'Check one unsigned Robinhood Chain Stock Token swap before it is signed. Returns READY, DEFER, HUMAN_REVIEW or BLOCKED with the reason for each check. Only READY means no check failed. HUMAN_REVIEW means a person must decide. Never signs or sends anything.',
    inputSchema: object({
      action: object({
        kind: { const: 'swap_exact_in' }, chainId: { const: 4663 }, account: { ...address, description: 'The address that will sign and send' },
        tx: object({ to: address, data: { type: 'string', description: 'Calldata, 0x hex' }, value: { type: 'string', description: 'Wei, 0x hex or decimal' } }, ['to', 'data', 'value']),
        intent: { type: 'object', description: 'Optional: what the swap is meant to do (tokenIn, tokenOut, amountIn, minAmountOut, recipient, deadline). A difference from the calldata blocks it.' },
      }, ['kind', 'chainId', 'account', 'tx']),
      policy: { type: 'object', description: 'Optional limits. See preflight_default_policy. If the operator set limits, these can only be stricter.' },
      includeReceipt: { type: 'boolean', description: 'Also return the full receipt with all evidence (about 100 KB)' },
    }, ['action']),
  },
  {
    name: 'preflight_verify',
    description: 'Check a receipt from preflight_assess. Level 1: not altered. Level 2: the verdict follows from its evidence. Level 3: the evidence matches the chain; public nodes only keep about an hour of history.',
    inputSchema: object({ receipt: { type: 'object' }, levels: { type: 'array', items: { enum: [1, 2, 3] } } }, ['receipt']),
  },
  {
    name: 'preflight_describe_asset',
    description: 'Look up a Stock Token or USDG by symbol or address in the registry: address, decimals and price feed.',
    inputSchema: object({ asset: { type: 'string' } }, ['asset']),
  },
  { name: 'preflight_default_policy', description: 'The limits used when none are given, and the operator\'s limits if set.', inputSchema: object({}) },
];

export interface McpConfig { rpcUrl?: string; operator?: { policy: any; hash: string }; source?: () => EvidenceSource }

async function callTool(name: string, args: any, cfg: McpConfig): Promise<unknown> {
  if (name === 'preflight_default_policy') return { policy: cfg.operator?.policy ?? DEFAULT_POLICY, setByOperator: Boolean(cfg.operator) };
  if (name === 'preflight_describe_asset') return findAsset(String(args.asset)) ?? { error: 'ASSET_UNKNOWN' };
  if (name === 'preflight_verify') return verify(args.receipt, args.levels ?? [1, 2], Boolean(cfg.rpcUrl), cfg.rpcUrl);
  if (name === 'preflight_assess') {
    if (!cfg.rpcUrl && !cfg.source) throw new Error('RHC_RPC_URL is not set on the server');
    const limits = cfg.operator ? applyOperatorPolicy(cfg.operator.policy, cfg.operator.hash, args.policy) : { policy: { ...DEFAULT_POLICY, ...args.policy } };
    const receipt: any = await assess({ rpcUrl: cfg.rpcUrl, source: cfg.source?.(), action: args.action, ...limits });
    return args.includeReceipt ? receipt : receipt.assessment;
  }
  throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
}

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** Answers one JSON-RPC message. Null for notifications, which get no answer. */
export async function handleMessage(msg: any, cfg: McpConfig): Promise<object | null> {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  if (msg.id === undefined) return null;
  const reply = (result: object) => ({ jsonrpc: '2.0', id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
  switch (msg.method) {
    case 'initialize': {
      const wanted = msg.params?.protocolVersion;
      return reply({ protocolVersion: VERSIONS.includes(wanted) ? wanted : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: pkg.name, version: pkg.version } });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: MCP_TOOLS });
    case 'tools/call':
      try {
        const result = await callTool(msg.params?.name, msg.params?.arguments ?? {}, cfg);
        return reply({ content: [{ type: 'text', text: JSON.stringify(result) }] });
      } catch (e: any) {
        const message = redactText(String(e?.message ?? e));
        return e?.code === -32602 ? fail(-32602, message) : reply({ content: [{ type: 'text', text: message }], isError: true });
      }
    default: return fail(-32601, 'Method not found');
  }
}
