import { fromField, makeFrame, toField } from './field';
import { LocalFrame } from './geo';
import { compass, type FieldPlan, type LatLon, planFromCorners } from './plan';
import type { Grade, LayoutReport } from './report';
import type { ConeView, Snapshot } from './session';
import { buildCones, type ConeSet, type ConeSpec, type FieldTemplate } from './templates';
import type { FieldSide, UnitSystem } from './types';
import { formatDimension } from './units';

export type { LatLon };

/**
 * A field kept on the phone: either a plan made on the map ("planned") or a
 * finished layout ("done"). Both carry a plan, so either can be opened in the
 * planner and set up (again). For a finished layout the plan is where the
 * cones actually ended up.
 */
export interface SavedField {
  version: 2;
  id: string;
  name: string;
  /** ISO time it was first saved. */
  savedAt: string;
  status: 'planned' | 'done';
  template: FieldTemplate;
  coneSet: ConeSet;
  units: UnitSystem;
  plan: FieldPlan;
  /** Finished layouts: which side of A→B the field was on. */
  side: FieldSide | null;
  /** Finished layouts: estimated positions of the cones that were placed. */
  cones: { id: string; lat: number; lon: number }[];
  grade: Grade | null;
  typicalExpected: number | null;
}

export interface FieldSettings {
  template: FieldTemplate;
  coneSet: ConeSet;
  units: UnitSystem;
}

/** Build a saved field from a finished session. Null if A or B is missing. */
export function toSavedField(
  snap: Snapshot,
  report: LayoutReport,
  settings: FieldSettings,
  opts: { id: string; name: string; savedAt: Date },
): SavedField | null {
  const cones = snap.cones
    .filter((c) => c.state === 'placed' && c.latLon)
    .map((c) => ({ id: c.spec.id, lat: c.latLon!.lat, lon: c.latLon!.lon }));
  const a = cones.find((c) => c.id === 'A');
  const b = cones.find((c) => c.id === 'B');
  if (!a || !b) return null;
  return {
    version: 2,
    id: opts.id,
    name: opts.name,
    savedAt: opts.savedAt.toISOString(),
    status: 'done',
    template: settings.template,
    coneSet: settings.coneSet,
    units: settings.units,
    plan: planFromCorners(a, b, snap.side, settings.template),
    side: snap.side,
    cones,
    grade: report.grade,
    typicalExpected: report.typicalExpected,
  };
}

/** A plan made on the map, not set up yet. */
export function toSavedPlan(
  plan: FieldPlan,
  settings: FieldSettings,
  opts: { id: string; name: string; savedAt: Date },
): SavedField {
  return {
    version: 2,
    id: opts.id,
    name: opts.name,
    savedAt: opts.savedAt.toISOString(),
    status: 'planned',
    template: settings.template,
    coneSet: settings.coneSet,
    units: settings.units,
    plan,
    side: null,
    cones: [],
    grade: null,
    typicalExpected: null,
  };
}

/**
 * Read a stored entry, upgrading older versions. Version 1 could hold several
 * fields side by side; only field 1 (plain cone letters) is kept.
 */
export function migrateSaved(raw: unknown): SavedField | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.version === 2) return o as unknown as SavedField;
  if (o.version !== 1) return null;
  const cones = ((o.cones as SavedField['cones']) ?? []).filter((c) => /^[A-Z]/.test(c.id));
  const a = cones.find((c) => c.id === 'A');
  const b = cones.find((c) => c.id === 'B');
  const template = o.template as FieldTemplate;
  const side = o.side as FieldSide;
  if (!a || !b || !template) return null;
  return {
    version: 2,
    id: String(o.id),
    name: String(o.name),
    savedAt: String(o.savedAt),
    status: 'done',
    template,
    coneSet: o.coneSet as ConeSet,
    units: o.units as UnitSystem,
    plan: planFromCorners(a, b, side, template),
    side,
    cones,
    grade: (o.grade as Grade) ?? null,
    typicalExpected: (o.typicalExpected as number | null) ?? null,
  };
}

export type SavedConeView = Pick<ConeView, 'spec' | 'state' | 'estField' | 'latLon' | 'targetLatLon'>;

/** Cones of a finished field in the shape the diagram and map draw. Null for plans. */
export function savedView(s: SavedField): { cones: SavedConeView[] } | null {
  const pos = new Map(s.cones.map((c) => [c.id, c]));
  const a = pos.get('A');
  const b = pos.get('B');
  if (!a || !b || !s.side) return null;
  const specs = buildCones(s.template, s.coneSet);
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

/** A default name like "USA Ultimate · Sat, Nov 28". */
export function defaultFieldName(template: FieldTemplate, when: Date): string {
  const day = when.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return `${template.name} · ${day}`;
}

/**
 * Plain-text description for sharing: where the field's center is, which way
 * it runs, and its size. Enough for someone else to find it.
 */
export function shareText(s: SavedField): string {
  const dim = (m: number) => formatDimension(m, s.units);
  const t = s.template;
  const lat = s.plan.center.lat.toFixed(6);
  const lon = s.plan.center.lon.toFixed(6);
  const b = ((s.plan.bearing % 180) + 180) % 180;
  const lines = [
    s.name,
    `${t.name}: ${dim(t.length)} × ${dim(t.width)}${t.endZone > 0 ? `, end zones ${dim(t.endZone)}` : ''}`,
    `Middle of the field: https://maps.google.com/?q=${lat},${lon}`,
    `Long sides run ${compass(b)}–${compass(b + 180)} (${Math.round(b)}°).`,
    s.status === 'planned' ? 'Planned with Cone Setter.' : 'Set up with Cone Setter.',
  ];
  return lines.join('\n');
}
