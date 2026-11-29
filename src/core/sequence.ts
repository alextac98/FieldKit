import type { ConeSpec } from './templates';

export type StepKind = 'anchor' | 'direction' | 'place' | 'revisit';

export interface Step {
  kind: StepKind;
  coneId: string;
  /** True for a re-placement requested from the report. */
  adjust?: boolean;
  /** Field coordinates to use instead of the template spot (adjustments). */
  target?: [number, number];
}

/**
 * Walking order: A → B (sets direction) → around the far end →
 * down the other sideline → back to A (drift check) → the A–B sideline's
 * goal-line cones → B (second drift check). Revisiting cones that are already
 * down is what lets the filter measure and correct drift.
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
  return steps;
}
