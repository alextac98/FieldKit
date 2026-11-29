import { unitFromBearing } from './geo';
import { type Mat, add, identity, inv2, mul, sub, symmetrize, transpose, zeros } from './matrix';
import type { LocationSample, V2 } from './types';

/**
 * Tuning knobs for the layout filter. Defaults are educated guesses; Phase 0
 * field logs (tools/replay) are how they get tuned for real phones.
 */
export interface FilterParams {
  /** White-acceleration power spectral density for walking, (m/s²)²/Hz. */
  accelPsd: number;
  /** Steady-state standard deviation of the slowly wandering GPS position error, m. */
  biasSigma: number;
  /** Correlation time of that wandering error, s. */
  biasTau: number;
  /** Floor for the fast (white) part of GPS position noise, m. */
  gpsWhiteMin: number;
  /** Fraction of the phone-reported accuracy treated as fast noise. */
  gpsWhiteFrac: number;
  /** Fixes with a reported accuracy worse than this are ignored, m. */
  maxHAcc: number;
  /** Use GPS Doppler velocity. */
  useVelocity: boolean;
  /** Floor for velocity noise, m/s. */
  velSigmaMin: number;
  /** Course noise to assume when the phone doesn't report one, degrees. */
  courseSigmaDeg: number;
  /** Safety multiplier on velocity noise. */
  velInflate: number;
  /** Use IMU standing-still detection (zero-velocity updates). */
  useZupt: boolean;
  /** Velocity noise while standing still, m/s. */
  zuptSigma: number;
  /** How precisely a user stands at a cone they revisit, m. */
  revisitSigma: number;
}

export const DEFAULT_PARAMS: FilterParams = {
  accelPsd: 0.3,
  biasSigma: 2.0,
  biasTau: 150,
  gpsWhiteMin: 0.5,
  gpsWhiteFrac: 0.3,
  maxHAcc: 25,
  useVelocity: true,
  velSigmaMin: 0.12,
  courseSigmaDeg: 8,
  velInflate: 1.1,
  useZupt: true,
  zuptSigma: 0.03,
  revisitSigma: 0.2,
};

/** Roughly "trust each GPS fix on its own" — used as a baseline in tests. */
export const RAW_GPS_PARAMS: FilterParams = {
  ...DEFAULT_PARAMS,
  accelPsd: 50,
  biasSigma: 0.05,
  gpsWhiteMin: 1.0,
  gpsWhiteFrac: 1.0,
  useVelocity: false,
  useZupt: false,
};

const D2R = Math.PI / 180;
const POS = 0;
const VEL = 2;
const BIAS = 4;
const CORE = 6;

export interface UpdateResult {
  /** Normalized innovation squared. */
  nis: number;
  /** Innovation (measurement minus prediction). */
  innovation: V2;
}

/**
 * Kalman filter for laying out a field.
 *
 * State: position (E,N), velocity (E,N), GPS position bias (E,N), followed by
 * one cloned position per placed cone. Cloning the position at the moment a
 * cone is placed keeps the cross-covariances, so the filter knows how
 * uncertain the *relative* position between you and every placed cone is —
 * and the shared slowly-wandering GPS error cancels out of those differences.
 * Revisiting a placed cone is a direct measurement (you minus cone = 0) that
 * corrects drift for every correlated state, including earlier cones.
 */
export class LayoutFilter {
  readonly params: FilterParams;
  t = Number.NaN;
  x: number[] = [];
  P: Mat = [];
  private cloneIds: string[] = [];

  constructor(params: FilterParams = DEFAULT_PARAMS) {
    this.params = params;
  }

  get initialized(): boolean {
    return this.x.length > 0;
  }

  get size(): number {
    return this.x.length;
  }

  gpsWhiteSigma(hAcc: number): number {
    return Math.max(this.params.gpsWhiteMin, this.params.gpsWhiteFrac * hAcc);
  }

  init(t: number, z: V2, hAcc: number): void {
    const sw = this.gpsWhiteSigma(hAcc);
    const sb2 = this.params.biasSigma ** 2;
    this.t = t;
    this.x = [z[0], z[1], 0, 0, 0, 0];
    this.P = zeros(CORE, CORE);
    for (const i of [0, 1]) {
      this.P[POS + i][POS + i] = sb2 + sw * sw;
      this.P[BIAS + i][BIAS + i] = sb2;
      this.P[POS + i][BIAS + i] = -sb2;
      this.P[BIAS + i][POS + i] = -sb2;
      this.P[VEL + i][VEL + i] = 1.0;
    }
    this.cloneIds = [];
  }

  predict(t: number): void {
    if (!this.initialized) return;
    const dt = t - this.t;
    if (!(dt > 0)) return;
    const n = this.x.length;
    const p = this.params;
    const phi = Math.exp(-dt / p.biasTau);
    this.x[POS] += this.x[VEL] * dt;
    this.x[POS + 1] += this.x[VEL + 1] * dt;
    this.x[BIAS] *= phi;
    this.x[BIAS + 1] *= phi;

    const F = identity(n);
    F[POS][VEL] = dt;
    F[POS + 1][VEL + 1] = dt;
    F[BIAS][BIAS] = phi;
    F[BIAS + 1][BIAS + 1] = phi;
    const P = mul(mul(F, this.P), transpose(F));
    const q = p.accelPsd;
    const qb = p.biasSigma ** 2 * (1 - phi * phi);
    for (const i of [0, 1]) {
      P[POS + i][POS + i] += (q * dt ** 3) / 3;
      P[POS + i][VEL + i] += (q * dt * dt) / 2;
      P[VEL + i][POS + i] += (q * dt * dt) / 2;
      P[VEL + i][VEL + i] += q * dt;
      P[BIAS + i][BIAS + i] += qb;
    }
    symmetrize(P);
    this.P = P;
    this.t = t;
  }

  private update(H: Mat, y: V2, R: Mat, softGate = Infinity): UpdateResult {
    const n = this.x.length;
    const PHt = mul(this.P, transpose(H));
    let S = add(mul(H, PHt), R);
    let Si = inv2(S);
    const nis = y[0] * (Si[0][0] * y[0] + Si[0][1] * y[1]) + y[1] * (Si[1][0] * y[0] + Si[1][1] * y[1]);
    if (nis > softGate) {
      // Outlier: soften instead of rejecting, so a real jump is still absorbed over time.
      const k = nis / softGate;
      R = R.map((row) => row.map((v) => v * k));
      S = add(mul(H, PHt), R);
      Si = inv2(S);
    }
    const K = mul(PHt, Si);
    for (let i = 0; i < n; i++) this.x[i] += K[i][0] * y[0] + K[i][1] * y[1];
    const IKH = sub(identity(n), mul(K, H));
    const P = add(mul(mul(IKH, this.P), transpose(IKH)), mul(mul(K, R), transpose(K)));
    symmetrize(P);
    this.P = P;
    return { nis, innovation: y };
  }

  private h(): Mat {
    return zeros(2, this.x.length);
  }

  updatePosition(z: V2, hAcc: number): UpdateResult | null {
    if (!(hAcc <= this.params.maxHAcc)) return null;
    const H = this.h();
    H[0][POS] = 1;
    H[1][POS + 1] = 1;
    H[0][BIAS] = 1;
    H[1][BIAS + 1] = 1;
    const y: V2 = [z[0] - this.x[POS] - this.x[BIAS], z[1] - this.x[POS + 1] - this.x[BIAS + 1]];
    const s2 = this.gpsWhiteSigma(hAcc) ** 2;
    return this.update(H, y, [
      [s2, 0],
      [0, s2],
    ], 16);
  }

  updateVelocity(z: V2, R: Mat): UpdateResult {
    const H = this.h();
    H[0][VEL] = 1;
    H[1][VEL + 1] = 1;
    const y: V2 = [z[0] - this.x[VEL], z[1] - this.x[VEL + 1]];
    return this.update(H, y, R, 25);
  }

  zeroVelocity(): UpdateResult {
    const s2 = this.params.zuptSigma ** 2;
    return this.updateVelocity([0, 0], [
      [s2, 0],
      [0, s2],
    ]);
  }

  /** Remember the current position as cone `id` (replacing any earlier clone with that id). */
  addClone(id: string): void {
    if (this.cloneIds.includes(id)) this.removeClone(id);
    const n = this.x.length;
    this.x.push(this.x[POS], this.x[POS + 1]);
    const P = zeros(n + 2, n + 2);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) P[i][j] = this.P[i][j];
    for (let k = 0; k < 2; k++) {
      for (let j = 0; j < n; j++) {
        P[n + k][j] = this.P[POS + k][j];
        P[j][n + k] = this.P[j][POS + k];
      }
      for (let l = 0; l < 2; l++) P[n + k][n + l] = this.P[POS + k][POS + l];
    }
    this.P = P;
    this.cloneIds.push(id);
  }

  removeClone(id: string): void {
    const k = this.cloneIds.indexOf(id);
    if (k < 0) return;
    const i0 = CORE + 2 * k;
    const keep = this.x.map((_, i) => i).filter((i) => i !== i0 && i !== i0 + 1);
    this.x = keep.map((i) => this.x[i]);
    this.P = keep.map((i) => keep.map((j) => this.P[i][j]));
    this.cloneIds.splice(k, 1);
  }

  hasClone(id: string): boolean {
    return this.cloneIds.includes(id);
  }

  /** State index of a clone's east component, or -1. */
  cloneIndex(id: string): number {
    const k = this.cloneIds.indexOf(id);
    return k < 0 ? -1 : CORE + 2 * k;
  }

  /**
   * You are standing at cone `id`. Returns the closure error: how far the
   * filter thought you were from that cone (before correcting).
   */
  revisit(id: string): UpdateResult | null {
    const c = this.cloneIndex(id);
    if (c < 0) return null;
    const H = this.h();
    H[0][POS] = 1;
    H[1][POS + 1] = 1;
    H[0][c] = -1;
    H[1][c + 1] = -1;
    const y: V2 = [this.x[c] - this.x[POS], this.x[c + 1] - this.x[POS + 1]];
    const s2 = this.params.revisitSigma ** 2;
    return this.update(H, y, [
      [s2, 0],
      [0, s2],
    ]);
  }

  position(): V2 {
    return [this.x[POS], this.x[POS + 1]];
  }

  velocity(): V2 {
    return [this.x[VEL], this.x[VEL + 1]];
  }

  bias(): V2 {
    return [this.x[BIAS], this.x[BIAS + 1]];
  }

  clone(id: string): V2 | null {
    const c = this.cloneIndex(id);
    return c < 0 ? null : [this.x[c], this.x[c + 1]];
  }

  /**
   * Covariance of a linear function of the state, given as a list of
   * (2×2 block, state index) terms: sum_k B_k · x[idx_k .. idx_k+1].
   */
  projectedCov(terms: { B: Mat; idx: number }[]): Mat {
    const J = zeros(2, this.x.length);
    for (const { B, idx } of terms) {
      for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) J[r][idx + c] += B[r][c];
    }
    return mul(mul(J, this.P), transpose(J));
  }

  static readonly POS_INDEX = POS;
}

/** Turn a fix's speed/course into a velocity measurement with an anisotropic covariance. */
export function velocityMeasurement(
  s: LocationSample,
  params: FilterParams,
): { z: V2; R: Mat } | null {
  if (s.speed == null || !Number.isFinite(s.speed) || s.speed < 0) return null;
  const spdAcc = s.speedAcc != null && s.speedAcc > 0 ? s.speedAcc : 0.25;
  const sAlong = Math.max(params.velSigmaMin, spdAcc) * params.velInflate;
  const courseOk = s.course != null && Number.isFinite(s.course) && s.course >= 0;
  if (s.speed < 0.4 || !courseOk) {
    const sig2 = sAlong * sAlong + s.speed * s.speed;
    return {
      z: [0, 0],
      R: [
        [sig2, 0],
        [0, sig2],
      ],
    };
  }
  const cAcc = s.courseAcc != null && s.courseAcc > 0 ? s.courseAcc : params.courseSigmaDeg;
  const sCross = Math.max(params.velSigmaMin, s.speed * cAcc * D2R) * params.velInflate;
  const u = unitFromBearing(s.course as number);
  const w: V2 = [u[1], -u[0]];
  const a2 = sAlong * sAlong;
  const c2 = sCross * sCross;
  return {
    z: [s.speed * u[0], s.speed * u[1]],
    R: [
      [a2 * u[0] * u[0] + c2 * w[0] * w[0], a2 * u[0] * u[1] + c2 * w[0] * w[1]],
      [a2 * u[1] * u[0] + c2 * w[1] * w[0], a2 * u[1] * u[1] + c2 * w[1] * w[1]],
    ],
  };
}
