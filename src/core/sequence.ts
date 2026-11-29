import { type ConeSpec, coneId } from './templates';

export type StepKind = 'anchor' | 'direction' | 'place' | 'revisit';

export interface Step {
  kind: StepKind;
  coneId: string;
  /** True for a re-placement requested from the report. */
  adjust?: boolean;
  /** Field coordinates to use instead of the template spot (adjustments). */
  target?: [number, number];
}

/** Field 2+ walking order when starting from the B end (x = length). */
const FROM_B_END = ['B', 'C', 'G3', 'K2', 'K1', 'G4', 'D', 'A', 'G1', 'G2'];
/** The same loop starting from the A end (x = 0). */
const FROM_A_END = ['A', 'D', 'G4', 'K1', 'K2', 'G3', 'C', 'B', 'G2', 'G1'];
/** Cones on a field's far (C–D) sideline: the ones next to the following field. */
const FAR_SIDE = ['D', 'G4', 'G3', 'C'];
/** Near-sideline corner → the previous field's corner just across the gap. */
const NEIGHBOR: Record<string, string> = { A: 'D', B: 'C' };

/**
 * Walking order for field 1: A → B (sets direction) → around the far end →
 * down the other sideline → back to A (drift check) → the A–B sideline's
 * goal-line cones → B (second drift check). Revisiting cones that are already
 * down is what lets the filter measure and correct drift.
 *
 * Each extra field is one loop that starts at the end you're already at and
 * finishes with a drift check at the nearest cone of the previous field,
 * which is only the gap away.
 */
export function buildSequence(cones: ConeSpec[]): Step[] {
  const byId = new Map(cones.map((c) => [c.id, c]));
  const has = (id: string) => byId.has(id);
  const steps: Step[] = [
    { kind: 'anchor', coneId: 'A' },
    { kind: 'direction', coneId: 'B' },
    { kind: 'place', coneId: 'C' },
  ];
  const add = (id: string) => {
    if (has(id)) steps.push({ kind: 'place', coneId: id });
  };
  add('G3');
  add('K2');
  add('K1');
  add('G4');
  add('D');
  steps.push({ kind: 'revisit', coneId: 'A' });
  if (has('G1') || has('G2')) {
    add('G1');
    add('G2');
    steps.push({ kind: 'revisit', coneId: 'B' });
  }

  const fields = Math.max(1, ...cones.map((c) => c.field));
  const length = byId.get('B')?.fx ?? 0;
  let here = byId.get(steps[steps.length - 1].coneId);
  for (let k = 2; k <= fields && here; k++) {
    const order = here.fx > length / 2 ? FROM_B_END : FROM_A_END;
    let last: ConeSpec | undefined;
    for (const base of order) {
      const id = coneId(base, k);
      if (!has(id)) continue;
      // On the way to a near-sideline corner you pass the previous field's
      // matching corner, one gap away: stand on it first (a free drift check).
      const neighbor = NEIGHBOR[base] ? coneId(NEIGHBOR[base], k - 1) : null;
      if (neighbor && has(neighbor)) steps.push({ kind: 'revisit', coneId: neighbor });
      steps.push({ kind: 'place', coneId: id });
      last = byId.get(id);
    }
    if (!last) break;
    const from = last;
    const check = FAR_SIDE.map((b) => byId.get(coneId(b, k - 1)))
      .filter((c): c is ConeSpec => !!c)
      .sort((a, b) => dist(a, from) - dist(b, from))[0];
    const recent = steps.slice(-2).some((s) => s.kind === 'revisit' && s.coneId === check?.id);
    if (check && !recent) steps.push({ kind: 'revisit', coneId: check.id });
    here = check ?? last;
  }
  return steps;
}

function dist(a: ConeSpec, b: ConeSpec): number {
  return Math.hypot(a.fx - b.fx, a.fy - b.fy);
}
