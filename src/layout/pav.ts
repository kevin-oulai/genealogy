/**
 * Weighted isotonic regression via Pool-Adjacent-Violators, generalised to
 * minimum separations.
 *
 * Solves exactly, in O(n):
 *   minimise  Σ w_i (x_i - d_i)^2
 *   subject   x_{i+1} - x_i >= s_i   (s_i = width_i + gap_i)
 *
 * Substituting y_i = x_i - S_i (S_i = Σ_{j<i} s_j) turns the separation
 * constraints into y_i <= y_{i+1}: plain isotonic regression. This gives the
 * least-squares optimal placement of an ordered row of boxes that each
 * "want" to be at d_i, without overlaps — the heart of the coordinate
 * assignment step of the layout.
 */
export function placeRow(desired: number[], weights: number[], seps: number[]): number[] {
  const n = desired.length;
  if (n === 0) return [];
  const S = new Array<number>(n);
  S[0] = 0;
  for (let i = 1; i < n; i++) S[i] = S[i - 1] + seps[i - 1];
  // blocks stack: value (weighted mean), weight, count
  const val: number[] = [], wt: number[] = [], cnt: number[] = [];
  for (let i = 0; i < n; i++) {
    let v = desired[i] - S[i];
    let w = Math.max(weights[i], 1e-9);
    let c = 1;
    while (val.length && val[val.length - 1] > v) {
      const pv = val.pop()!, pw = wt.pop()!, pc = cnt.pop()!;
      v = (pv * pw + v * w) / (pw + w);
      w += pw;
      c += pc;
    }
    val.push(v); wt.push(w); cnt.push(c);
  }
  const out = new Array<number>(n);
  let i = 0;
  for (let b = 0; b < val.length; b++) for (let k = 0; k < cnt[b]; k++, i++) out[i] = val[b] + S[i];
  return out;
}
