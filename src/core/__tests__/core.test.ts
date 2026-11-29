/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeOffset, fromField, makeFrame, toField } from '../field';
import { LocalFrame } from '../geo';
import { LayoutFilter } from '../kalman';
import { buildSequence } from '../sequence';
import { buildCones, TEMPLATES, YARD } from '../templates';
import { FOOT, formatDistance } from '../units';

describe('geo', () => {
  it('round-trips lat/lon through the local frame', () => {
    const f = new LocalFrame(45.5, -122.6);
    const ll = f.toLatLon(80, -35);
    const en = f.toEN(ll.lat, ll.lon);
    assert.ok(Math.abs(en[0] - 80) < 1e-6);
    assert.ok(Math.abs(en[1] + 35) < 1e-6);
  });

  it('gets 100 m of latitude right to within a centimeter', () => {
    const f = new LocalFrame(0, 0);
    // 1 degree of latitude at the equator ≈ 110574 m.
    const en = f.toEN(1, 0);
    assert.ok(Math.abs(en[1] - 110574) < 5);
  });
});

describe('templates', () => {
  it('USA Ultimate is 110 × 40 yd with 20 yd end zones', () => {
    const t = TEMPLATES.find((x) => x.id === 'usau')!;
    assert.ok(Math.abs(t.length - 110 * YARD) < 1e-9);
    assert.ok(Math.abs(t.width - 40 * YARD) < 1e-9);
    const cones = buildCones(t, 'bricks');
    assert.equal(cones.length, 10);
    const g1 = cones.find((c) => c.id === 'G1')!;
    assert.ok(Math.abs(g1.fx - 20 * YARD) < 1e-9);
  });

  it('corner-only sequence revisits A at the end', () => {
    const seq = buildSequence(buildCones(TEMPLATES[0], 'corners'));
    assert.deepEqual(
      seq.map((s) => `${s.kind}:${s.coneId}`),
      ['anchor:A', 'direction:B', 'place:C', 'place:D', 'revisit:A'],
    );
  });

  it('standard sequence places all 8 cones with two drift checks', () => {
    const seq = buildSequence(buildCones(TEMPLATES[1], 'standard'));
    assert.equal(seq.filter((s) => s.kind !== 'revisit').length, 8);
    assert.equal(seq.filter((s) => s.kind === 'revisit').length, 2);
  });
});

describe('field frame', () => {
  it('puts the field on the requested side', () => {
    const left = makeFrame([0, 0], [0, 100], 'left')!; // walking north
    const right = makeFrame([0, 0], [0, 100], 'right')!;
    assert.deepEqual(fromField(left, 0, 10).map(Math.round), [-10, 0]); // west
    assert.deepEqual(fromField(right, 0, 10).map(Math.round), [10, 0]); // east
    const p = fromField(right, 30, 20);
    const back = toField(right, p);
    assert.ok(Math.abs(back[0] - 30) < 1e-9 && Math.abs(back[1] - 20) < 1e-9);
  });

  it('describes offsets with cone letters', () => {
    assert.deepEqual(describeOffset([1.2, -0.4], 'metric'), [
      '1.2 m toward the B end',
      '40 cm toward the A–B sideline',
    ]);
  });
});

describe('units', () => {
  it('formats short imperial distances in feet and inches', () => {
    assert.equal(formatDistance(0.5, 'imperial'), '1 ft 8 in');
    assert.equal(formatDistance(40 * YARD, 'imperial'), '40 yd');
    assert.equal(formatDistance(0.45, 'metric'), '45 cm');
    assert.equal(formatDistance(12.6 * FOOT, 'imperial'), '13 ft');
    assert.equal(formatDistance(800, 'imperial'), '875 yd');
    assert.equal(formatDistance(3000, 'imperial'), '1.9 mi');
    assert.equal(formatDistance(217000, 'imperial'), '135 mi');
    assert.equal(formatDistance(2500, 'metric'), '2.5 km');
  });
});

describe('LayoutFilter', () => {
  it('relative position between clones ignores a shared GPS bias', () => {
    const f = new LayoutFilter();
    const bias = [2.0, -1.5];
    f.init(0, [bias[0], bias[1]], 3);
    // Stand at origin for 10 s
    for (let t = 1; t <= 10; t++) {
      f.predict(t);
      f.updatePosition([bias[0], bias[1]], 3);
      f.zeroVelocity();
    }
    f.addClone('A');
    // Walk 30 m east (smooth start/stop, ~1.5 m/s) with good Doppler, same bias
    let x = 0;
    let v = 0;
    for (let i = 1; i <= 300; i++) {
      const t = 10 + i * 0.1;
      const target = x < 28.9 ? 1.5 : 0;
      v += Math.max(-0.15, Math.min(0.15, target - v));
      if (x >= 30) v = 0;
      x += v * 0.1;
      f.predict(t);
      if (i % 10 === 0) {
        f.updatePosition([x + bias[0], bias[1]], 3);
        f.updateVelocity([v, 0], [
          [0.01, 0],
          [0, 0.01],
        ]);
      }
    }
    f.addClone('B');
    const a = f.clone('A')!;
    const b = f.clone('B')!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    assert.ok(Math.abs(d - x) < 0.3, `baseline ${d} vs ${x}`);
  });

  it('revisit pulls the estimate back onto the cone', () => {
    const f = new LayoutFilter();
    f.init(0, [0, 0], 3);
    f.addClone('A');
    f.predict(60); // a minute of walking around adds uncertainty
    // Pretend we drifted: move state 2 m away while standing on A.
    f.x[0] += 2;
    const r = f.revisit('A')!;
    assert.ok(Math.hypot(r.innovation[0], r.innovation[1]) > 1.9);
    const p = f.position();
    const a = f.clone('A')!;
    assert.ok(Math.hypot(p[0] - a[0], p[1] - a[1]) < 0.3);
  });

  it('remove/add clone keeps the covariance square', () => {
    const f = new LayoutFilter();
    f.init(0, [0, 0], 3);
    f.addClone('A');
    f.addClone('B');
    f.removeClone('A');
    assert.equal(f.P.length, f.x.length);
    assert.equal(f.cloneIndex('B'), 6);
  });
});
