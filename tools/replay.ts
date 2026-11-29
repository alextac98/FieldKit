/// <reference types="node" />
/**
 * Replay a sensor log recorded by the app (or the simulator) through the
 * layout engine and print accuracy numbers.
 *
 *   npm run replay -- <log.jsonl> [--truth truth.json] [--param key=value ...]
 *   npm run replay -- --simulate [--seed N] [--out sim.jsonl]
 *
 * Layout logs: prints the field report (estimated errors, side lengths,
 * drift checks). Sensor-test logs with marks: prints each mark's position.
 * With --truth, marks (or cones) are fitted to surveyed positions and the
 * leftover shape error is printed for the filter and for plain GPS averaging.
 *
 * truth.json: { "points": { "P1": [0, 0], "P2": [58.5, 0], ... } }  (meters, any local frame)
 */
import { readFileSync, writeFileSync } from 'node:fs';

import type { FilterParams } from '../src/core/kalman';
import { parseLog } from '../src/core/log';
import { analyzeMarks, fitToTruth, replaySession } from '../src/core/replay';
import { runSimulatedLayout } from '../src/core/sim/run';
import { TEMPLATES } from '../src/core/templates';
import type { V2 } from '../src/core/types';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const params: Partial<FilterParams> = {};
args.forEach((a, i) => {
  if (a === '--param') {
    const [k, v] = args[i + 1].split('=');
    (params as Record<string, number | boolean>)[k] = v === 'true' ? true : v === 'false' ? false : Number(v);
  }
});

const f2 = (x: number | null | undefined) => (x == null ? '   —' : x.toFixed(2).padStart(6));

if (flag('--simulate')) {
  const lines: string[] = [];
  const seed = Number(opt('--seed') ?? 1);
  const r = runSimulatedLayout(
    { template: TEMPLATES[0], coneSet: 'standard', side: 'right', units: 'imperial' },
    { seed },
    {},
    { record: lines },
  );
  const out = opt('--out') ?? `sim-${seed}.jsonl`;
  writeFileSync(out, lines.join('\n') + '\n');
  console.log(`wrote ${out} (${lines.length} lines, ${(r.elapsed / 60).toFixed(1)} min simulated)`);
  console.log('true errors (m):', [...r.trueErrors].map(([k, v]) => `${k} ${Math.hypot(...v).toFixed(2)}`).join(', '));
  process.exit(0);
}

const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--param' && args[i - 1] !== '--truth');
if (!file) {
  console.error('usage: npm run replay -- <log.jsonl> [--truth truth.json] [--param key=value]');
  process.exit(1);
}
const log = parseLog(readFileSync(file, 'utf8'));
const truthPath = opt('--truth');
const truth: Record<string, V2> | null = truthPath ? JSON.parse(readFileSync(truthPath, 'utf8')).points : null;

// ---- summary ----
const locs = log.locations;
const dur = locs.length > 1 ? locs[locs.length - 1].t - locs[0].t : 0;
const imuN = log.motion.reduce((a, m) => a + m.acc.length / 4, 0);
const hAccs = locs.map((l) => l.hAcc).sort((a, b) => a - b);
console.log(`file:        ${file}`);
console.log(`device:      ${JSON.stringify(log.meta ?? {})}`);
console.log(`duration:    ${(dur / 60).toFixed(1)} min, ${locs.length} fixes (${(locs.length / Math.max(dur, 1)).toFixed(2)} Hz)`);
console.log(`accuracy:    median ${f2(hAccs[Math.floor(hAccs.length / 2)])} m reported`);
console.log(`imu:         ${(imuN / Math.max(dur, 1)).toFixed(0)} Hz accelerometer`);
const dual = log.status.some((s) => s.dualFrequency);
if (log.status.length) console.log(`gnss:        dual-frequency ${dual ? 'yes' : 'no'}, raw measurements ${log.rawGnssCount}`);
if (log.badLines) console.log(`warning:     ${log.badLines} unreadable lines`);
if (Object.keys(params).length) console.log(`params:      ${JSON.stringify(params)}`);
console.log('');

// ---- layout session ----
const session = replaySession(log, params);
if (session) {
  const { report } = session;
  console.log(`LAYOUT  grade: ${report.grade}   worst expected error: ${f2(report.worstExpected)} m`);
  console.log('cone   status    err_x   err_y   sigma');
  for (const c of report.cones)
    console.log(`${c.label.padEnd(6)} ${c.status.padEnd(8)} ${f2(c.error?.[0])}  ${f2(c.error?.[1])}  ${f2(c.sigma)}`);
  console.log('\nmeasurement   expected  measured');
  for (const m of report.measurements) console.log(`${m.name.padEnd(12)} ${f2(m.expected)}    ${f2(m.measured)}`);
  console.log(`diagonal difference: ${f2(report.diagonalDifference)} m`);
  for (const c of report.closures) console.log(`drift check at ${c.coneId}: ${c.error.toFixed(2)} m`);
  if (truth) {
    const pts = session.snapshot.cones.filter((c) => c.estEN).map((c) => ({ label: c.spec.id, p: c.estEN as V2 }));
    const fit = fitToTruth(pts, truth);
    if (fit) {
      console.log(`\nvs truth (shape only): rms ${fit.rms.toFixed(2)} m, max ${fit.max.toFixed(2)} m`);
      for (const r of fit.residuals) console.log(`  ${r.label.padEnd(6)} ${r.error.toFixed(2)} m`);
    }
  }
}

// ---- marks (sensor test) ----
const { marks } = analyzeMarks(log, params);
if (marks.length) {
  console.log(`\nMARKS (${marks.length})`);
  console.log('label        t      est_e    est_n   raw_e    raw_n   fixes');
  const t0 = locs[0]?.t ?? 0;
  for (const m of marks)
    console.log(
      `${m.label.padEnd(8)} ${(m.t - t0).toFixed(0).padStart(5)}  ${f2(m.est[0])}  ${f2(m.est[1])}  ${f2(m.rawAvg?.[0])}  ${f2(m.rawAvg?.[1])}  ${m.rawCount}`,
    );
  if (truth) {
    // A mark label may repeat (revisiting a point); fit each visit separately.
    const fitOf = (pts: { label: string; p: V2 }[]) => fitToTruth(pts, truth);
    const filt = fitOf(marks.map((m) => ({ label: m.label, p: m.est })));
    const raw = fitOf(marks.filter((m) => m.rawAvg).map((m) => ({ label: m.label, p: m.rawAvg as V2 })));
    if (filt) console.log(`\nfilter vs truth: rms ${filt.rms.toFixed(2)} m, max ${filt.max.toFixed(2)} m`);
    if (raw) console.log(`raw GPS vs truth: rms ${raw.rms.toFixed(2)} m, max ${raw.max.toFixed(2)} m`);
  }
}
