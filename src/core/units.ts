import { YARD } from './templates';
import type { UnitSystem } from './types';

const FOOT = 0.3048;
const INCH = 0.0254;

/** Format a distance for guidance. Long distances coarse, short ones fine. */
export function formatDistance(m: number, units: UnitSystem): string {
  const a = Math.abs(m);
  // Far away (e.g. still driving to the field): kilometers or miles.
  const MILE = 1609.344;
  if (units === 'metric' && a >= 1000) return `${a >= 10000 ? Math.round(a / 1000) : (a / 1000).toFixed(1)} km`;
  if (units === 'imperial' && a >= 1000 * YARD)
    return `${a >= 10 * MILE ? Math.round(a / MILE) : (a / MILE).toFixed(1)} mi`;
  if (units === 'metric') {
    if (a >= 10) return `${Math.round(a)} m`;
    if (a >= 1) return `${a.toFixed(1)} m`;
    return `${Math.round(a * 100)} cm`;
  }
  if (a >= 10 * YARD) return `${Math.round(a / YARD)} yd`;
  // Inches only matter up close; beyond ~6 ft round to whole feet.
  if (a >= 6 * FOOT) return `${Math.round(a / FOOT)} ft`;
  const totalIn = Math.round(a / INCH);
  const ft = Math.floor(totalIn / 12);
  const inch = totalIn % 12;
  if (ft === 0) return `${inch} in`;
  return inch === 0 ? `${ft} ft` : `${ft} ft ${inch} in`;
}

/** Format a field dimension (e.g. "40 yd" or "37 m"). */
export function formatDimension(m: number, units: UnitSystem): string {
  if (units === 'metric') return `${Number((m).toFixed(1))} m`;
  return `${Number((m / YARD).toFixed(1))} yd`;
}

export function toDisplayUnits(m: number, units: UnitSystem): number {
  return units === 'metric' ? m : m / YARD;
}

export function fromDisplayUnits(v: number, units: UnitSystem): number {
  return units === 'metric' ? v : v * YARD;
}

export function unitLabel(units: UnitSystem): string {
  return units === 'metric' ? 'm' : 'yd';
}

export { FOOT };
