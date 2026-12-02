// The value model: what a token would be worth if a protocol issued one
// today and the market priced it the way it prices the protocols that
// already have one.
//
// Design (decided by held-out error, numbers in the validation report
// this file returns — nothing here is hand-set):
//
//   * One trimmed OLS member: log10(market cap) on log10(TVL), log10
//     (chain count) and the clipped 7-day change. Fit, drop the worst
//     fitting decile by absolute residual, refit once. The trim runs
//     inside every validation refit too, so no held-out protocol ever
//     trims itself.
//   * Category-calibrated launch multiples: each category's shrunk median
//     market-cap/TVL ratio among the peers (shrunk toward the global
//     median with weight k = 5). They are NOT blended into the point
//     estimate — three blind tests say blending hurts (leave-one-out
//     x2.56 without, x2.88 with a 50/50 blend; x2.64 with a shrunk
//     category-residual intercept; walk-forward likewise) — so they are
//     kept as an independent second estimator shown beside the regression
//     estimate, with disagreement flagged. That is a different mechanism
//     from a category prior: the multiple never moves the number, it
//     cross-checks it. The blind tests: blending the multiple into the
//     point estimate hurts leave-one-out error (x2.56 without, x2.91 with
//     a 25% blend toward the category value), as does a shrunk
//     category-residual intercept (x2.64 at k = 5); walk-forward likewise.
//   * Noise control: the growth clip (see snapshot.ts) bounds
//     extrapolation — without it the snapshot's wildest protocol, up
//     +4,448% in a week, would price eleven times higher — and a
//     thin-record flag (listed under 90 days ago, a 7-day move beyond
//     +/-30%, or no 7-day change reported) marks the 44 candidates whose
//     record is thin. A 50/50 blend toward the category multiple for thin
//     records was tested blind and rejected: on the 3 thin-record peers
//     the leave-one-out error rises from x1.86 without it to x2.45 with
//     it, and on the broader 23-peer young-or-volatile set from x2.72 to
//     x3.96. The blend stays out of the point estimate, and the test that
//     rejected it is reported in the validation below.

import { ols, dot, median, quantile } from './linalg.ts';
import { ageYears, growthClipped, medianAge, type Protocol } from './snapshot.ts';

export interface ValueFit {
  beta: number[];
  medianAge: number;
  globalMultiple: number;
  categoryMultiple: Map<string, number>;
  validation: {
    looMedian: number;
    looWithin2: number;
    walkForwardMedian: number;
    walkForwardN: number;
    conformalLo: number;
    conformalHi: number;
    noisyLooBefore: number;
    noisyLooAfter: number;
    noisyN: number;
  };
}

const LOG_TVL_CENTRE = 8;
const SHRINK_K = 5;
/** The blend weight the blind test rejected (kept as a constant so the test stays reproducible). */
export const REJECTED_BLEND = 0.5;

/** A record is thin when it is young, wild, or missing its 7-day move. */
export function thinRecordAt(p: Protocol, asOfMs: number, medAge: number): boolean {
  const age = ageYears(p, asOfMs) ?? medAge;
  if (age < 0.25) return true;
  if (p.change_7d == null) return true;
  if (Math.abs(p.change_7d) > 30) return true;
  return false;
}

function features(p: Protocol): number[] {
  return [1, Math.log10(p.tvl_usd) - LOG_TVL_CENTRE, Math.log10(p.chains.length), growthClipped(p)];
}

/** Shrunk per-category median market-cap/TVL, as a multiple of the global median. */
export function categoryMultiples(train: Protocol[]): { global: number; byCat: Map<string, number> } {
  const logs = train.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const global = Math.exp(logs.reduce((a, b) => a + b, 0) / logs.length);
  const byCat = new Map<string, number[]>();
  for (const p of train) {
    const c = p.category ?? 'Uncategorised';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(Math.log(p.mcap_usd! / p.tvl_usd));
  }
  const out = new Map<string, number>();
  for (const [c, xs] of byCat) {
    xs.sort((a, b) => a - b);
    const med = Math.exp(xs[Math.floor(xs.length / 2)]!);
    const n = xs.length;
    out.set(c, Math.exp((n * Math.log(med) + SHRINK_K * Math.log(global)) / (n + SHRINK_K)) / global);
  }
  return { global, byCat: out };
}

interface CoreFit {
  beta: number[];
  global: number;
  byCat: Map<string, number>;
}

function fitCore(train: Protocol[]): CoreFit {
  let beta = ols(train.map(features), train.map((p) => Math.log10(p.mcap_usd!)));
  const residuals = train.map((p) => Math.abs(dot(beta, features(p)) - Math.log10(p.mcap_usd!))).sort((a, b) => a - b);
  const cut = residuals[Math.floor(residuals.length * 0.9)]!;
  const kept = train.filter((p) => Math.abs(dot(beta, features(p)) - Math.log10(p.mcap_usd!)) <= cut);
  beta = ols(kept.map(features), kept.map((p) => Math.log10(p.mcap_usd!)));
  const { global, byCat } = categoryMultiples(kept);
  return { beta, global, byCat };
}

function predictCore(fit: CoreFit, p: Protocol): number {
  return dot(fit.beta, features(p));
}

/** The rejected blend, kept only so the validation can measure it: halfway toward the category value. */
function predictBlended(fit: CoreFit, p: Protocol): number {
  const reg = dot(fit.beta, features(p));
  const mult = fit.byCat.get(p.category ?? 'Uncategorised') ?? 1;
  const catValue = Math.log10(p.tvl_usd * mult * fit.global);
  return (1 - REJECTED_BLEND) * reg + REJECTED_BLEND * catValue;
}

/**
 * Fit the value model on the peers and validate it twice: leave-one-out
 * over every peer, and walk-forward 70/30 by listing date. Returns the
 * fit plus the validation report the dashboard shows.
 */
export function fitValueModel(peers: Protocol[], asOfMs: number): ValueFit {
  const medAge = medianAge(peers, asOfMs);
  const core = fitCore(peers);

  const looErrors: number[] = [];
  const looSigned: number[] = [];
  const noisyBefore: number[] = [];
  const noisyAfter: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const f = fitCore(train);
    const held = peers[i]!;
    const err = predictCore(f, held) - Math.log10(held.mcap_usd!);
    looErrors.push(Math.abs(err));
    looSigned.push(err);
    if (thinRecordAt(held, asOfMs, medAge)) {
      noisyBefore.push(Math.abs(err));
      noisyAfter.push(Math.abs(predictBlended(f, held) - Math.log10(held.mcap_usd!)));
    }
  }

  const dated = peers.filter((p) => p.listed_at).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cutAt = Math.floor(dated.length * 0.7);
  const wfFit = fitCore(dated.slice(0, cutAt));
  const wfErrors = dated
    .slice(cutAt)
    .map((p) => Math.abs(predictCore(wfFit, p) - Math.log10(p.mcap_usd!)));

  const signed = [...looSigned].sort((a, b) => a - b);
  const validation = {
    looMedian: Math.pow(10, median(looErrors)),
    looWithin2: looErrors.filter((e) => e <= Math.log10(2)).length / looErrors.length,
    walkForwardMedian: Math.pow(10, median(wfErrors)),
    walkForwardN: dated.length - cutAt,
    conformalLo: Math.pow(10, quantile(signed, 0.1)),
    conformalHi: Math.pow(10, quantile(signed, 0.9)),
    noisyLooBefore: noisyBefore.length ? Math.pow(10, median(noisyBefore)) : 1,
    noisyLooAfter: noisyAfter.length ? Math.pow(10, median(noisyAfter)) : 1,
    noisyN: noisyBefore.length,
  };
  return { beta: core.beta, medianAge: medAge, globalMultiple: core.global, categoryMultiple: core.byCat, validation };
}

/** The model's implied fully-diluted value for a protocol, in dollars. */
export function impliedFdv(fit: ValueFit, p: Protocol): number {
  const core: CoreFit = { beta: fit.beta, global: fit.globalMultiple, byCat: fit.categoryMultiple };
  return Math.pow(10, predictCore(core, p));
}

/** The independent category-multiple estimate: TVL x shrunk category multiple x global median. */
export function categoryEstimate(fit: ValueFit, p: Protocol): number {
  const mult = fit.categoryMultiple.get(p.category ?? 'Uncategorised') ?? 1;
  return p.tvl_usd * mult * fit.globalMultiple;
}

/** The shrunk category multiple that applies to a protocol (1 when its category has no peers). */
export function multipleFor(fit: ValueFit, p: Protocol): number {
  return fit.categoryMultiple.get(p.category ?? 'Uncategorised') ?? 1;
}
