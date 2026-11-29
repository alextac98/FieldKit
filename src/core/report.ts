import { describeOffset } from './field';
import type { Snapshot } from './session';
import { type ConeKind, coneId } from './templates';
import type { UnitSystem, V2 } from './types';

export type Grade = 'great' | 'good' | 'rough' | 'incomplete';

export interface ConeResult {
  id: string;
  label: string;
  kind: ConeKind;
  field: number;
  status: 'placed' | 'skipped' | 'missing';
  /** Where the cone should be, field coordinates. */
  target: V2;
  est: V2 | null;
  /** Estimated error (est − target) in field axes, m. */
  error: V2 | null;
  errorNorm: number | null;
  /** 1-sigma uncertainty, m. */
  sigma: number | null;
  /** Combined expected error: sqrt(error² + sigma²). */
  expected: number | null;
}

export interface Measurement {
  name: string;
  field: number;
  expected: number;
  measured: number | null;
}

export interface Adjustment {
  coneId: string;
  /** Where the cone should go, field coordinates. */
  target: V2;
  /** Move the cone by this much, in field axes (target − est). */
  move: V2;
  distance: number;
  directions: string[];
}

export interface FieldSummary {
  field: number;
  grade: Grade;
  typicalExpected: number | null;
  diagonalDifference: number | null;
}

export interface LayoutReport {
  /** Worst grade over all fields. */
  grade: Grade;
  cones: ConeResult[];
  measurements: Measurement[];
  diagonalDifference: number | null;
  worstExpected: number | null;
  /** RMS of expected error over placed cones (excluding A, which defines the origin). */
  typicalExpected: number | null;
  closures: { coneId: string; error: number }[];
  adjustments: Adjustment[];
  fields: FieldSummary[];
}

/** Typical (RMS) expected cone error thresholds, m. Pickup-friendly. */
const GREAT = 0.75;
const GOOD = 1.5;
const ADJUST_MIN = 0.5;
const GRADE_ORDER: Grade[] = ['great', 'good', 'rough', 'incomplete'];

/**
 * End-of-layout check.
 *
 * Field 1 is judged in the frame its own corners A and B define. Later fields
 * are judged on their shape: the ideal field is first slid and turned to best
 * match where the cones are. A field that is a fraction of a degree off
 * parallel to field 1 plays exactly the same, and correcting that would mean
 * moving every cone.
 */
export function buildReport(snap: Snapshot, units: UnitSystem): LayoutReport {
  const fieldCount = Math.max(1, ...snap.cones.map((c) => c.spec.field));
  const ideal = new Map(snap.cones.map((c) => [c.spec.id, [c.spec.fx, c.spec.fy] as V2]));
  const cones: ConeResult[] = [];
  for (let k = 1; k <= fieldCount; k++) {
    const views = snap.cones.filter((c) => c.spec.field === k);
    const placed = views.filter((c) => c.state === 'placed' && c.estField);
    // Later fields: best rigid fit of the ideal layout onto the estimates.
    const fit =
      k > 1 && placed.length >= 3
        ? rigidFit(
            placed.map((c) => [c.spec.fx, c.spec.fy] as V2),
            placed.map((c) => c.estField as V2),
          )
        : null;
    // A later field's own corner A has zero uncertainty relative to its own
    // A–B frame by definition, but after the rigid fit it is just another
    // cone: give it the field's typical uncertainty.
    const others = placed.map((c) => c.shapeSigma).filter((s): s is number => s != null && s > 0);
    const typicalSigma = others.length > 0 ? Math.sqrt(others.reduce((a, s) => a + s * s, 0) / others.length) : null;
    for (const c of views) {
      const status = c.state === 'placed' ? 'placed' : c.state === 'skipped' ? 'skipped' : 'missing';
      const spot: V2 = [c.spec.fx, c.spec.fy];
      const target = fit ? fit(spot) : spot;
      const error: V2 | null = c.estField ? [c.estField[0] - target[0], c.estField[1] - target[1]] : null;
      const sigma = k === 1 ? c.sigma : c.shapeSigma === 0 && fit ? typicalSigma : c.shapeSigma;
      const errorNorm = error ? Math.hypot(error[0], error[1]) : null;
      const expected = errorNorm != null && sigma != null ? Math.sqrt(errorNorm * errorNorm + sigma * sigma) : null;
      cones.push({
        id: c.spec.id,
        label: c.spec.label,
        kind: c.spec.kind,
        field: k,
        status,
        target,
        est: c.estField,
        error,
        errorNorm,
        sigma,
        expected,
      });
    }
  }

  const byId = new Map(cones.map((c) => [c.id, c]));
  const dist = (k: number, a: string, b: string): Measurement | null => {
    const ca = byId.get(coneId(a, k));
    const cb = byId.get(coneId(b, k));
    const ia = ca && ideal.get(ca.id);
    const ib = cb && ideal.get(cb.id);
    if (!ca || !cb || !ia || !ib) return null;
    const expected = Math.hypot(ia[0] - ib[0], ia[1] - ib[1]);
    const measured = ca.est && cb.est ? Math.hypot(ca.est[0] - cb.est[0], ca.est[1] - cb.est[1]) : null;
    return { name: `${ca.id}–${cb.id}`, field: k, expected, measured };
  };

  const measurements: Measurement[] = [];
  const fields: FieldSummary[] = [];
  for (let k = 1; k <= fieldCount; k++) {
    const ac = dist(k, 'A', 'C');
    const bd = dist(k, 'B', 'D');
    for (const m of [dist(k, 'A', 'B'), dist(k, 'D', 'C'), dist(k, 'A', 'D'), dist(k, 'B', 'C'), ac, bd]) {
      if (m) measurements.push(m);
    }
    const diag = ac?.measured != null && bd?.measured != null ? Math.abs(ac.measured - bd.measured) : null;
    const mine = cones.filter((c) => c.field === k);
    const typical = rmsExpected(mine);
    const cornersDone = mine.filter((c) => c.kind === 'corner').every((c) => c.status === 'placed');
    fields.push({ field: k, grade: gradeOf(cornersDone, typical), typicalExpected: typical, diagonalDifference: diag });
  }

  const placed = cones.filter((c) => c.status === 'placed' && c.expected != null);
  const worstExpected = placed.length > 0 ? Math.max(...placed.map((c) => c.expected as number)) : null;
  const typicalExpected = rmsExpected(cones);
  const grade = fields.reduce<Grade>(
    (worst, f) => (GRADE_ORDER.indexOf(f.grade) > GRADE_ORDER.indexOf(worst) ? f.grade : worst),
    'great',
  );
  const diagonals = fields.map((f) => f.diagonalDifference).filter((d): d is number => d != null);
  const diagonalDifference = diagonals.length > 0 ? Math.max(...diagonals) : null;

  const adjustments: Adjustment[] = [];
  for (const c of cones) {
    if (c.id === 'A' || c.status !== 'placed' || !c.error || c.errorNorm == null) continue;
    const sigma = c.sigma ?? 0;
    if (c.errorNorm < Math.max(ADJUST_MIN, 1.5 * sigma)) continue;
    const move: V2 = [-c.error[0], -c.error[1]];
    adjustments.push({
      coneId: c.id,
      target: c.target,
      move,
      distance: c.errorNorm,
      directions: describeOffset(move, units),
    });
  }

  return {
    grade,
    cones,
    measurements,
    diagonalDifference,
    worstExpected,
    typicalExpected,
    closures: snap.closures.map((c) => ({ coneId: c.coneId, error: c.error })),
    adjustments,
    fields,
  };
}

/** The pieces of an 'adjust' action for a report's suggestions. */
export function adjustPlan(adjustments: Adjustment[]): { coneIds: string[]; targets: Record<string, V2> } {
  return {
    coneIds: adjustments.map((a) => a.coneId),
    targets: Object.fromEntries(adjustments.map((a) => [a.coneId, a.target])),
  };
}

/** RMS expected error over placed cones, excluding field 1's A (the origin). */
function rmsExpected(cones: ConeResult[]): number | null {
  const xs = cones.filter((c) => c.status === 'placed' && c.expected != null && c.id !== 'A');
  if (xs.length === 0) return null;
  return Math.sqrt(xs.reduce((a, c) => a + (c.expected as number) ** 2, 0) / xs.length);
}

function gradeOf(cornersDone: boolean, typical: number | null): Grade {
  if (!cornersDone || typical == null) return 'incomplete';
  if (typical <= GREAT) return 'great';
  if (typical <= GOOD) return 'good';
  return 'rough';
}

/**
 * Least-squares rotation + translation taking `from` points onto `to` points
 * (2D Procrustes without scale). Returns the transform as a function.
 */
export function rigidFit(from: V2[], to: V2[]): (p: V2) => V2 {
  const n = from.length;
  const cf: V2 = [0, 0];
  const ct: V2 = [0, 0];
  for (let i = 0; i < n; i++) {
    cf[0] += from[i][0] / n;
    cf[1] += from[i][1] / n;
    ct[0] += to[i][0] / n;
    ct[1] += to[i][1] / n;
  }
  let sDot = 0;
  let sCross = 0;
  for (let i = 0; i < n; i++) {
    const ax = from[i][0] - cf[0];
    const ay = from[i][1] - cf[1];
    const bx = to[i][0] - ct[0];
    const by = to[i][1] - ct[1];
    sDot += ax * bx + ay * by;
    sCross += ax * by - ay * bx;
  }
  const th = Math.atan2(sCross, sDot);
  const c = Math.cos(th);
  const s = Math.sin(th);
  return (p) => {
    const x = p[0] - cf[0];
    const y = p[1] - cf[1];
    return [ct[0] + c * x - s * y, ct[1] + s * x + c * y];
  };
}
