// Small numeric helpers for the radar fits. Standard-library only, no
// dependencies. Everything here is deterministic: fixed iteration order,
// no randomness, no time or environment input.

/** Solve a dense linear system by Gauss-Jordan with partial pivoting. */
export function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const m = aIn.map((row, i) => [...row, bIn[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
    const tmp = m[c]!;
    m[c] = m[piv]!;
    m[piv] = tmp;
    const d = m[c]![c]!;
    const dd = Math.abs(d) < 1e-12 ? 1e-12 : d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / dd;
      if (f === 0) continue;
      for (let j = c; j <= n; j++) m[r]![j]! -= f * m[c]![j]!;
    }
  }
  return m.map((row, i) => row[n]! / (Math.abs(m[i]![i]!) < 1e-12 ? 1e-12 : m[i]![i]!));
}

/** Ordinary least squares: beta minimising ||X beta - y||^2, via the normal equations. */
export function ols(x: number[][], y: number[]): number[] {
  const k = x[0]!.length;
  const a = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    for (let r = 0; r < k; r++) {
      b[r]! += xi[r]! * y[i]!;
      for (let c = 0; c < k; c++) a[r]![c]! += xi[r]! * xi[c]!;
    }
  }
  for (let r = 0; r < k; r++) a[r]![r]! += 1e-8; // hair of ridge, for stability only
  return solveLinear(a, b);
}

export const dot = (beta: number[], x: number[]): number => {
  let s = 0;
  for (let i = 0; i < beta.length; i++) s += beta[i]! * x[i]!;
  return s;
};

export const sigmoid = (z: number): number => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

/**
 * Binary logistic regression by iteratively reweighted least squares,
 * with an L2 penalty `ridge` on the coefficients. Deterministic: fixed
 * start (zeros), fixed iteration cap, fixed convergence tolerance.
 */
export function logisticIrls(x: number[][], y: number[], ridge = 1.0, iters = 60): number[] {
  const k = x[0]!.length;
  let beta = new Array<number>(k).fill(0);
  for (let it = 0; it < iters; it++) {
    const a = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const g = new Array<number>(k).fill(0);
    for (let i = 0; i < x.length; i++) {
      const xi = x[i]!;
      const p = sigmoid(dot(beta, xi));
      const w = Math.max(p * (1 - p), 1e-6);
      const r = y[i]! - p;
      for (let u = 0; u < k; u++) {
        g[u]! += xi[u]! * r;
        for (let v = 0; v < k; v++) a[u]![v]! += w * xi[u]! * xi[v]!;
      }
    }
    for (let u = 0; u < k; u++) {
      a[u]![u]! += ridge;
      g[u]! -= ridge * beta[u]!;
    }
    const step = solveLinear(a, g);
    let biggest = 0;
    for (let u = 0; u < k; u++) {
      beta[u]! += step[u]!;
      biggest = Math.max(biggest, Math.abs(step[u]!));
    }
    if (biggest < 1e-9) break;
  }
  return beta;
}

/** Median of a numeric array (sorted copy; lower middle on even length). */
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** The q-quantile (0..1) of a numeric array, nearest-rank. */
export function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
}

/** Area under the ROC curve for scores against binary labels. */
export function auc(scores: number[], y: number[]): number {
  const pos: number[] = [];
  const neg: number[] = [];
  scores.forEach((s, i) => (y[i] === 1 ? pos : neg).push(s));
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

/** Mean squared error of predicted probabilities against binary labels. */
export function brier(scores: number[], y: number[]): number {
  let s = 0;
  for (let i = 0; i < scores.length; i++) s += (scores[i]! - y[i]!) ** 2;
  return s / scores.length;
}
