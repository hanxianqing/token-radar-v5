# token-radar-v5

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hanxianqing/token-radar-v5/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hanxianqing/token-radar-v5/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar v5 — an odds-calibrated launch board: a token launch radar that ranks every protocol recording no token by expected value — launch odds × implied FDV.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22.18+ (standard library only). Writes `out/board.json`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. Two runs write the same bytes.

## The model

- **Implied FDV**: trimmed OLS on log TVL, log chains and the clipped 7-day change, fitted on the 101 tokened peers in the sealed snapshot. Leave-one-out median error ×2.56, walk-forward 70/30 ×2.46.
- **Launch odds**: a separate logistic regression of "records a token" on TVL, age, chains, growth and the category token rate, fitted on all 758 protocols. Leave-one-out AUC 0.68, walk-forward AUC 0.63.
- **Expected value = odds × FDV**. Category multiples (shrunk median market-cap/TVL per category) are shown per row as an independent cross-check estimate — never blended into the number, because three blind tests say blending hurts (leave-one-out ×2.56 without, ×2.91 with a 25% blend, ×2.64 with a shrunk category-residual intercept). Rows where the two estimates disagree by over 3× are flagged.
- **Noise control**: the 7-day change is clipped to [-60%, +50%], and thin records are flagged on their detail view. A 50/50 blend toward the category multiple for thin records was tested blind and rejected (leave-one-out ×1.86 → ×2.45 on the thin-record peers).
- **Coverage**: 342 rows — all 198 launch candidates plus all 144 set-aside protocols, each priced and each with a 7-step farm plan. Set-aside products carry a 0.05 structural factor on their odds.

## Layout

- `main.ts` — entrypoint: fits both models at run time, builds the board, writes the outputs.
- `lib/` — `linalg.ts` (OLS / logistic / AUC), `snapshot.ts` (snapshot types, set-aside rule), `valuefit.ts` (value model + validation), `oddsfit.ts` (odds model + validation), `farmplan.ts` (farm-step generator).
- `dashboard/` — the page (`index.html`, `app.css`, `app.js`); `MODEL.md` is generated into the output dashboard by `main.ts` with the fitted numbers.
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
