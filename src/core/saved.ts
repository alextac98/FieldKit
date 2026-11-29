import { fromField, makeFrame, toField } from './field';
import { bearingOf, LocalFrame } from './geo';
import type { Grade, LayoutReport } from './report';
import type { ConeView, Snapshot } from './session';
import { buildCones, type ConeSet, type ConeSpec, type FieldTemplate } from './templates';
import type { FieldSide, UnitSystem } from './types';
import { formatDimension } from './units';

export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * A finished layout, kept on the phone so the group can set up in the same
 * spot next time. Only where the cones ended up is stored; everything else
 * is rebuilt from the template.
 */
export interface SavedField {
  version: 1;
  id: string;
  name: string;
  /** ISO time the layout was saved. */
  savedAt: string;
  template: FieldTemplate;
  coneSet: ConeSet;
  side: FieldSide;
  units: UnitSystem;
  fields: number;
  gap: number;
  /** Estimated positions of the cones that were placed. */
  cones: { id: string; lat: number; lon: number }[];
  grade: Grade;
  typicalExpected: number | null;
}

export interface SessionSetup {
  template: FieldTemplate;
  coneSet: ConeSet;
  side: FieldSide;
  units: UnitSystem;
  fields: number;
  gap: number;
}

/** Build a saved field from a finished session. Null if A or B is missing. */
export function toSavedField(
  snap: Snapshot,
  report: LayoutReport,
  setup: SessionSetup,
  opts: { id: string; name: string; savedAt: Date },
): SavedField | null {
  const cones = snap.cones
    .filter((c) => c.state === 'placed' && c.latLon)
    .map((c) => ({ id: c.spec.id, lat: c.latLon!.lat, lon: c.latLon!.lon }));
  if (!cones.some((c) => c.id === 'A') || !cones.some((c) => c.id === 'B')) return null;
  return {
    version: 1,
    id: opts.id,
    name: opts.name,
    savedAt: opts.savedAt.toISOString(),
    template: setup.template,
    coneSet: setup.coneSet,
    side: setup.side,
    units: setup.units,
    fields: setup.fields,
    gap: setup.gap,
    cones,
    grade: report.grade,
    typicalExpected: report.typicalExpected,
  };
}

export type SavedConeView = Pick<ConeView, 'spec' | 'state' | 'estField' | 'latLon' | 'targetLatLon'>;

/** Cones of a saved field in the shape the diagram and map draw. */
export function savedView(s: SavedField): { cones: SavedConeView[] } {
  const specs = buildCones(s.template, s.coneSet, { fields: s.fields, gap: s.gap });
  const pos = new Map(s.cones.map((c) => [c.id, c]));
  const a = pos.get('A')!;
  const b = pos.get('B')!;
  const local = new LocalFrame(a.lat, a.lon);
  const frame = makeFrame([0, 0], local.toEN(b.lat, b.lon), s.side);
  return {
    cones: specs.map((spec: ConeSpec) => {
      const p = pos.get(spec.id);
      const en = p ? local.toEN(p.lat, p.lon) : null;
      const target = frame ? fromField(frame, spec.fx, spec.fy) : null;
      return {
        spec,
        state: p ? 'placed' : 'skipped',
        estField: frame && en ? toField(frame, en) : null,
        latLon: p ? { lat: p.lat, lon: p.lon } : null,
        targetLatLon: target ? local.toLatLon(target[0], target[1]) : null,
      };
    }),
  };
}

/** Plan for setting up again on the same spot: start at last time's A, aim at B. */
export function planFromSaved(s: SavedField): { cornerA: LatLon; bearing: number } {
  const a = s.cones.find((c) => c.id === 'A')!;
  const b = s.cones.find((c) => c.id === 'B')!;
  const en = new LocalFrame(a.lat, a.lon).toEN(b.lat, b.lon);
  return { cornerA: { lat: a.lat, lon: a.lon }, bearing: bearingOf(en) };
}

/** A default name like "USA Ultimate · Sat, Nov 28". */
export function defaultFieldName(template: FieldTemplate, fields: number, when: Date): string {
  const day = when.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${template.name}${fields > 1 ? ` ×${fields}` : ''} · ${day}`;
}

/**
 * Plain-text description for sharing: where corner A is, which way the
 * sideline runs, and the field size. Enough for someone else to find it.
 */
export function shareText(s: SavedField): string {
  const { cornerA, bearing } = planFromSaved(s);
  const dim = (m: number) => formatDimension(m, s.units);
  const t = s.template;
  const lat = cornerA.lat.toFixed(6);
  const lon = cornerA.lon.toFixed(6);
  const lines = [
    s.name,
    `${t.name}: ${dim(t.length)} × ${dim(t.width)}${t.endZone > 0 ? `, end zones ${dim(t.endZone)}` : ''}`,
    s.fields > 1 ? `${s.fields} fields side by side, ${dim(s.gap)} apart` : null,
    `Corner A: https://maps.google.com/?q=${lat},${lon}`,
    `Sideline A→B heads ${compass(bearing)} (${Math.round(bearing)}°), field on the ${s.side} when facing B.`,
    'Set up with Cone Setter.',
  ];
  return lines.filter((l): l is string => l != null).join('\n');
}

function compass(deg: number): string {
  const names = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}
