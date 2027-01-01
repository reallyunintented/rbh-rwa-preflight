// Regenerates registry/stock-tokens.json from named sources. Never edit that file by hand.
//   RHC_RPC_URL=... pnpm build:registry
import { writeFileSync } from 'node:fs';
import { encodeFunctionData, parseAbi } from 'viem';
import { LiveSource } from '../src/evidence';
import { readMany, toWords } from '../src/multicall';

const ASSETS = 'https://api.robinhood.com/rhj/assets';
const FEEDS = 'https://reference-data-directory.vercel.app/feeds-robinhood-mainnet.json';
// USDG on Robinhood Chain, listed on both pages below (checked 2027-01-01).
const USDG = {
  address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  source: 'https://docs.robinhood.com/chain/contracts/ + https://docs.paxos.com/stablecoin/usdg/mainnet',
};
const abi = parseAbi(['function decimals() view returns (uint8)', 'function uiMultiplier() view returns (uint256)']);
const DECIMALS = encodeFunctionData({ abi, functionName: 'decimals' });
const MULTIPLIER = encodeFunctionData({ abi, functionName: 'uiMultiplier' });

const feedOf = (f: any) => (f ? { name: f.name, proxyAddress: f.proxyAddress, heartbeat: f.heartbeat, decimals: f.decimals } : null);

async function main() {
  if (!process.env.RHC_RPC_URL) throw new Error('RHC_RPC_URL missing');
  const json = async (url: string) => (await fetch(url, { signal: AbortSignal.timeout(20_000) })).json() as Promise<any>;
  const [{ assets }, feeds] = await Promise.all([json(ASSETS), json(FEEDS)]);
  const source = new LiveSource(process.env.RHC_RPC_URL);
  const block = (await source.rpc('eth_blockNumber', [])).response as string;

  const listed = assets
    .map((a: any) => ({ a, address: a.deployments?.find((d: any) => d.chainId === 4663)?.contractAddress }))
    .filter((x: any) => x.address);
  const calls = [
    { to: USDG.address, data: DECIMALS },
    ...listed.flatMap((x: any) => [{ to: x.address, data: DECIMALS }, { to: x.address, data: MULTIPLIER }]),
  ];
  const answers: (bigint | undefined)[] = [];
  for (let i = 0; i < calls.length; i += 100) {
    const part = await readMany(source, calls.slice(i, i + 100), block);
    if (!part) throw new Error(`on-chain probe failed: ${JSON.stringify(source.items().find((x) => x.error)?.error)}`);
    answers.push(...part.map((d) => toWords(d)?.[0]));
  }
  const [usdgDecimals, ...rest] = answers;

  const entries = listed.map(({ a, address }: any, i: number) => {
    // Only Chainlink's tokenized-stock prices in USD. Matching by name alone once paired GLD with a crypto feed.
    const feed = feeds.find((f: any) => f.docs?.productTypeCode === 'primaryTokenizedPrice' && f.docs?.quoteAsset === 'USD'
      && f.docs?.marketHours === 'us_equities_24/5' && [`Robinhood ${a.tokenSymbol} / USD`, `Robinhood ${a.tokenSymbol}-USD`].includes(f.name));
    return {
      symbol: a.tokenSymbol, name: a.tokenName, kind: 'stock', address,
      decimals: rest[2 * i] === undefined ? null : Number(rest[2 * i]),
      // Null when the token does not answer like a Stock Token.
      uiMultiplierAtBuild: rest[2 * i + 1]?.toString() ?? null,
      feed: feedOf(feed),
    };
  }).sort((x: any, y: any) => String(x.symbol).localeCompare(String(y.symbol)));

  const registry = {
    schema: 'rwa-preflight/registry/v0.2', chainId: 4663, verifiedAtBlock: BigInt(block).toString(), generatedAt: new Date().toISOString(),
    sources: [ASSETS, FEEDS, USDG.source, 'on-chain probe'],
    quote: {
      symbol: 'USDG', name: 'Global Dollar', kind: 'quote', address: USDG.address, decimals: Number(usdgDecimals),
      feed: feedOf(feeds.find((f: any) => f.name === 'USDG / USD')),
    },
    entries,
  };
  writeFileSync('registry/stock-tokens.json', JSON.stringify(registry, null, 2) + '\n');
  console.log('entries', entries.length, 'with feed', entries.filter((e: any) => e.feed).length, 'no answer', entries.filter((e: any) => e.decimals === null).length, 'block', block);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
