// The sealed snapshot, as the kit describes it: 758 protocols, each with
// exactly ten fields, plus the house watchlist of 40. Nothing here invents
// data; every number below comes from the snapshot file the program reads.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Whole days between the snapshot date and a protocol's listing day. */
export function ageYears(p: Protocol, asOfMs: number): number | null {
  if (!p.listed_at) return null;
  const listed = Date.parse(p.listed_at + 'T00:00:00Z');
  if (!Number.isFinite(listed)) return null;
  return (asOfMs - listed) / 86400000 / 365.25;
}

/**
 * Seven-day TVL change as a fraction, clipped to [-60%, +50%]. The clip
 * bounds extrapolation: the snapshot holds a protocol that jumped
 * +4,448% in a week, and an unclipped slope would let one week multiply
 * its value eleven-fold. Null (unreported) becomes 0 downstream.
 */
export function growthClipped(p: Protocol): number {
  if (p.change_7d == null) return 0;
  return clamp(p.change_7d / 100, -0.6, 0.5);
}

/** True when the snapshot records a token for the protocol. */
export const recordsToken = (p: Protocol): boolean => p.gecko_id != null;

/**
 * The house's own set-aside rule, as RULES.txt states it: a protocol the
 * watchlist leaves out because it is a wrapped, staked or bridged product
 * of a token that already trades, or a versioned or exchange-named one.
 * v5 prices these protocols instead of parking them at $1: their launch
 * odds carry a structural discount (see oddsfit.ts), and their farm plan
 * says what to do instead of farming an own-token launch.
 */
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const VERSION_SUFFIX = / (V\d+|v\d+|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function setAsideReason(p: Protocol): string | null {
  if (SET_ASIDE_CATEGORIES.has(p.category ?? '')) return `category ${p.category} — a product of a token that already trades`;
  if (p.slug === 'usdt0') return 'USDT0 — a wrapped product of a token that already trades';
  if (VERSION_SUFFIX.test(p.name)) return 'versioned name — a later version of a protocol whose token already trades';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product — its token already trades under another name';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-named product — its token already trades';
  return null;
}

export const isSetAside = (p: Protocol): boolean => setAsideReason(p) !== null;

/** Protocols that record no token at all: the board's whole subject. */
export const noToken = (p: Protocol): boolean => p.gecko_id == null && p.symbol == null;

/**
 * The value model's peer set: protocols that record a token with a
 * market cap above $1M, excluding the CEX and Chain categories (exchange
 * and chain tokens are priced on revenue and issuance, not on the TVL the
 * snapshot records) and dust listings below $1M. 101 peers on this
 * snapshot. Chosen by held-out error in valuefit.ts, not by taste.
 */
export function valuePeers(protocols: Protocol[]): Protocol[] {
  return protocols.filter(
    (p) => p.gecko_id != null && p.mcap_usd != null && p.mcap_usd >= 1_000_000 && p.tvl_usd > 0 && p.category !== 'CEX' && p.category !== 'Chain',
  );
}

/** Median age in years across protocols that report a listing date. */
export function medianAge(protocols: Protocol[], asOfMs: number): number {
  const ages = protocols.map((p) => ageYears(p, asOfMs)).filter((a): a is number => a != null).sort((a, b) => a - b);
  return ages.length === 0 ? 2.5 : ages[Math.floor(ages.length / 2)]!;
}
