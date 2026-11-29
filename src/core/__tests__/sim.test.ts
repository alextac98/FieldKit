/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { RAW_GPS_PARAMS } from '../kalman';
import { buildReport } from '../report';
import type { SessionConfig } from '../session';
import { runSimulatedLayout } from '../sim/run';
import { TEMPLATES } from '../templates';
import { parseLog } from '../log';
import { fitToTruth, replaySession } from '../replay';

const usau = TEMPLATES.find((t) => t.id === 'usau')!;

function config(extra: Partial<SessionConfig> = {}): SessionConfig {
  return { template: usau, coneSet: 'standard', side: 'right', units: 'imperial', ...extra };
}

function rms(errors: Map<string, [number, number]>): number {
  const v = [...errors.values()].map(([x, y]) => x * x + y * y);
  return Math.sqrt(v.reduce((a, b) => a + b, 0) / v.length);
}

describe('simulated layout', () => {
  it('completes a full 8-cone layout', () => {
    const r = runSimulatedLayout(config(), { seed: 7 });
    assert.ok(r.completed, 'did not finish');
    const placed = r.snapshot.cones.filter((c) => c.state === 'placed').length;
    assert.equal(placed, 8);
    assert.equal(r.snapshot.closures.length, 2);
    assert.ok(r.elapsed < 15 * 60, `took ${r.elapsed}s`);
    const report = buildReport(r.snapshot, 'imperial');
    assert.notEqual(report.grade, 'incomplete');
  });

  it('works for every template and both sides', () => {
    for (const t of TEMPLATES) {
      for (const side of ['left', 'right'] as const) {
        const r = runSimulatedLayout(config({ template: t, side, coneSet: 'bricks' }), { seed: 3 }, {}, { autoAdjust: true });
        assert.ok(r.completed, `${t.id}/${side} did not finish`);
        const e = rms(r.trueErrors);
        assert.ok(e < 3, `${t.id}/${side} rms ${e.toFixed(2)}`);
      }
    }
  });

  it('beats trusting raw GPS fixes on true shape error (simulated phone)', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    let filt = 0;
    let raw = 0;
    for (const seed of seeds) {
      filt += rms(runSimulatedLayout(config(), { seed }).trueErrors);
      raw += rms(runSimulatedLayout(config({ params: RAW_GPS_PARAMS }), { seed }).trueErrors);
    }
    filt /= seeds.length;
    raw /= seeds.length;
    console.log(`  mean RMS true error — filter: ${filt.toFixed(2)} m, raw GPS: ${raw.toFixed(2)} m`);
    assert.ok(filt < raw * 0.8, `filter ${filt.toFixed(2)} vs raw ${raw.toFixed(2)}`);
  });

  it("filter's own uncertainty is roughly honest", () => {
    // Across runs, true errors should mostly fall inside ~3 sigma.
    let inside = 0;
    let total = 0;
    for (const seed of [11, 12, 13, 14, 15]) {
      const r = runSimulatedLayout(config(), { seed });
      for (const c of r.snapshot.cones) {
        const te = r.trueErrors.get(c.spec.id);
        if (!te || c.sigma == null || c.spec.id === 'A' || !c.error) continue;
        // true error vs the filter's own error estimate
        const resid = Math.hypot(te[0] - c.error[0], te[1] - c.error[1]);
        total++;
        if (resid < 3 * Math.max(c.sigma, 0.05)) inside++;
      }
    }
    assert.ok(inside / total > 0.8, `${inside}/${total} within 3σ`);
  });

  it('adjust pass re-places flagged cones', () => {
    const r = runSimulatedLayout(config(), { seed: 21, biasSigma: 3, biasTau: 40 });
    const report = buildReport(r.snapshot, 'imperial');
    if (report.adjustments.length === 0) return; // nothing flagged on this seed
    const e = r.engine;
    e.act({ type: 'adjust', t: r.snapshot.now, step: e.stepIndex, coneIds: report.adjustments.map((a) => a.coneId) });
    e.advance(Number.POSITIVE_INFINITY);
    assert.equal(e.currentStep?.kind, 'place');
    assert.equal(e.currentStep?.adjust, true);
  });
});

describe('logs', () => {
  it('replaying a recorded session reproduces the live result exactly', () => {
    const lines: string[] = [];
    const live = runSimulatedLayout(config(), { seed: 5 }, {}, { record: lines });
    const parsed = parseLog(lines.join('\n'));
    assert.equal(parsed.badLines, 0);
    const replay = replaySession(parsed)!;
    assert.ok(replay);
    for (const c of live.snapshot.cones) {
      const r = replay.snapshot.cones.find((x) => x.spec.id === c.spec.id)!;
      assert.equal(r.state, c.state);
      if (c.estEN) {
        assert.ok(Math.abs(c.estEN[0] - r.estEN![0]) < 1e-6 && Math.abs(c.estEN[1] - r.estEN![1]) < 1e-6, c.spec.id);
      }
    }
  });

  it('fits marks to surveyed truth (rotation/translation only)', () => {
    const truth: Record<string, [number, number]> = { P1: [0, 0], P2: [64, 0], P3: [64, 37], P4: [0, 37] };
    const th = 0.7;
    const pts = Object.entries(truth).map(([label, [x, y]]) => ({
      label,
      p: [Math.cos(th) * x - Math.sin(th) * y + 100, Math.sin(th) * x + Math.cos(th) * y - 20] as [number, number],
    }));
    pts[2].p[0] += 0.5;
    const fit = fitToTruth(pts, truth)!;
    assert.ok(fit.max < 0.5 && fit.max > 0.2, `max ${fit.max}`);
  });
});
