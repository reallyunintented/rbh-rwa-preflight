import { hashValue } from './hash.js';
import { redactText } from './redact.js';

export type EvidenceClass = 'onchain-reverifiable' | 'offchain-captured';
export type EvidenceSourceKind = 'rpc' | 'http';

export interface EvidenceItem {
  id: string;
  source: EvidenceSourceKind;
  class: EvidenceClass;
  atBlock?: string;
  request: unknown;
  response?: unknown;
  error?: { code?: number; message: string };
  capture?: { fetchedAtUnix: number; headers?: Record<string, string> };
}

export interface EvidenceSource {
  /** Pass 'offchain-captured' for answers that change over time, such as "what is the latest block". */
  rpc(method: string, params: unknown[], cls?: EvidenceClass): Promise<EvidenceItem>;
  /** `reduce` keeps only the relevant part of a large answer. */
  http(url: string, reduce?: (json: any) => unknown): Promise<EvidenceItem>;
  items(): EvidenceItem[];
}

const TIMEOUT_MS = 15_000;

/** One JSON-RPC call. Waits and retries when the node says it is being asked too fast. */
export async function rpcFetch(url: string, method: string, params: unknown[]): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json: any = await res.json();
    if (json.error?.code !== 429 || attempt === 4) return json;
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
}

export class LiveSource implements EvidenceSource {
  private collected: EvidenceItem[] = [];
  private rpcUrl: string;
  constructor(rpcUrl: string) { this.rpcUrl = rpcUrl; }
  async rpc(method: string, params: unknown[], cls: EvidenceClass = 'onchain-reverifiable'): Promise<EvidenceItem> {
    const item: EvidenceItem = { id: hashValue({ source: 'rpc', method, params }), source: 'rpc', class: cls, request: { method, params } };
    try {
      const json = await rpcFetch(this.rpcUrl, method, params);
      item.response = json.result ?? null;
      if (json.error) item.error = { code: json.error.code, message: redactText(String(json.error.message ?? '')) };
    } catch (e: any) {
      item.error = { message: redactText(String(e?.message ?? e)) };
    }
    this.collected.push(item);
    return item;
  }
  async http(url: string, reduce: (json: any) => unknown = (j) => j): Promise<EvidenceItem> {
    const { host, pathname } = new URL(url);
    const item: EvidenceItem = { id: hashValue({ source: 'http', url }), source: 'http', class: 'offchain-captured', request: { host, path: pathname } };
    item.capture = { fetchedAtUnix: Math.floor(Date.now() / 1000) };
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      item.response = reduce(await res.json()) ?? null;
      item.capture.headers = Object.fromEntries(['cache-control', 'age', 'date'].map((h) => [h, res.headers.get(h) ?? '']));
    } catch (e: any) {
      item.error = { message: redactText(String(e?.message ?? e)) };
    }
    this.collected.push(item);
    return item;
  }
  items(): EvidenceItem[] {
    return [...this.collected].sort((a, b) => a.id.localeCompare(b.id));
  }
}

export class ReplaySource implements EvidenceSource {
  private map: Map<string, EvidenceItem>;
  constructor(items: EvidenceItem[]) {
    this.map = new Map(items.map((i) => [i.id, i]));
  }
  async rpc(method: string, params: unknown[]): Promise<EvidenceItem> {
    const id = hashValue({ source: 'rpc', method, params });
    const item = this.map.get(id);
    if (!item) throw new Error('EVIDENCE_INCOMPLETE');
    return item;
  }
  async http(url: string): Promise<EvidenceItem> {
    const item = this.map.get(hashValue({ source: 'http', url }));
    if (!item) throw new Error('EVIDENCE_INCOMPLETE');
    return item;
  }
  items(): EvidenceItem[] { return [...this.map.values()].sort((a, b) => a.id.localeCompare(b.id)); }
}
