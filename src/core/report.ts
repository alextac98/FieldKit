import { describeOffset } from './field';
import type { Snapshot } from './session';
import type { ConeKind } from './templates';
import type { UnitSystem, V2 } from './types';

export type Grade = 'great' | 'good' | 'rough' | 'incomplete';

export interface ConeResult {
  id: string;
  label: string;
  kind: ConeKind;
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

export interface LayoutReport {
  grade: Grade;
  cones: ConeResult[];
  measurements: Measurement[];
  diagonalDifference: number | null;
  worstExpected: number | null;
  /** RMS of expected error over placed cones (excluding A, which defines the origin). */
  typicalExpected: number | null;
  closures: { coneId: string; error: number }[];
  adjustments: Adjustment[];
  /** How the field came out compared with the map plan (null without a plan). */
  vsPlan: { offset: number; angle: number } | null;
}

/** Typical (RMS) expected cone error thresholds, m. Pickup-friendly. */
const GREAT = 0.75;
const GOOD = 1.5;
const ADJUST_MIN = 0.5;

/**
 * End-of-layout check, in the frame corners A and B define: the field is
 * judged on its own shape, not on where it sits relative to the plan.
 */
export function buildReport(snap: Snapshot, units: UnitSystem): LayoutReport {
  const cones: ConeResult[] = snap.cones.map((c) => {
    const status = c.state === 'placed' ? 'placed' : c.state === 'skipped' ? 'skipped' : 'missing';
    const target: V2 = [c.spec.fx, c.spec.fy];
    const error: V2 | null = c.estField ? [c.estField[0] - target[0], c.estField[1] - target[1]] : null;
    const errorNorm = error ? Math.hypot(error[0], error[1]) : null;
    const expected =
      errorNorm != null && c.sigma != null ? Math.sqrt(errorNorm * errorNorm + c.sigma * c.sigma) : null;
    return {
      id: c.spec.id,
      label: c.spec.label,
      kind: c.spec.kind,
      status,
      target,
      est: c.estField,
      error,
      errorNorm,
      sigma: c.sigma,
      expected,
    };
  });

  const byId = new Map(cones.map((c) => [c.id, c]));
  const dist = (a: string, b: string): Measurement | null => {
    const ca = byId.get(a);
    const cb = byId.get(b);
    if (!ca || !cb) return null;
    const expected = Math.hypot(ca.target[0] - cb.target[0], ca.target[1] - cb.target[1]);
    const measured = ca.est && cb.est ? Math.hypot(ca.est[0] - cb.est[0], ca.est[1] - cb.est[1]) : null;
    return { name: `${a}–${b}`, expected, measured };
  };

  const ac = dist('A', 'C');
  const bd = dist('B', 'D');
  const measurements = [dist('A', 'B'), dist('D', 'C'), dist('A', 'D'), dist('B', 'C'), ac, bd].filter(
    (m): m is Measurement => m != null,
  );
  const diagonalDifference = ac?.measured != null && bd?.measured != null ? Math.abs(ac.measured - bd.measured) : null;

  const placed = cones.filter((c) => c.status === 'placed' && c.expected != null);
  const worstExpected = placed.length > 0 ? Math.max(...placed.map((c) => c.expected as number)) : null;
  const typicalExpected = rmsExpected(cones);
  const cornersDone = cones.filter((c) => c.kind === 'corner').every((c) => c.status === 'placed');
  const grade = gradeOf(cornersDone, typicalExpected);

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
    vsPlan: snap.vsPlan,
  };
}

/** The pieces of an 'adjust' action for a report's suggestions. */
export function adjustPlan(adjustments: Adjustment[]): { coneIds: string[]; targets: Record<string, V2> } {
  return {
    coneIds: adjustments.map((a) => a.coneId),
    targets: Object.fromEntries(adjustments.map((a) => [a.coneId, a.target])),
  };
}

/** RMS expected error over placed cones, excluding A (the origin). */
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
