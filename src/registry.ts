import registry from '../registry/stock-tokens.json';

export interface RegistryEntry {
  symbol: string;
  name: string;
  kind: 'stock' | 'quote';
  address: string;
  decimals: number | null;
  feed: { name: string; proxyAddress: string; heartbeat: number; decimals: number } | null;
}

const ALL = [registry.quote, ...registry.entries] as RegistryEntry[];

export function findAsset(addressOrSymbol: string): RegistryEntry | undefined {
  const q = addressOrSymbol.toLowerCase();
  return ALL.find((e) => e.address.toLowerCase() === q || e.symbol.toLowerCase() === q);
}
