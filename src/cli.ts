import { readFileSync } from 'node:fs';
import { verify } from './verify';
import { assess } from './assess';
import { loadOperatorPolicy } from './policy-loader';
import { applyOperatorPolicy } from './policy-tighten';
import { DEFAULT_POLICY } from './default-policy';
import { redactText } from './redact';

(async () => {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (cmd === 'verify') {
    const file = args[1];
    const policyEnvIndex = args.indexOf('--policy-env');
    const operatorHash = policyEnvIndex === -1 ? null : loadOperatorPolicy(args[policyEnvIndex + 1]).hash;
    const receipt = JSON.parse(readFileSync(file, 'utf8'));
    const res: unknown[] = await verify(receipt, [1, 2]);
    if (operatorHash) res.push({ check: 'operator-policy', result: receipt.assessment?.policyProvenance?.operatorPolicyHash === operatorHash ? 'PASS' : 'FAIL' });
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'assess') {
    const file = args[1];
    const input = JSON.parse(readFileSync(file, 'utf8'));
    const rpcUrl = process.env.RHC_RPC_URL;
    if (!rpcUrl) { console.log(JSON.stringify({ error: 'RHC_RPC_URL missing' })); process.exit(1); }
    const envIndex = args.indexOf('--policy-env');
    let limits: any = { policy: { ...DEFAULT_POLICY, ...input.policy } };
    if (envIndex !== -1) {
      const { policy, hash } = loadOperatorPolicy(args[envIndex + 1]);
      limits = applyOperatorPolicy(policy, hash, input.policy);
    }
    const receipt = await assess({ rpcUrl, action: input.action, ...limits });
    console.log(JSON.stringify(receipt, null, 2));
  } else {
    console.log('rwa-preflight: assess <input.json> [--policy-env ENV] | verify <receipt.json> [--policy-env ENV]');
  }
})().catch((e: any) => {
  console.log(JSON.stringify({ error: redactText(String(e?.message ?? e)) }));
  process.exitCode = 1;
});