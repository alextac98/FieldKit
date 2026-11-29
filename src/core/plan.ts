import { bearingOf, LocalFrame, unitFromBearing } from './geo';
import type { FieldTemplate } from './templates';
import type { FieldSide, V2 } from './types';

export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * Where a field is planned on the map: its center and the direction its long
 * axis points. The plan has no corner labels; which corner becomes A is
 * decided on the grass (the one nearest to you), so `bearing` and
 * `bearing + 180` describe the same plan.
 */
export interface FieldPlan {
  center: LatLon;
  /** Direction of the long axis, degrees clockwise from north. */
  bearing: number;
}

/** A plan with corner labels: where A is, which way B is, which side the field is on. */
export interface PlanStart {
  cornerA: LatLon;
  /** Bearing from A toward B, degrees clockwise from north. */
  bearing: number;
  side: FieldSide;
}

/** Unit vector to the right of `u` (east/north). */
function rightOf(u: V2): V2 {
  return [u[1], -u[0]];
}

/**
 * The four corners of a plan in east/north meters around its center, in
 * order around the rectangle: back-left, front-left, front-right, back-right
 * (looking along the bearing).
 */
export function planCornersEN(plan: FieldPlan, t: FieldTemplate): [V2, V2, V2, V2] {
  const u = unitFromBearing(plan.bearing);
  const n = rightOf(u);
  const hl = t.length / 2;
  const hw = t.width / 2;
  const p = (x: number, y: number): V2 => [x * u[0] + y * n[0], x * u[1] + y * n[1]];
  return [p(-hl, -hw), p(hl, -hw), p(hl, hw), p(-hl, hw)];
}

/** Corners of a plan as latitude/longitude (same order as {@link planCornersEN}). */
export function planCorners(plan: FieldPlan, t: FieldTemplate): LatLon[] {
  const f = new LocalFrame(plan.center.lat, plan.center.lon);
  return planCornersEN(plan, t).map(([e, n]) => f.toLatLon(e, n));
}

/**
 * Field coordinates (x along A→B, y into the field) to latitude/longitude for
 * a labeled plan.
 */
export function startToLatLon(s: PlanStart, fx: number, fy: number): LatLon {
  const f = new LocalFrame(s.cornerA.lat, s.cornerA.lon);
  const u = unitFromBearing(s.bearing);
  const r = rightOf(u);
  const n: V2 = s.side === 'right' ? r : [-r[0], -r[1]];
  return f.toLatLon(fx * u[0] + fy * n[0], fx * u[1] + fy * n[1]);
}

/**
 * Label a plan starting from corner `i` (0–3, see {@link planCornersEN}).
 * The field is symmetric end to end and side to side, so every corner can be A.
 */
export function planStart(plan: FieldPlan, t: FieldTemplate, i: number): PlanStart {
  const corners = planCorners(plan, t);
  const b = ((plan.bearing % 360) + 360) % 360;
  const back = (b + 180) % 360;
  switch (((i % 4) + 4) % 4) {
    case 0:
      return { cornerA: corners[0], bearing: b, side: 'right' };
    case 1:
      return { cornerA: corners[1], bearing: back, side: 'left' };
    case 2:
      return { cornerA: corners[2], bearing: back, side: 'right' };
    default:
      return { cornerA: corners[3], bearing: b, side: 'left' };
  }
}

/** The labeling that starts at the corner nearest to `you` (east/north around the plan center). */
export function nearestStartIndex(plan: FieldPlan, t: FieldTemplate, youEN: V2): number {
  const corners = planCornersEN(plan, t);
  let best = 0;
  let bestD = Infinity;
  corners.forEach((c, i) => {
    const d = Math.hypot(c[0] - youEN[0], c[1] - youEN[1]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** The plan a labeled start describes (inverse of {@link planStart}). */
export function planFromStart(s: PlanStart, t: FieldTemplate): FieldPlan {
  return { center: startToLatLon(s, t.length / 2, t.width / 2), bearing: s.bearing };
}

/** The plan matching where corners A and B actually ended up. */
export function planFromCorners(a: LatLon, b: LatLon, side: FieldSide, t: FieldTemplate): FieldPlan {
  const en = new LocalFrame(a.lat, a.lon).toEN(b.lat, b.lon);
  return planFromStart({ cornerA: a, bearing: bearingOf(en), side }, t);
}

/** Move a plan by east/north meters. */
export function shiftPlan(plan: FieldPlan, d: V2): FieldPlan {
  return { ...plan, center: new LocalFrame(plan.center.lat, plan.center.lon).toLatLon(d[0], d[1]) };
}

/** Smallest angle between two field directions, ignoring which end is which (0–90°). */
export function axisAngle(a: number, b: number): number {
  const d = (((a - b) % 180) + 180) % 180;
  return Math.min(d, 180 - d);
}

/** Compass word for a bearing (8 points). */
export function compass(deg: number): string {
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

// ---- sun ------------------------------------------------------------------

const D2R = Math.PI / 180;

/**
 * Sun azimuth (degrees clockwise from north) and altitude (degrees above the
 * horizon) at a time and place. NOAA's low-precision formulas: good to a
 * fraction of a degree, which is plenty for "which end faces the sun".
 */
export function sunPosition(when: Date, lat: number, lon: number): { azimuth: number; altitude: number } {
  const jd = when.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = (gmst * 15 + lon) * D2R;
  const ha = lst - ra;
  const phi = lat * D2R;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha));
  return { azimuth: ((az / D2R) % 360 + 360) % 360, altitude: alt / D2R };
}

export type SunNote = 'down' | 'down-field' | 'across' | 'high';

/**
 * How the sun sits relative to a planned field at a time. A low sun along the
 * long axis shines straight into one end zone, which is the case worth
 * warning about.
 */
export function sunNote(plan: FieldPlan, when: Date): { azimuth: number; altitude: number; note: SunNote } {
  const s = sunPosition(when, plan.center.lat, plan.center.lon);
  let note: SunNote;
  if (s.altitude <= 0) note = 'down';
  else if (s.altitude >= 35) note = 'high';
  else note = axisAngle(s.azimuth, plan.bearing) < 30 ? 'down-field' : 'across';
  return { ...s, note };
}
