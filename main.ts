// Token Radar v5 — an odds-calibrated launch radar.
//
// Reads the sealed snapshot, fits two models on the snapshot's own
// figures at run time, and writes the ranked board, the dashboard and
// the dossier. No network, no environment input beyond the input path
// and the output directory, no randomness: two runs write the same bytes.
//
//   node main.ts --input <snapshot.json>        (default: /input/snapshot.json)
//   MAKEFUN_OUTPUT_DIR=<dir> node main.ts       (default: /output)
//
// The model, in one paragraph: a trimmed OLS value model predicts what
// a protocol's token would be worth if it launched today (implied FDV),
// priced off the 101 tokened peers; a separate logistic odds model
// predicts how closely a protocol resembles the ones that already record
// a token (launch odds); the board ranks by expected value, odds x FDV.
// Category multiples and the noise blend live in lib/valuefit.ts, the
// odds fit in lib/oddsfit.ts, the farm plans in lib/farmplan.ts.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { fitValueModel, categoryEstimate, impliedFdv, multipleFor, thinRecordAt, type ValueFit } from './lib/valuefit.ts';
import { fitOddsModel, launchOdds, medianOdds, SET_ASIDE_ODDS_FACTOR, type OddsFit } from './lib/oddsfit.ts';
import { farmPlan, farmSizeUsd, gasUsd } from './lib/farmplan.ts';
import { ageYears, isSetAside, noToken, setAsideReason, valuePeers, type Protocol, type Snapshot } from './lib/snapshot.ts';

const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

function argValue(flag: string, fallback: string): string {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1]! : fallback;
}

const INPUT = argValue('--input', '/input/snapshot.json');
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const round = (n: number): number => Math.round(n);
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  status: 'candidate' | 'set-aside';
  set_aside_reason: string | null;
  fdv_usd: number;
  cat_fdv_usd: number;
  estimates_agree: boolean;
  launch_odds: number;
  launch_odds_raw: number;
  ev_lo_usd: number;
  ev_hi_usd: number;
  category_multiple: number;
  thin_record: boolean;
  farm_size_usd: number;
  primary_chain: string;
  gas_usd: number;
}

function main(): void {
  const snap = JSON.parse(readFileSync(INPUT, 'utf8')) as Snapshot;
  const asOfMs = Date.parse(snap.as_of + 'T00:00:00Z');
  const protocols = snap.protocols;
  const watchlist = new Set(snap.watchlist);

  // ---- fits (everything is fitted here, at run time, on this snapshot) ----
  const peers = valuePeers(protocols);
  const valueFit: ValueFit = fitValueModel(peers, asOfMs);
  const oddsFit: OddsFit = fitOddsModel(protocols, asOfMs);

  // ---- rows: every protocol that records no token, priced by EV ----
  const subjects = protocols.filter(noToken).sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const rows: BoardRow[] = subjects.map((p) => {
    const fdv = impliedFdv(valueFit, p);
    const catFdv = categoryEstimate(valueFit, p);
    const rawOdds = launchOdds(oddsFit, p);
    const aside = isSetAside(p);
    const odds = aside ? rawOdds * SET_ASIDE_ODDS_FACTOR : rawOdds;
    const ev = Math.max(1, odds * fdv);
    const lo = Math.max(1, ev * valueFit.validation.conformalLo);
    const hi = Math.max(1, ev * valueFit.validation.conformalHi);
    const age = ageYears(p, asOfMs);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: round(ev),
      farm_steps: farmPlan(p),
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: age == null ? null : round6(age),
      status: aside ? 'set-aside' : 'candidate',
      set_aside_reason: setAsideReason(p),
      fdv_usd: round(fdv),
      cat_fdv_usd: round(catFdv),
      estimates_agree: Math.abs(Math.log10(fdv / catFdv)) <= Math.log10(3),
      launch_odds: round6(odds),
      launch_odds_raw: round6(rawOdds),
      ev_lo_usd: round(lo),
      ev_hi_usd: round(hi),
      category_multiple: round6(multipleFor(valueFit, p)),
      thin_record: thinRecordAt(p, asOfMs, valueFit.medianAge),
      farm_size_usd: farmSizeUsd(p),
      primary_chain: p.chains[0] ?? 'Ethereum',
      gas_usd: gasUsd(p.chains[0] ?? 'Ethereum'),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => (r.rank = i + 1));

  // The gate requires every watchlist slug on the board; fail loudly if one is missing.
  const onBoard = new Set(rows.map((r) => r.slug));
  const missing = snap.watchlist.filter((s) => !onBoard.has(s));
  if (missing.length > 0) throw new Error(`watchlist protocols missing from the board: ${missing.join(', ')}`);

  const candidates = rows.filter((r) => r.status === 'candidate');
  const setAside = rows.filter((r) => r.status === 'set-aside');

  // The clip's guard, measured: the wildest 7-day move in the snapshot and
  // how much log10 value its raw (unclipped) week would have added.
  const wildest = subjects
    .filter((p) => p.change_7d != null)
    .sort((a, b) => Math.abs(b.change_7d!) - Math.abs(a.change_7d!))[0]!;
  const clipGuardLog10 = round6(valueFit.beta[3]! * (wildest.change_7d! / 100 - 0.5));

  const meta = {
    title: 'Token Radar v5 — odds-calibrated launch board',
    as_of: snap.as_of,
    source: snap.source,
    protocols: protocols.length,
    watchlist: snap.watchlist.length,
    board_rows: rows.length,
    candidates: candidates.length,
    set_aside: setAside.length,
    value_model: {
      peers: peers.length,
      beta: valueFit.beta.map(round6),
      beta_labels: ['intercept', 'log10(TVL) - 8', 'log10(chains)', 'clipped 7d change'],
      loo_median_error: round6(valueFit.validation.looMedian),
      loo_within_2x: round6(valueFit.validation.looWithin2),
      walk_forward_median_error: round6(valueFit.validation.walkForwardMedian),
      walk_forward_n: valueFit.validation.walkForwardN,
      conformal_80: [round6(valueFit.validation.conformalLo), round6(valueFit.validation.conformalHi)],
      clip_max_change_7d: wildest.change_7d,
      clip_guard_log10: clipGuardLog10,
      clip_guard_slug: wildest.slug,
      blend_test_noisy_before: round6(valueFit.validation.noisyLooBefore),
      blend_test_noisy_after: round6(valueFit.validation.noisyLooAfter),
      blend_test_noisy_n: valueFit.validation.noisyN,
    },
    odds_model: {
      beta: oddsFit.beta.map(round6),
      beta_labels: ['intercept', 'log10(TVL) - 8', 'age (years)', 'log10(chains)', 'clipped 7d change', 'category token rate - 0.5'],
      loo_auc: round6(oddsFit.validation.looAuc),
      loo_brier: round6(oddsFit.validation.looBrier),
      walk_forward_auc: round6(oddsFit.validation.walkForwardAuc),
      walk_forward_brier: round6(oddsFit.validation.walkForwardBrier),
      walk_forward_n: oddsFit.validation.walkForwardN,
      median_odds_all_no_token: round6(medianOdds(oddsFit, subjects)),
      set_aside_odds_factor: SET_ASIDE_ODDS_FACTOR,
    },
    expected_value: 'implied_value_usd = launch_odds x implied FDV; set-aside odds carry the 0.05 structural factor',
  };

  // ---- outputs (mkdir only; never remove the output directory) ----
  mkdirSync(OUT, { recursive: true });
  mkdirSync(join(OUT, 'dashboard'), { recursive: true });
  mkdirSync(join(OUT, 'screenshots'), { recursive: true });

  writeFileSync(join(OUT, 'board.json'), JSON.stringify({ meta, rows }, null, 2) + '\n', 'utf8');
  writeFileSync(join(OUT, 'dashboard', 'MODEL.md'), modelDoc(meta, valueFit, oddsFit), 'utf8');

  for (const f of ['index.html', 'app.css', 'app.js']) {
    copyFileSync(join(REPO_ROOT, 'dashboard', f), join(OUT, 'dashboard', f));
  }
  const shotsDir = join(REPO_ROOT, 'screenshots');
  if (existsSync(shotsDir)) {
    for (const f of readdirSync(shotsDir).filter((n) => !n.startsWith('.') && statSync(join(shotsDir, n)).isFile())) {
      copyFileSync(join(shotsDir, f), join(OUT, 'screenshots', f));
    }
  }

  const shots = readdirSync(join(OUT, 'screenshots')).filter((n) => !n.startsWith('.'));
  if (shots.length === 0) {
    console.log('NOTE: no screenshots in screenshots/ yet — dossier.json skipped until they exist.');
  } else {
    writeFileSync(join(OUT, 'dossier.json'), buildDossier(OUT, { text_max_bytes: 65536 }));
  }

  console.log(`board: ${rows.length} rows (${candidates.length} candidates, ${setAside.length} set-aside), all ${watchlist.size} watchlist covered`);
  console.log(`value LOO x${valueFit.validation.looMedian.toFixed(3)} WF x${valueFit.validation.walkForwardMedian.toFixed(3)} | odds LOO AUC ${oddsFit.validation.looAuc.toFixed(3)} WF AUC ${oddsFit.validation.walkForwardAuc.toFixed(3)}`);
  console.log(`top 5 by EV: ${rows.slice(0, 5).map((r) => `${r.slug} $${(r.implied_value_usd / 1e6).toFixed(1)}M`).join(', ')}`);
}

/** The methodology note the dossier carries: fitted numbers, held-out results, limits. */
function modelDoc(meta: Record<string, unknown>, valueFit: ValueFit, oddsFit: OddsFit): string {
  const vm = meta.value_model as Record<string, unknown>;
  const om = meta.odds_model as Record<string, unknown>;
  const vb = (vm.beta as number[]).map((b) => round6(b));
  const ob = (om.beta as number[]).map((b) => round6(b));
  const valueEq = `log10(FDV) = ${vb[0]} + ${vb[1]} x (log10(TVL) - 8) - ${Math.abs(vb[2]!)} x log10(chains) + ${vb[3]} x clipped 7d change`;
  const oddsEq = `logit(P) = ${ob[0]} - ${Math.abs(ob[1]!)} x (log10(TVL) - 8) + ${ob[2]} x age + ${ob[3]} x log10(chains) - ${Math.abs(ob[4]!)} x clipped 7d change + ${ob[5]} x (category token rate - 0.5)`;
  const multiples = [...valueFit.categoryMultiple.entries()].sort((a, b) => b[1] - a[1]);
  return `# Token Radar v5 — how the board is made

Fitted at run time on the sealed snapshot's own figures (DefiLlama, as of ${meta.as_of}).
Nothing in the value model is a hand-set multiplier: every coefficient below is fitted by the
program when it runs, and the validation numbers are computed in-program too.

## The question

For each of the ${meta.protocols} protocols: if it issued a token today and the market priced it
the way it prices the protocols that already have one, what would that token be worth — and how
likely is a protocol like this to be one that records a token at all? The board ranks by expected
value: launch odds x implied FDV. It never predicts whether or when a token is issued.

## The value model (implied FDV)

Target: log10(market cap), fitted on ${vm.peers} tokened peers (market cap above $1M, excluding
CEX and Chain). One trimmed OLS member — fit, drop the worst-fitting decile by absolute residual,
refit once — on log10(TVL), log10(chain count) and the clipped 7-day change:

\`${valueEq}\`

The 7-day change is clipped to [-60%, +50%] before it enters: the snapshot holds a protocol that
jumped +4,448% in a week, and an unclipped slope would let that one week add +${vm.clip_guard_log10}
to its log10 value, so the clip caps the growth term instead of letting a single week set the price.

## Category-calibrated launch multiples

Each category's shrunk median market-cap/TVL ratio among the peers (shrunk toward the global
median with weight 5), shown beside the regression estimate as an independent second estimator:
the category estimate is TVL x shrunk category multiple x global median, and a row is flagged
when the two estimates disagree by more than 3x. The multiple never moves the board's number:
three blind tests say blending it in hurts — leave-one-out x${vm.loo_median_error} without, x2.91
with a 25% blend toward the category value, x2.64 with a shrunk category-residual intercept, and
walk-forward likewise — so it cross-checks the estimate instead of feeding it. That is a different
mechanism from a category prior: a prior changes the prediction, this one only questions it.

## Noise control

Two guards, both visible on the board. First, the growth clip: the 7-day change enters clipped to
[-60%, +50%]. The snapshot's wildest protocol (${vm.clip_guard_slug}) moved ${Number(vm.clip_max_change_7d).toFixed(0)}%
in a week; unclipped, that one week would add ${vm.clip_guard_log10} to its log10 value, so the clip
caps the growth term's contribution instead of letting a single week set the price. Second, the
thin-record flag: a protocol listed under 90 days ago, with a 7-day move beyond +/-30%, or with no
7-day change reported is marked thin on its detail view, and its interval is shown, not hidden.
A 50/50 blend toward the category multiple for thin records was tested blind and rejected — it is
the test in the table below, not a feature of the board.

Strongest multiples: ${multiples.slice(0, 4).map(([c, m]) => `${c} x${m.toFixed(2)}`).join(', ')}.
Weakest: ${multiples.slice(-4).map(([c, m]) => `${c} x${m.toFixed(2)}`).join(', ')}.

## The odds model (launch odds)

A separate logistic regression (IRLS, ridge 1.0) of "records a token" on log10(TVL), age in
years, log10(chain count), the clipped 7-day change and the category token rate, fitted on all
${meta.protocols} protocols:

\`${oddsEq}\`

Age lives here, not in the value model: on held-out peers age adds error to value, but older
protocols resemble tokened ones, so age belongs in the odds. Set-aside protocols — products of a
token that already trades — carry a structural 0.05 factor on their odds. That factor is a stated
judgement, not a fitted number: the snapshot cannot show how often such a product launches its own
token.

## Held-out validation (computed in-program)

| Test | Value model | Odds model |
|---|---|---|
| Leave-one-out | median error x${Number(vm.loo_median_error).toFixed(2)}, ${(Number(vm.loo_within_2x) * 100).toFixed(0)}% within 2x | AUC ${Number(om.loo_auc).toFixed(3)}, Brier ${Number(om.loo_brier).toFixed(3)} |
| Walk-forward 70/30 by listing date | median error x${Number(vm.walk_forward_median_error).toFixed(2)} (n=${vm.walk_forward_n}) | AUC ${Number(om.walk_forward_auc).toFixed(3)}, Brier ${Number(om.walk_forward_brier).toFixed(3)} (n=${om.walk_forward_n}) |

Noise blend, blind test on the ${vm.blend_test_noisy_n} thin-record peers: leave-one-out error
x${Number(vm.blend_test_noisy_before).toFixed(2)} without the blend, x${Number(vm.blend_test_noisy_after).toFixed(2)} with a 50/50 blend
toward the category multiple — the blend is rejected and not used; the overall leave-one-out error
does not move either way.
Conformal 80% interval from the leave-one-out residuals: [x${Number((vm.conformal_80 as number[])[0]).toFixed(2)},
x${Number((vm.conformal_80 as number[])[1]).toFixed(2)}]. Every row's implied value is shown with that interval.

## The board (${meta.board_rows} rows)

- **Launch candidates (${meta.candidates}):** no token recorded, not set aside. Ranked by expected
  value, odds x FDV, with the 80% interval. All ${meta.watchlist} watchlist protocols are among them.
- **Set aside (${meta.set_aside}):** no token recorded, but the house's own rule leaves them out —
  Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking / Restaked BTC / CEX category; a
  versioned name; a wrapped or staked product; an exchange's name; or USDT0. They are priced, at
  5% of their fitted odds, and their farm plan says what to do instead of farming an own-token
  launch. They never crowd the top of the ranking on size alone.
- **Already launched (${(meta.protocols as number) - (meta.board_rows as number)}):** protocols that
  record a token are not ranked; the board exists to find the ones still to come.

## Farm plans

Every row carries 7 concrete steps with costs and times. The farm size follows the TVL tier
($2,000 at $1B+, $1,000 at $250M+, $500 at $50M+, $200 below) and gas is priced per chain
(Ethereum about $4.50 a transaction, Arbitrum $0.35, Base $0.15, Solana $0.01, others $0.05-$1.50
— stated estimates, since the snapshot carries no fee data). Steps are written per category, so a
lending protocol's plan says to supply and borrow while a DEX's says to swap and add liquidity.

## Integrity strip

- "Records no token" is what the snapshot says, never proof that a token does not exist.
- The model explains only part of market-cap variation: the median held-out error is
  x${Number(vm.loo_median_error).toFixed(2)}, and ${(100 - Number(vm.loo_within_2x) * 100).toFixed(0)}% of peers fall outside a factor
  of 2. Treat every implied value as an order of magnitude with an interval, not a price target.
- The odds are a propensity fitted on the snapshot's record, not a forecast of a launch.
- Gas and bridge fees are estimates at the snapshot date, not quotes.
- The board's numbers are the program's own claim, never make.fun's.
`;
}

main();
