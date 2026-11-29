/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { bearingOf, LocalFrame } from '../geo';
import {
  axisAngle,
  type FieldPlan,
  nearestStartIndex,
  planCorners,
  planCornersEN,
  planFromStart,
  planStart,
  shiftPlan,
  startToLatLon,
  sunNote,
  sunPosition,
} from '../plan';
import { buildReport } from '../report';
import { SessionEngine } from '../session';
import { runSimulatedLayout } from '../sim/run';
import { SimWorld } from '../sim/world';
import { TEMPLATES } from '../templates';
import type { V2 } from '../types';

const usau = TEMPLATES.find((t) => t.id === 'usau')!;
const origin = { lat: 37.4419, lon: -122.143 };
const here = new LocalFrame(origin.lat, origin.lon);

/** A plan whose corner `corner` sits `gap` m beyond the origin, outside the field. */
function planNear(bearing: number, corner: number, gap = 15): FieldPlan {
  const probe: FieldPlan = { center: origin, bearing };
  const c = planCornersEN(probe, usau)[corner];
  const r = Math.hypot(c[0], c[1]);
  const k = (r + gap) / r;
  // Move the plan so that origin = corner pushed outward by `gap`.
  return shiftPlan(probe, [-c[0] * k, -c[1] * k]);
}

describe('plan geometry', () => {
  const plan: FieldPlan = { center: origin, bearing: 30 };

  it('labels the same rectangle from every corner', () => {
    const corners = planCorners(plan, usau).map((c) => here.toEN(c.lat, c.lon));
    for (let i = 0; i < 4; i++) {
      const s = planStart(plan, usau, i);
      const mine = [
        [0, 0],
        [usau.length, 0],
        [usau.length, usau.width],
        [0, usau.width],
      ].map(([x, y]) => {
        const ll = startToLatLon(s, x, y);
        return here.toEN(ll.lat, ll.lon);
      });
      for (const p of mine) {
        const d = Math.min(...corners.map((c) => Math.hypot(c[0] - p[0], c[1] - p[1])));
        assert.ok(d < 0.01, `corner ${i}: off by ${d}`);
      }
      // And maps back to the same plan.
      const back = planFromStart(s, usau);
      assert.ok(Math.hypot(...here.toEN(back.center.lat, back.center.lon)) < 0.01);
      assert.ok(axisAngle(back.bearing, plan.bearing) < 1e-6);
    }
  });

  it('picks the nearest corner', () => {
    const corners = planCornersEN(plan, usau);
    for (let i = 0; i < 4; i++) {
      const p: V2 = [corners[i][0] * 1.1, corners[i][1] * 1.1];
      assert.equal(nearestStartIndex(plan, usau, p), i);
    }
  });

  it('knows where the sun is', () => {
    // Solar noon-ish in Palo Alto on the June solstice: high, roughly south.
    const noon = sunPosition(new Date('2026-06-21T20:10:00Z'), origin.lat, origin.lon);
    assert.ok(noon.altitude > 70 && noon.altitude < 80, `alt ${noon.altitude}`);
    assert.ok(Math.abs(noon.azimuth - 180) < 25, `az ${noon.azimuth}`);
    // Late afternoon in late November: low in the southwest.
    const eve = sunPosition(new Date('2026-11-28T23:30:00Z'), origin.lat, origin.lon);
    assert.ok(eve.altitude > 0 && eve.altitude < 15, `alt ${eve.altitude}`);
    assert.ok(eve.azimuth > 220 && eve.azimuth < 250, `az ${eve.azimuth}`);
    // A field pointing at that sun gets the warning; one across it doesn't.
    assert.equal(sunNote({ center: origin, bearing: eve.azimuth }, new Date('2026-11-28T23:30:00Z')).note, 'down-field');
    assert.equal(sunNote({ center: origin, bearing: eve.azimuth + 90 }, new Date('2026-11-28T23:30:00Z')).note, 'across');
    assert.equal(sunNote(plan, new Date('2026-11-29T10:00:00Z')).note, 'down');
  });
});

describe('setting up from a plan', () => {
  for (const [bearing, corner, seed] of [
    [120, 0, 1],
    [120, 2, 2],
    [75, 1, 3],
    [300, 3, 4],
  ] as const) {
    it(`bearing ${bearing}°, starting near corner ${corner}`, () => {
      const plan = planNear(bearing, corner);
      const r = runSimulatedLayout(
        { template: usau, coneSet: 'standard', side: 'right', units: 'imperial', plan },
        { seed, origin },
      );
      assert.ok(r.completed, 'did not finish');
      const start = planStart(plan, usau, corner);
      assert.equal(r.engine.fieldSide, start.side);

      // True positions (world frame) against the plan.
      const a = r.user.truth.get('A')!;
      const b = r.user.truth.get('B')!;
      const pa = here.toEN(start.cornerA.lat, start.cornerA.lon);
      const offA = Math.hypot(a[0] - pa[0], a[1] - pa[1]);
      // A lands within GPS error of the planned corner (sim bias σ 1.5 m per axis).
      assert.ok(offA < 8, `A is ${offA.toFixed(1)} m from the plan`);
      // The sideline follows the planned direction.
      const angle = Math.abs(((bearingOf([b[0] - a[0], b[1] - a[1]]) - start.bearing + 540) % 360) - 180);
      assert.ok(angle < 3, `A→B is ${angle.toFixed(1)}° off the plan`);
      // The engine reports the same comparison (its own estimate).
      const vs = r.snapshot.vsPlan!;
      assert.ok(vs && Math.abs(vs.angle) < 3, `vsPlan ${JSON.stringify(vs)}`);
      assert.notEqual(buildReport(r.snapshot, 'imperial').grade, 'incomplete');
      // Every cone lands near its planned spot.
      for (const spec of r.engine.cones) {
        const p = r.user.truth.get(spec.id);
        if (!p) continue;
        const ll = startToLatLon(start, spec.fx, spec.fy);
        const q = here.toEN(ll.lat, ll.lon);
        assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 10, spec.id);
      }
    });
  }

  it('a landmark shifts the plan by the map/GPS difference', () => {
    const plan = planNear(45, 0);
    const engine = new SessionEngine({ template: usau, coneSet: 'standard', side: 'right', units: 'imperial', plan });
    const world = new SimWorld({ seed: 9, origin });
    for (let i = 0; i < 100; i++) {
      const { locations, motion } = world.step(0.1);
      for (const l of locations) engine.ingestLocation(l);
      engine.ingestMotion(motion);
    }
    engine.advance(world.t);
    const before = engine.snapshot(world.t);
    assert.ok(before.start && before.guidance?.kind === 'anchor' && before.guidance.toStart);
    // "The landmark I'm standing on is 3 m east, 4 m north of where GPS puts me."
    const you = before.you!.en;
    const ll = engine.localFrame!.toLatLon(you[0] + 3, you[1] + 4);
    engine.act({ type: 'landmark', t: world.t, step: 0, lat: ll.lat, lon: ll.lon });
    engine.advance(Number.POSITIVE_INFINITY);
    const after = engine.snapshot(world.t);
    const sh = after.landmark!;
    assert.ok(Math.abs(sh[0] + 3) < 0.3 && Math.abs(sh[1] + 4) < 0.3, `shift ${sh}`);
    const f = new LocalFrame(before.start.cornerA.lat, before.start.cornerA.lon);
    const moved = f.toEN(after.start!.cornerA.lat, after.start!.cornerA.lon);
    assert.ok(Math.abs(moved[0] + 3) < 0.3 && Math.abs(moved[1] + 4) < 0.3, `moved ${moved}`);
    // Clearing it puts the plan back.
    engine.act({ type: 'landmark', t: world.t, step: 0, lat: null, lon: null });
    engine.advance(Number.POSITIVE_INFINITY);
    assert.equal(engine.snapshot(world.t).landmark, null);
  });

  it('without a plan, B still goes wherever you walk', () => {
    const r = runSimulatedLayout({ template: usau, coneSet: 'corners', side: 'left', units: 'imperial' }, { seed: 4 });
    assert.ok(r.completed);
    assert.equal(r.snapshot.vsPlan, null);
    assert.equal(r.snapshot.start, null);
  });
});
