/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bearingOf, LocalFrame } from '../geo';
import { axisAngle, planCorners } from '../plan';
import { buildReport } from '../report';
import { migrateSaved, savedView, shareText, toSavedField, toSavedPlan } from '../saved';
import type { SessionConfig } from '../session';
import { runSimulatedLayout } from '../sim/run';
import { TEMPLATES } from '../templates';

const usau = TEMPLATES.find((t) => t.id === 'usau')!;

describe('saved fields', () => {
  const cfg: SessionConfig = { template: usau, coneSet: 'standard', side: 'left', units: 'imperial' };
  const r = runSimulatedLayout(cfg, { seed: 21 }, {}, { maxTime: 3600 });
  const settings = { template: usau, coneSet: cfg.coneSet, units: cfg.units };
  const saved = toSavedField(r.snapshot, buildReport(r.snapshot, 'imperial'), settings, {
    id: 'x',
    name: 'Park',
    savedAt: new Date('2026-11-28T10:00:00Z'),
  })!;

  it('stores every placed cone', () => {
    assert.ok(saved);
    assert.equal(saved.status, 'done');
    assert.equal(saved.cones.length, r.snapshot.cones.filter((c) => c.state === 'placed').length);
    assert.equal(saved.savedAt, '2026-11-28T10:00:00.000Z');
  });

  it('rebuilds the same field-frame positions from lat/lon', () => {
    const view = savedView(saved)!;
    assert.ok(view);
    for (const c of view.cones) {
      const live = r.snapshot.cones.find((x) => x.spec.id === c.spec.id)!;
      assert.ok(c.estField && live.estField);
      assert.ok(Math.hypot(c.estField[0] - live.estField[0], c.estField[1] - live.estField[1]) < 0.01, c.spec.id);
    }
  });

  it('keeps a plan that matches where the field ended up', () => {
    const a = r.snapshot.cones.find((c) => c.spec.id === 'A')!;
    const b = r.snapshot.cones.find((c) => c.spec.id === 'B')!;
    const ab = bearingOf([b.estEN![0] - a.estEN![0], b.estEN![1] - a.estEN![1]]);
    assert.ok(axisAngle(saved.plan.bearing, ab) < 0.01);
    // One of the plan's corners is where A is.
    const f = new LocalFrame(a.latLon!.lat, a.latLon!.lon);
    const nearest = Math.min(...planCorners(saved.plan, usau).map((c) => Math.hypot(...f.toEN(c.lat, c.lon))));
    assert.ok(nearest < 0.01, `${nearest}`);
  });

  it('shares a readable description', () => {
    const text = shareText(saved);
    assert.match(text, /^Park\n/);
    assert.match(text, /maps\.google\.com\/\?q=-?\d+\.\d{6},-?\d+\.\d{6}/);
    assert.match(text, /Long sides run \w+–\w+ \(\d+°\)/);
  });

  it('saves plans without cones', () => {
    const p = toSavedPlan(saved.plan, settings, { id: 'p', name: 'Next week', savedAt: new Date() });
    assert.equal(p.status, 'planned');
    assert.equal(savedView(p), null);
    assert.match(shareText(p), /Planned with Cone Setter/);
  });

  it('refuses a layout without corners A and B', () => {
    const early = { ...r.snapshot, cones: r.snapshot.cones.map((c) => (c.spec.id === 'B' ? { ...c, state: 'todo' as const } : c)) };
    assert.equal(toSavedField(early, buildReport(early, 'imperial'), settings, { id: 'y', name: 'n', savedAt: new Date() }), null);
  });

  it('upgrades version 1 entries, keeping field 1', () => {
    const v1 = {
      version: 1,
      id: 'old',
      name: 'Old',
      savedAt: '2026-11-01T10:00:00.000Z',
      template: usau,
      coneSet: 'standard',
      side: 'left',
      units: 'imperial',
      fields: 2,
      gap: 5,
      cones: [...saved.cones, { id: '2A', lat: 0, lon: 0 }],
      grade: 'good',
      typicalExpected: 0.8,
    };
    const m = migrateSaved(v1)!;
    assert.equal(m.version, 2);
    assert.equal(m.status, 'done');
    assert.equal(m.cones.length, saved.cones.length);
    assert.ok(axisAngle(m.plan.bearing, saved.plan.bearing) < 0.01);
    assert.equal(migrateSaved({ version: 9 }), null);
  });
});
