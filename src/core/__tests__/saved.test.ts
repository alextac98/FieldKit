/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bearingOf } from '../geo';
import { buildReport } from '../report';
import { planFromSaved, savedView, shareText, toSavedField } from '../saved';
import type { SessionConfig } from '../session';
import { runSimulatedLayout } from '../sim/run';
import { TEMPLATES, YARD } from '../templates';

const usau = TEMPLATES.find((t) => t.id === 'usau')!;

describe('saved fields', () => {
  const cfg: SessionConfig = { template: usau, coneSet: 'standard', side: 'left', units: 'imperial', fields: 2, gap: 5 * YARD };
  const r = runSimulatedLayout(cfg, { seed: 21 }, {}, { maxTime: 3600 });
  const setup = { template: usau, coneSet: cfg.coneSet, side: cfg.side, units: cfg.units, fields: 2, gap: 5 * YARD };
  const saved = toSavedField(r.snapshot, buildReport(r.snapshot, 'imperial'), setup, {
    id: 'x',
    name: 'Park',
    savedAt: new Date('2026-11-28T10:00:00Z'),
  })!;

  it('stores every placed cone', () => {
    assert.ok(saved);
    assert.equal(saved.cones.length, r.snapshot.cones.filter((c) => c.state === 'placed').length);
    assert.equal(saved.savedAt, '2026-11-28T10:00:00.000Z');
  });

  it('rebuilds the same field-frame positions from lat/lon', () => {
    const view = savedView(saved);
    for (const c of view.cones) {
      const live = r.snapshot.cones.find((x) => x.spec.id === c.spec.id)!;
      assert.ok(c.estField && live.estField);
      assert.ok(Math.hypot(c.estField[0] - live.estField[0], c.estField[1] - live.estField[1]) < 0.01, c.spec.id);
    }
  });

  it('plans the next setup from A toward B', () => {
    const plan = planFromSaved(saved);
    const a = r.snapshot.cones.find((c) => c.spec.id === 'A')!.estEN!;
    const b = r.snapshot.cones.find((c) => c.spec.id === 'B')!.estEN!;
    assert.ok(Math.abs(plan.bearing - bearingOf([b[0] - a[0], b[1] - a[1]])) < 0.01);
  });

  it('shares a readable description', () => {
    const text = shareText(saved);
    assert.match(text, /^Park\n/);
    assert.match(text, /maps\.google\.com\/\?q=-?\d+\.\d{6},-?\d+\.\d{6}/);
    assert.match(text, /2 fields side by side, 5 yd apart/);
  });

  it('refuses a layout without corners A and B', () => {
    const early = { ...r.snapshot, cones: r.snapshot.cones.map((c) => (c.spec.id === 'B' ? { ...c, state: 'todo' as const } : c)) };
    assert.equal(toSavedField(early, buildReport(early, 'imperial'), setup, { id: 'y', name: 'n', savedAt: new Date() }), null);
  });
});
