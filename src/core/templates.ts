import type { UnitSystem } from './types';

export const YARD = 0.9144;

/** All distances in meters. `length` is back line to back line (end zones included). */
export interface FieldTemplate {
  id: string;
  name: string;
  subtitle: string;
  units: UnitSystem;
  length: number;
  width: number;
  endZone: number;
  /** Brick mark distance from each goal line, or null if the ruleset has none. */
  brick: number | null;
  source: string;
}

export const TEMPLATES: FieldTemplate[] = [
  {
    id: 'usau',
    name: 'USA Ultimate',
    subtitle: 'Club & college · 70 × 40 yd + 20 yd end zones',
    units: 'imperial',
    length: 110 * YARD,
    width: 40 * YARD,
    endZone: 20 * YARD,
    brick: 20 * YARD,
    source: 'USA Ultimate Official Rules (2022–23): 70 × 40 yd playing field proper, 20 yd end zones, brick 20 yd from goal line',
  },
  {
    id: 'wfdf',
    name: 'WFDF',
    subtitle: 'International grass · 64 × 37 m + 18 m end zones',
    units: 'metric',
    length: 100,
    width: 37,
    endZone: 18,
    brick: 18,
    source: 'WFDF Rules of Ultimate 2025–2028 Appendix: 100 × 37 m, 18 m end zones, brick 18 m from goal line',
  },
  {
    id: 'ufa',
    name: 'UFA (pro)',
    subtitle: 'Football-field size · 80 × 53⅓ yd + 20 yd end zones',
    units: 'imperial',
    length: 120 * YARD,
    width: (160 / 3) * YARD,
    endZone: 20 * YARD,
    brick: 20 * YARD,
    source: 'UFA field: 80 yd × 53⅓ yd playing field, 20 yd end zones, brick 20 yd from goal line',
  },
  {
    id: 'wfdf-beach',
    name: 'Beach (WFDF 5v5)',
    subtitle: '45 × 25 m + 15 m end zones',
    units: 'metric',
    length: 75,
    width: 25,
    endZone: 15,
    brick: 15,
    source: 'WFDF Rules of 5-on-5 Beach Ultimate: 75 × 25 m, 15 m end zones, brick 15 m from goal line',
  },
  {
    id: 'usau-5v5',
    name: 'USA Ultimate 5v5',
    subtitle: 'Small-sided · 82 × 27 yd total, 16 yd end zones',
    units: 'imperial',
    length: 82 * YARD,
    width: 27 * YARD,
    endZone: 16 * YARD,
    brick: 11 * YARD,
    source: 'USA Ultimate 5v5 field (2022–23 rules): 82 × 27 yd, 16 yd end zones, brick 11 yd from goal line',
  },
];

export function customTemplate(
  length: number,
  width: number,
  endZone: number,
  units: UnitSystem,
): FieldTemplate {
  return {
    id: 'custom',
    name: 'Custom',
    subtitle: 'Your own dimensions',
    units,
    length,
    width,
    endZone,
    brick: null,
    source: 'Custom',
  };
}

export type ConeSet = 'corners' | 'standard' | 'bricks';

export const CONE_SETS: { id: ConeSet; label: string; detail: string }[] = [
  { id: 'corners', label: '4 cones', detail: 'Corners only' },
  { id: 'standard', label: '8 cones', detail: 'Corners + goal lines' },
  { id: 'bricks', label: '10 cones', detail: '+ brick marks' },
];

export type ConeKind = 'corner' | 'goal' | 'brick';

/**
 * A cone in field coordinates: x along the sideline from corner A's back line
 * (0) to the far back line (length); y across from the A–B sideline (0) to the
 * C–D sideline (width).
 */
export interface ConeSpec {
  id: string;
  kind: ConeKind;
  label: string;
  description: string;
  fx: number;
  fy: number;
}

export function buildCones(t: FieldTemplate, set: ConeSet): ConeSpec[] {
  const L = t.length;
  const W = t.width;
  const Z = t.endZone;
  const c = (id: string, kind: ConeKind, description: string, fx: number, fy: number): ConeSpec => ({
    id,
    kind,
    label: id,
    description,
    fx,
    fy,
  });
  const cones: ConeSpec[] = [
    c('A', 'corner', 'Corner A (start)', 0, 0),
    c('B', 'corner', 'Corner B (far corner, same sideline)', L, 0),
    c('C', 'corner', 'Corner C (across from B)', L, W),
    c('D', 'corner', 'Corner D (across from A)', 0, W),
  ];
  if (set === 'standard' || set === 'bricks') {
    if (Z > 0 && Z < L / 2) {
      cones.push(
        c('G1', 'goal', 'Goal line, A–B sideline, A end', Z, 0),
        c('G2', 'goal', 'Goal line, A–B sideline, B end', L - Z, 0),
        c('G3', 'goal', 'Goal line, C–D sideline, B end', L - Z, W),
        c('G4', 'goal', 'Goal line, C–D sideline, A end', Z, W),
      );
    }
  }
  if (set === 'bricks' && t.brick != null && Z + t.brick < L / 2) {
    cones.push(
      c('K1', 'brick', 'Brick mark, A end', Z + t.brick, W / 2),
      c('K2', 'brick', 'Brick mark, B end', L - Z - t.brick, W / 2),
    );
  }
  return cones;
}
