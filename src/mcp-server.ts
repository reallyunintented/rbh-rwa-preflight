// MCP server over stdio: one JSON-RPC message per line.
//   RHC_RPC_URL=... tsx src/mcp-server.ts [--policy-env NAME]
// The operator sets the node and the limits here, at start. An agent's request cannot change or skip either.
import { createInterface } from 'node:readline';
import { handleMessage, type McpConfig } from './mcp';
import { loadOperatorPolicy } from './policy-loader';
import { redactText } from './redact';
import { PolicySchema } from './schemas';

const cfg: McpConfig = { rpcUrl: process.env.RHC_RPC_URL };
const i = process.argv.indexOf('--policy-env');
if (i !== -1) {
  try {
    cfg.operator = loadOperatorPolicy(process.argv[i + 1] ?? '');
    PolicySchema.parse(cfg.operator.policy);
  } catch (e: any) {
    // Running without the operator's limits would be worse than not running.
    console.error(`operator policy not usable: ${redactText(String(e?.message ?? e))}`);
    process.exit(1);
  }
}

const send = (m: object | null) => { if (m) process.stdout.write(JSON.stringify(m) + '\n'); };
createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  send(await handleMessage(msg, cfg));
});
