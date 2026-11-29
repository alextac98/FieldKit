import type { FilterParams } from './kalman';
import type { LogEvent, ParsedLog } from './log';
import { buildReport, type LayoutReport } from './report';
import { SessionEngine, type Snapshot } from './session';
import { Tracker } from './tracker';
import type { V2 } from './types';

function feed(target: { ingestLocation: Tracker['ingestLocation']; ingestMotion: Tracker['ingestMotion'] }, log: ParsedLog) {
  for (const l of log.locations) target.ingestLocation(l);
  for (const m of log.motion) target.ingestMotion(m);
}

/** Re-run a recorded layout session through the engine (optionally with different tuning). */
export function replaySession(
  log: ParsedLog,
  overrides: Partial<FilterParams> = {},
): { engine: SessionEngine; snapshot: Snapshot; report: LayoutReport } | null {
  const start = log.events.find((x) => x.e.type === 'session-start');
  if (!start || start.e.type !== 'session-start') return null;
  const cfg = start.e;
  const engine = new SessionEngine({
    template: cfg.template,
    coneSet: cfg.coneSet,
    side: cfg.side,
    units: cfg.units,
    fields: cfg.fields,
    gap: cfg.gap,
    anchorHoldSec: cfg.anchorHoldSec,
    lagSec: cfg.lagSec,
    params: { ...cfg.params, ...overrides },
  });
  feed(engine, log);
  for (const { e } of log.events) if (e.type === 'action') engine.act(e.action);
  engine.advance(Number.POSITIVE_INFINITY);
  const lastT = log.locations.length > 0 ? log.locations[log.locations.length - 1].t : 0;
  const snapshot = engine.snapshot(lastT);
  return { engine, snapshot, report: buildReport(snapshot, cfg.units) };
}

export interface MarkResult {
  id: string;
  label: string;
  t: number;
  /** Filter estimate at the mark, east/north m. */
  est: V2;
  /** Plain average of GPS fixes within ±window s of the mark, east/north m. */
  rawAvg: V2 | null;
  rawCount: number;
}

/** Estimate positions of every "mark" event in a sensor-test (Phase 0) log. */
export function analyzeMarks(
  log: ParsedLog,
  overrides: Partial<FilterParams> = {},
  window = 2,
): { marks: MarkResult[]; tracker: Tracker } {
  const tracker = new Tracker({ params: overrides });
  feed(tracker, log);
  const marks: MarkResult[] = [];
  const marksEv = log.events.filter((x): x is { t: number; e: Extract<LogEvent, { type: 'mark' }> } => x.e.type === 'mark');
  marksEv.forEach(({ t, e }, i) => {
    const id = `${e.label}#${i}`;
    tracker.schedule(t, () => {
      if (!tracker.filter.initialized) return;
      tracker.filter.addClone(id);
      marks.push({ id, label: e.label, t, est: [0, 0], rawAvg: null, rawCount: 0 });
    });
  });
  tracker.advance(Number.POSITIVE_INFINITY);
  // Read clones after the full run (so later information — e.g. revisits — is included).
  for (const m of marks) m.est = tracker.filter.clone(m.id) ?? m.est;
  const local = tracker.local;
  if (local) {
    for (const m of marks) {
      const near = log.locations.filter((l) => Math.abs(l.t - m.t) <= window);
      if (near.length === 0) continue;
      let e = 0;
      let n = 0;
      for (const l of near) {
        const p = local.toEN(l.lat, l.lon);
        e += p[0];
        n += p[1];
      }
      m.rawAvg = [e / near.length, n / near.length];
      m.rawCount = near.length;
    }
  }
  return { marks, tracker };
}

export interface FitResult {
  residuals: { label: string; error: number }[];
  rms: number;
  max: number;
}

/**
 * Best-fit rotation + translation (no scale) of estimated points onto
 * surveyed truth points, then the leftover error per point. Only shape
 * errors remain, which is exactly what matters for a field.
 */
export function fitToTruth(points: { label: string; p: V2 }[], truth: Record<string, V2>): FitResult | null {
  const pairs = points.filter((x) => truth[x.label]).map((x) => ({ label: x.label, a: x.p, b: truth[x.label] }));
  if (pairs.length < 2) return null;
  const ca: V2 = [0, 0];
  const cb: V2 = [0, 0];
  for (const { a, b } of pairs) {
    ca[0] += a[0] / pairs.length;
    ca[1] += a[1] / pairs.length;
    cb[0] += b[0] / pairs.length;
    cb[1] += b[1] / pairs.length;
  }
  let sxx = 0;
  let sxy = 0;
  for (const { a, b } of pairs) {
    const ax = a[0] - ca[0];
    const ay = a[1] - ca[1];
    const bx = b[0] - cb[0];
    const by = b[1] - cb[1];
    sxx += ax * bx + ay * by;
    sxy += ax * by - ay * bx;
  }
  const th = Math.atan2(sxy, sxx);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const residuals = pairs.map(({ label, a, b }) => {
    const ax = a[0] - ca[0];
    const ay = a[1] - ca[1];
    const px = c * ax - s * ay + cb[0];
    const py = s * ax + c * ay + cb[1];
    return { label, error: Math.hypot(px - b[0], py - b[1]) };
  });
  const rms = Math.sqrt(residuals.reduce((acc, r) => acc + r.error * r.error, 0) / residuals.length);
  return { residuals, rms, max: Math.max(...residuals.map((r) => r.error)) };
}
