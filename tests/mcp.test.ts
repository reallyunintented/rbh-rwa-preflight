import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleMessage, MCP_TOOLS } from '../src/mcp';
import { DEFAULT_POLICY } from '../src/default-policy';
import { hashValue } from '../src/hash';
import { action, fakeChain, policy } from './helpers-chain';

const call = async (name: string, args: any, cfg: any = { source: fakeChain }) => {
  const r: any = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, cfg);
  const text = r.result?.content[0].text;
  return { ...r, isError: Boolean(r.result?.isError), text, json: text?.startsWith('{') || text?.startsWith('[') ? JSON.parse(text) : undefined };
};

// Starts the real server, as an MCP client does: stdin stays open and answers must arrive anyway.
function session(lines: object[], answers: number, args: string[] = [], env: Record<string, string> = {}) {
  return new Promise<{ out: any[]; code: number | null; err: string }>((resolve) => {
    const p = spawn(process.execPath, [join('node_modules', 'tsx', 'dist', 'cli.mjs'), join('src', 'mcp-server.ts'), ...args], { env: { ...process.env, ...env } });
    let out = ''; let err = '';
    const done = (code: number | null) => resolve({ out: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)), code, err });
    p.stderr.on('data', (c) => { err += c; });
    p.stdout.on('data', (c) => { out += c; if (out.split('\n').length > answers) { p.kill(); done(null); } });
    p.on('exit', (code) => done(code));
    for (const l of lines) p.stdin.write(JSON.stringify(l) + '\n');
  });
}

describe('MCP server', () => {
  it('completes the standard handshake and lists its tools', async () => {
    const { out } = await session([
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    ], 2);
    expect(out[0].result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'rwa-preflight' } });
    expect(out[1].result.tools.map((t: any) => t.name)).toEqual(['preflight_assess', 'preflight_verify', 'preflight_describe_asset', 'preflight_default_policy']);
  }, 20_000);

  it('refuses to start when the operator policy is broken', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rwa-')), 'policy.json');
    writeFileSync(file, JSON.stringify({ ...DEFAULT_POLICY, maxNotionalQoute: '1' }));
    const r = await session([], 1, ['--policy-env', 'OP_POLICY'], { OP_POLICY: file });
    expect([r.code, r.out]).toEqual([1, []]);
  }, 20_000);

  it('every listed tool answers', async () => {
    const args: any = { preflight_assess: { action: action() }, preflight_verify: { receipt: {} }, preflight_describe_asset: { asset: 'aapl' } };
    for (const t of MCP_TOOLS) expect((await call(t.name, args[t.name] ?? {})).isError, t.name).toBe(false);
  });

  it('assesses with the default limits and keeps the answer short', async () => {
    const r = await call('preflight_assess', { action: action(), policy: { maxDeadlineSec: 10 * 86400, maxSlippageBps: 200 } });
    expect(r.json.verdict).toBe('HUMAN_REVIEW');
    expect(r.text.length).toBeLessThan(6000);
  });

  it('an agent cannot loosen or skip the operator limits, or choose the node', async () => {
    const operator = policy({ maxNotionalQuote: '1000000' });
    const cfg = { source: fakeChain, operator: { policy: operator, hash: hashValue(operator) } };
    expect((await call('preflight_assess', { action: action() }, cfg)).json.reasons).toContain('NOTIONAL_EXCEEDS_POLICY');
    const loose = await call('preflight_assess', { action: action(), policy: { maxNotionalQuote: '9000000000' } }, cfg);
    expect([loose.isError, loose.text]).toEqual([true, 'POLICY_LOOSENED: maxNotionalQuote']);
    const own = await call('preflight_assess', { action: action(), rpcUrl: 'http://evil.invalid' }, {});
    expect(own.text).toBe('RHC_RPC_URL is not set on the server');
  });

  it('reports unknown methods and tools the standard way', async () => {
    expect((await handleMessage({ jsonrpc: '2.0', id: 1, method: 'nope' }, {}) as any).error.code).toBe(-32601);
    expect((await call('meter_snapshot', {})).error.code).toBe(-32602);
  });
});
