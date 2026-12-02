// The launch-odds model: a separate, explicit logistic regression for
// P(a protocol records a token), fitted on all 758 protocols — the ones
// that already record one against the ones that do not. It is a
// propensity fitted on the peers' own record, not a forecast of whether
// or when any token is issued: the entry never predicts that.
//
// Features, all from the snapshot: log10(TVL), age in years since
// listing (median age when unlisted), log10(chain count), the clipped
// 7-day change, and the protocol's category token rate — the shrunk
// share of protocols in its category that record a token (shrunk toward
// the global rate with weight k = 8). The category rate is what makes
// the walk-forward test work: without it the walk-forward AUC is 0.52,
// with it 0.63, and the leave-one-out AUC rises from 0.69 to 0.70.
//
// The odds model is where age lives in v5. The value model (valuefit.ts)
// does not use age — on held-out peers it only adds error there — but
// older protocols resemble tokened ones, so age belongs in the odds.
//
// Validation, computed in-program: leave-one-out over all 758 (AUC and
// Brier) and walk-forward 70/30 by listing date. Calibration is checked
// by decile: the mean predicted odds in each decile against the actual
// share that record a token.
//
// Set-aside protocols (products of a token that already trades) get a
// structural discount on their odds: they are priced, but at 5% of the
// fitted odds. That factor is a stated judgement, not a fitted number —
// the snapshot cannot show how often such a product launches its own
// token — and it is reported as one wherever the odds appear.

import { logisticIrls, sigmoid, dot, auc, brier, median } from './linalg.ts';
import { ageYears, growthClipped, medianAge, recordsToken, type Protocol } from './snapshot.ts';

/** The structural discount on a set-aside protocol's launch odds. See the header. */
export const SET_ASIDE_ODDS_FACTOR = 0.05;
const CATEGORY_RATE_SHRINK_K = 8;

export interface OddsFit {
  beta: number[];
  medianAge: number;
  asOfMs: number;
  categoryRate: Map<string, number>;
  globalRate: number;
  validation: {
    looAuc: number;
    looBrier: number;
    walkForwardAuc: number;
    walkForwardBrier: number;
    walkForwardN: number;
    calibration: { decile: number; n: number; predicted: number; actual: number }[];
  };
}

function categoryRates(train: Protocol[]): { global: number; byCat: Map<string, number> } {
  const global = train.reduce((s, p) => s + (recordsToken(p) ? 1 : 0), 0) / train.length;
  const counts = new Map<string, { yes: number; n: number }>();
  for (const p of train) {
    const c = p.category ?? 'Uncategorised';
    const e = counts.get(c) ?? { yes: 0, n: 0 };
    e.yes += recordsToken(p) ? 1 : 0;
    e.n += 1;
    counts.set(c, e);
  }
  const byCat = new Map<string, number>();
  for (const [c, e] of counts) byCat.set(c, (e.yes + CATEGORY_RATE_SHRINK_K * global) / (e.n + CATEGORY_RATE_SHRINK_K));
  return { global, byCat };
}

function featuresAt(p: Protocol, medAge: number, rates: { global: number; byCat: Map<string, number> }, asOf: number): number[] {
  const catRate = rates.byCat.get(p.category ?? 'Uncategorised') ?? rates.global;
  return [
    1,
    Math.log10(p.tvl_usd) - 8,
    ageYears(p, asOf) ?? medAge,
    Math.log10(p.chains.length),
    growthClipped(p),
    catRate - 0.5,
  ];
}

export function fitOddsModel(protocols: Protocol[], asOf: number): OddsFit {
  const medAge = medianAge(protocols, asOf);
  const rates = categoryRates(protocols);
  const y = protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const beta = logisticIrls(protocols.map((p) => featuresAt(p, medAge, rates, asOf)), y);

  // Leave-one-out: refit without the held-out protocol each time, so its
  // own category rate never leaks into its odds.
  const looScores: number[] = [];
  for (let i = 0; i < protocols.length; i++) {
    const train = protocols.filter((_, j) => j !== i);
    const r = categoryRates(train);
    const b = logisticIrls(train.map((p) => featuresAt(p, medAge, r, asOf)), train.map((p) => (recordsToken(p) ? 1 : 0)));
    looScores.push(sigmoid(dot(b, featuresAt(protocols[i]!, medAge, r, asOf))));
  }

  // Walk-forward 70/30 by listing date.
  const dated = protocols.filter((p) => p.listed_at).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cutAt = Math.floor(dated.length * 0.7);
  const wfTrain = dated.slice(0, cutAt);
  const wfTest = dated.slice(cutAt);
  const wfRates = categoryRates(wfTrain);
  const wfBeta = logisticIrls(wfTrain.map((p) => featuresAt(p, medAge, wfRates, asOf)), wfTrain.map((p) => (recordsToken(p) ? 1 : 0)));
  const wfScores = wfTest.map((p) => sigmoid(dot(wfBeta, featuresAt(p, medAge, wfRates, asOf))));
  const wfY = wfTest.map((p) => (recordsToken(p) ? 1 : 0));

  // Calibration deciles on the full fit.
  const fullScores = protocols.map((p) => sigmoid(dot(beta, featuresAt(p, medAge, rates, asOf))));
  const calibration = Array.from({ length: 10 }, (_, d) => {
    const rows = protocols.map((p, i) => ({ s: fullScores[i]!, y: y[i]! })).filter((r) => r.s >= d / 10 && r.s < (d + 1) / 10);
    return {
      decile: d,
      n: rows.length,
      predicted: rows.length ? rows.reduce((s, r) => s + r.s, 0) / rows.length : 0,
      actual: rows.length ? rows.reduce((s, r) => s + r.y, 0) / rows.length : 0,
    };
  }).filter((c) => c.n > 0);

  return {
    beta,
    medianAge: medAge,
    asOfMs: asOf,
    categoryRate: rates.byCat,
    globalRate: rates.global,
    validation: {
      looAuc: auc(looScores, y),
      looBrier: brier(looScores, y),
      walkForwardAuc: auc(wfScores, wfY),
      walkForwardBrier: brier(wfScores, wfY),
      walkForwardN: wfTest.length,
      calibration,
    },
  };
}

/** A protocol's fitted launch odds (before any set-aside discount). */
export function launchOdds(fit: OddsFit, p: Protocol): number {
  const rates = { global: fit.globalRate, byCat: fit.categoryRate };
  return sigmoid(dot(fit.beta, featuresAt(p, fit.medianAge, rates, fit.asOfMs)));
}

/** Median fitted odds across a set of protocols (for reporting). */
export function medianOdds(fit: OddsFit, ps: Protocol[]): number {
  return median(ps.map((p) => launchOdds(fit, p)));
}
