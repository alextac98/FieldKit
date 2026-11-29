/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { adjustPlan, buildReport, rigidFit } from '../report';
import { fitToTruth } from '../replay';
import { buildSequence } from '../sequence';
import type { SessionConfig } from '../session';
import { runSimulatedLayout } from '../sim/run';
import { buildCones, coneId, type ConeSet, TEMPLATES, YARD } from '../templates';
import type { V2 } from '../types';

const usau = TEMPLATES.find((t) => t.id === 'usau')!;

describe('multiple fields', () => {
  it('builds cones for each field, offset by width + gap', () => {
    const cones = buildCones(usau, 'bricks', { fields: 3, gap: 5 * YARD });
    assert.equal(cones.length, 30);
    assert.equal(new Set(cones.map((c) => c.id)).size, 30);
    const a3 = cones.find((c) => c.id === '3A')!;
    assert.equal(a3.field, 3);
    assert.ok(Math.abs(a3.fy - 2 * (usau.width + 5 * YARD)) < 1e-9);
    assert.equal(coneId('G1', 1), 'G1');
    assert.equal(coneId('G1', 2), '2G1');
  });

  for (const set of ['corners', 'standard', 'bricks'] as ConeSet[]) {
    it(`walks every cone once and only revisits placed ones (${set})`, () => {
      const cones = buildCones(usau, set, { fields: 4, gap: 5 });
      const steps = buildSequence(cones);
      const placed = new Set<string>();
      for (const s of steps) {
        if (s.kind === 'revisit') {
          assert.ok(placed.has(s.coneId), `revisit of ${s.coneId} before it was placed`);
        } else {
          assert.ok(!placed.has(s.coneId), `${s.coneId} placed twice`);
          placed.add(s.coneId);
        }
      }
      assert.equal(placed.size, cones.length);
      // Every extra field's loop includes a drift check against the previous field.
      const fieldOf = (id: string) => cones.find((c) => c.id === id)!.field;
      for (let k = 2; k <= 4; k++) {
        const start = steps.findIndex((s) => s.kind === 'place' && fieldOf(s.coneId) === k);
        const next = steps.findIndex((s) => s.kind === 'place' && fieldOf(s.coneId) === k + 1);
        const loop = steps.slice(start - 1, next < 0 ? undefined : next);
        assert.ok(loop.some((s) => s.kind === 'revisit' && fieldOf(s.coneId) === k - 1), `no drift check for field ${k}`);
      }
    });
  }

  it('rigid fit recovers a rotation + shift exactly', () => {
    const from: V2[] = [[0, 0], [100, 0], [100, 37], [0, 37]];
    const th = 0.01;
    const to: V2[] = from.map(([x, y]) => [3 + Math.cos(th) * x - Math.sin(th) * y, -2 + Math.sin(th) * x + Math.cos(th) * y]);
    const fit = rigidFit(from, to);
    from.forEach((p, i) => {
      const q = fit(p);
      assert.ok(Math.hypot(q[0] - to[i][0], q[1] - to[i][1]) < 1e-9);
    });
  });

  it('lays out three fields whose shapes are as good as a single field', () => {
    const cfg: SessionConfig = { template: usau, coneSet: 'standard', side: 'left', units: 'imperial', fields: 3, gap: 5 * YARD };
    const shape: number[] = [];
    for (const seed of [11, 12, 13]) {
      const r = runSimulatedLayout(cfg, { seed }, {}, { autoAdjust: true, maxTime: 5400 });
      assert.ok(r.completed, `seed ${seed} did not finish`);
      const report = buildReport(r.snapshot, 'imperial');
      assert.equal(report.fields.length, 3);
      assert.notEqual(report.grade, 'incomplete');
      for (let k = 1; k <= 3; k++) {
        const pts = r.engine.cones
          .filter((c) => c.field === k && r.trueErrors.has(c.id))
          .map((c) => {
            const e = r.trueErrors.get(c.id)!;
            return { label: c.id, p: [c.fx + e[0], c.fy + e[1]] as V2 };
          });
        const truth = Object.fromEntries(r.engine.cones.filter((c) => c.field === k).map((c) => [c.id, [c.fx, c.fy] as V2]));
        shape.push(fitToTruth(pts, truth)!.rms);
      }
    }
    const mean = shape.reduce((a, b) => a + b, 0) / shape.length;
    assert.ok(mean < 1.4, `mean per-field shape error ${mean.toFixed(2)} m`);
  });

  it('adjust actions carry the report targets', () => {
    const plan = adjustPlan([{ coneId: '2C', target: [1, 2], move: [0, 0], distance: 1, directions: [] }]);
    assert.deepEqual(plan, { coneIds: ['2C'], targets: { '2C': [1, 2] } });
  });
});
