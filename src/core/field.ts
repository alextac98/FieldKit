import type { LayoutFilter } from './kalman';
import { type Mat, maxEig2 } from './matrix';
import type { FieldSide, UnitSystem, V2 } from './types';
import { formatDistance } from './units';

/**
 * Field frame defined by the estimated positions of corners A and B:
 * origin at A, +x toward B, +y into the field (to the left or right of A→B).
 */
export interface FieldFrame {
  origin: V2;
  u: V2;
  n: V2;
  /** Rotation taking u to n (n = rot · u). */
  rot: Mat;
  baseline: number;
}

const ROT_LEFT: Mat = [
  [0, -1],
  [1, 0],
];
const ROT_RIGHT: Mat = [
  [0, 1],
  [-1, 0],
];

export function makeFrame(a: V2, b: V2, side: FieldSide): FieldFrame | null {
  const w: V2 = [b[0] - a[0], b[1] - a[1]];
  const len = Math.hypot(w[0], w[1]);
  if (len < 3) return null;
  const u: V2 = [w[0] / len, w[1] / len];
  const rot = side === 'left' ? ROT_LEFT : ROT_RIGHT;
  const n: V2 = [rot[0][0] * u[0] + rot[0][1] * u[1], rot[1][0] * u[0] + rot[1][1] * u[1]];
  return { origin: a, u, n, rot, baseline: len };
}

export function toField(f: FieldFrame, p: V2): V2 {
  const d0 = p[0] - f.origin[0];
  const d1 = p[1] - f.origin[1];
  return [d0 * f.u[0] + d1 * f.u[1], d0 * f.n[0] + d1 * f.n[1]];
}

export function fromField(f: FieldFrame, fx: number, fy: number): V2 {
  return [f.origin[0] + fx * f.u[0] + fy * f.n[0], f.origin[1] + fx * f.u[1] + fy * f.n[1]];
}

/** Rotate an east/north vector into field axes (no translation). */
export function vecToField(f: FieldFrame, v: V2): V2 {
  return [v[0] * f.u[0] + v[1] * f.u[1], v[0] * f.n[0] + v[1] * f.n[1]];
}

/**
 * Jacobian blocks of a field point T(fx, fy) = A + fx·u + fy·n with respect to
 * the A and B clones (u depends on B − A).
 */
function targetJacobian(f: FieldFrame, fx: number, fy: number): { dA: Mat; dB: Mat } {
  const { u, rot, baseline } = f;
  // M = fx·I + fy·rot ; du/dw = (I − u uᵀ)/|w|
  const M: Mat = [
    [fx + fy * rot[0][0], fy * rot[0][1]],
    [fy * rot[1][0], fx + fy * rot[1][1]],
  ];
  const D: Mat = [
    [(1 - u[0] * u[0]) / baseline, (-u[0] * u[1]) / baseline],
    [(-u[1] * u[0]) / baseline, (1 - u[1] * u[1]) / baseline],
  ];
  const G: Mat = [
    [M[0][0] * D[0][0] + M[0][1] * D[1][0], M[0][0] * D[0][1] + M[0][1] * D[1][1]],
    [M[1][0] * D[0][0] + M[1][1] * D[1][0], M[1][0] * D[0][1] + M[1][1] * D[1][1]],
  ];
  return {
    dB: G,
    dA: [
      [1 - G[0][0], -G[0][1]],
      [-G[1][0], 1 - G[1][1]],
    ],
  };
}

const I2: Mat = [
  [1, 0],
  [0, 1],
];
const NEG_I2: Mat = [
  [-1, 0],
  [0, -1],
];

/**
 * Covariance (east/north) of (field point − state position), where the state
 * position is either the live position (`posIdx` = LayoutFilter.POS_INDEX) or
 * a cone clone. Accounts for uncertainty in A, B and the shared GPS error.
 * `anchors` names the clones that define the frame (field 1's A and B by
 * default; another field's own corners when judging that field's shape).
 */
export function offsetCov(
  filter: LayoutFilter,
  f: FieldFrame,
  fx: number,
  fy: number,
  posIdx: number,
  anchors: { a: string; b: string } = { a: 'A', b: 'B' },
): Mat {
  const { dA, dB } = targetJacobian(f, fx, fy);
  const a = filter.cloneIndex(anchors.a);
  const b = filter.cloneIndex(anchors.b);
  const terms = [{ B: NEG_I2, idx: posIdx }];
  if (a >= 0) terms.push({ B: dA, idx: a });
  if (b >= 0) terms.push({ B: dB, idx: b });
  return filter.projectedCov(terms);
}

/** Covariance of (position at posIdx − clone `id`). */
export function relativeCov(filter: LayoutFilter, posIdx: number, id: string): Mat | null {
  const c = filter.cloneIndex(id);
  if (c < 0) return null;
  return filter.projectedCov([
    { B: I2, idx: posIdx },
    { B: NEG_I2, idx: c },
  ]);
}

/** 1-sigma radius (largest axis) of a 2×2 covariance. */
export function sigmaOf(cov: Mat): number {
  return Math.sqrt(Math.max(0, maxEig2(cov)));
}

/**
 * Human directions for an offset given in field axes, using the cone letters
 * the user can see on the grass.
 */
export function describeOffset(offset: V2, units: UnitSystem, minShow = 0.15): string[] {
  return offsetParts(offset, minShow).map((p) => `${formatDistance(p.amount, units)} ${p.toward}`);
}

/** Direction words only, largest component first (for far-away guidance). */
export function describeHeading(offset: V2): string {
  const parts = offsetParts(offset, 0).filter((p) => p.amount >= 0.25 * Math.hypot(offset[0], offset[1]));
  parts.sort((a, b) => b.amount - a.amount);
  return parts.map((p) => p.toward).join(' and ');
}

function offsetParts(offset: V2, minShow: number): { amount: number; toward: string }[] {
  const out: { amount: number; toward: string }[] = [];
  const [dx, dy] = offset;
  if (Math.abs(dx) >= minShow && dx !== 0)
    out.push({ amount: Math.abs(dx), toward: `toward the ${dx > 0 ? 'B' : 'A'} end` });
  if (Math.abs(dy) >= minShow && dy !== 0)
    out.push({ amount: Math.abs(dy), toward: `toward the ${dy > 0 ? 'C–D' : 'A–B'} sideline` });
  return out;
}
