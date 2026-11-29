/** Tiny dense-matrix helpers. Matrices here are at most ~40×40. */
export type Mat = number[][];

export function zeros(r: number, c: number): Mat {
  const m: Mat = new Array(r);
  for (let i = 0; i < r; i++) m[i] = new Array(c).fill(0);
  return m;
}

export function identity(n: number): Mat {
  const m = zeros(n, n);
  for (let i = 0; i < n; i++) m[i][i] = 1;
  return m;
}

export function mul(a: Mat, b: Mat): Mat {
  const r = a.length;
  const k = b.length;
  const c = b[0].length;
  const out = zeros(r, c);
  for (let i = 0; i < r; i++) {
    const ai = a[i];
    const oi = out[i];
    for (let p = 0; p < k; p++) {
      const v = ai[p];
      if (v === 0) continue;
      const bp = b[p];
      for (let j = 0; j < c; j++) oi[j] += v * bp[j];
    }
  }
  return out;
}

export function transpose(a: Mat): Mat {
  const r = a.length;
  const c = a[0].length;
  const out = zeros(c, r);
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) out[j][i] = a[i][j];
  return out;
}

export function add(a: Mat, b: Mat): Mat {
  return a.map((row, i) => row.map((v, j) => v + b[i][j]));
}

export function sub(a: Mat, b: Mat): Mat {
  return a.map((row, i) => row.map((v, j) => v - b[i][j]));
}

/** Inverse of a symmetric 2×2 matrix. */
export function inv2(m: Mat): Mat {
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0];
  if (!(Math.abs(det) > 1e-18)) throw new Error('singular 2x2');
  return [
    [m[1][1] / det, -m[0][1] / det],
    [-m[1][0] / det, m[0][0] / det],
  ];
}

/** Force symmetry to keep round-off from accumulating. */
export function symmetrize(m: Mat): void {
  const n = m.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const v = 0.5 * (m[i][j] + m[j][i]);
      m[i][j] = v;
      m[j][i] = v;
    }
}

/** Largest eigenvalue of a symmetric 2×2 matrix. */
export function maxEig2(m: Mat): number {
  const a = m[0][0];
  const b = m[0][1];
  const d = m[1][1];
  const tr = a + d;
  const disc = Math.sqrt(Math.max(0, ((a - d) * (a - d)) / 4 + b * b));
  return tr / 2 + disc;
}
