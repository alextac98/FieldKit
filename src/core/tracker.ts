import { LocalFrame } from './geo';
import { DEFAULT_PARAMS, type FilterParams, LayoutFilter, velocityMeasurement } from './kalman';
import { DEFAULT_STATIONARY, StationaryDetector, type StationaryParams } from './stationary';
import type { LocationSample, MotionBatch, V2 } from './types';

type QueueItem =
  | { t: number; kind: 'loc'; s: LocationSample }
  | { t: number; kind: 'acc'; x: number; y: number; z: number }
  | { t: number; kind: 'gyro'; x: number; y: number; z: number }
  | { t: number; kind: 'cb'; fn: () => void };

/**
 * Feeds GPS + IMU samples into the layout filter in timestamp order.
 *
 * Samples are held for `lag` seconds before use, so a GPS fix that arrives a
 * little after the IMU samples around it is still processed in the right
 * order. Callbacks (cone placed, mark, …) are scheduled at the moment the user
 * tapped and run in the same ordered stream, so they see the filter exactly as
 * it was at that instant. Replaying a log produces identical results.
 */
export class Tracker {
  readonly params: FilterParams;
  readonly filter: LayoutFilter;
  readonly detector: StationaryDetector;
  readonly lag: number;
  private queue: QueueItem[] = [];
  local: LocalFrame | null = null;
  lastFix: LocationSample | null = null;
  fixCount = 0;
  stillFor = 0;
  lateSamples = 0;
  private nextZuptT = Number.NEGATIVE_INFINITY;
  private processedT = Number.NEGATIVE_INFINITY;
  readonly trail: V2[] = [];

  constructor(opts: { params?: Partial<FilterParams>; stationary?: Partial<StationaryParams>; lag?: number } = {}) {
    this.params = { ...DEFAULT_PARAMS, ...opts.params };
    this.filter = new LayoutFilter(this.params);
    this.detector = new StationaryDetector({ ...DEFAULT_STATIONARY, ...opts.stationary });
    this.lag = opts.lag ?? 1.2;
  }

  private enqueue(item: QueueItem): void {
    const q = this.queue;
    let i = q.length;
    while (i > 0 && q[i - 1].t > item.t) i--;
    q.splice(i, 0, item);
  }

  ingestLocation(s: LocationSample): void {
    this.enqueue({ t: s.t, kind: 'loc', s });
  }

  ingestMotion(b: MotionBatch): void {
    for (let i = 0; i + 3 < b.acc.length; i += 4)
      this.enqueue({ t: b.acc[i], kind: 'acc', x: b.acc[i + 1], y: b.acc[i + 2], z: b.acc[i + 3] });
    for (let i = 0; i + 3 < b.gyro.length; i += 4)
      this.enqueue({ t: b.gyro[i], kind: 'gyro', x: b.gyro[i + 1], y: b.gyro[i + 2], z: b.gyro[i + 3] });
  }

  /** Run `fn` when processing reaches time t (after predicting the filter to t). */
  schedule(t: number, fn: () => void): void {
    this.enqueue({ t, kind: 'cb', fn });
  }

  get pendingCallbacks(): number {
    let n = 0;
    for (const q of this.queue) if (q.kind === 'cb') n++;
    return n;
  }

  get imuAvailable(): boolean {
    return !Number.isNaN(this.detector.lastAccRms);
  }

  /** Process everything older than `now − lag`. Pass Infinity to flush. */
  advance(now: number): void {
    const cutoff = now === Number.POSITIVE_INFINITY ? now : now - this.lag;
    while (this.queue.length > 0 && this.queue[0].t <= cutoff) {
      const item = this.queue.shift() as QueueItem;
      if (item.t < this.processedT - 1e-9) this.lateSamples++;
      this.processedT = Math.max(this.processedT, item.t);
      switch (item.kind) {
        case 'loc':
          this.processLocation(item.s);
          break;
        case 'acc':
          this.detector.pushAcc(item.t, item.x, item.y, item.z);
          this.maybeZupt(item.t);
          break;
        case 'gyro':
          this.detector.pushGyro(item.t, item.x, item.y, item.z);
          break;
        case 'cb':
          if (this.filter.initialized) this.filter.predict(item.t);
          item.fn();
          break;
      }
    }
  }

  private maybeZupt(t: number): void {
    if (t < this.nextZuptT) return;
    this.nextZuptT = t + 0.2;
    this.stillFor = this.detector.evaluate(t);
    if (this.stillFor > 0 && this.filter.initialized && this.params.useZupt) {
      this.filter.predict(t);
      this.filter.zeroVelocity();
    }
  }

  private processLocation(s: LocationSample): void {
    if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon) || !(s.hAcc > 0)) return;
    this.lastFix = s;
    this.fixCount++;
    const p = this.params;
    if (!this.local) {
      if (s.hAcc > p.maxHAcc * 2) return;
      this.local = new LocalFrame(s.lat, s.lon);
    }
    const z = this.local.toEN(s.lat, s.lon);
    if (!this.filter.initialized) {
      if (s.hAcc <= p.maxHAcc) this.filter.init(s.t, z, s.hAcc);
      return;
    }
    this.filter.predict(s.t);
    this.filter.updatePosition(z, s.hAcc);
    if (p.useVelocity) {
      const v = velocityMeasurement(s, p);
      if (v) this.filter.updateVelocity(v.z, v.R);
    }
    this.trail.push(this.filter.position());
    if (this.trail.length > 40) this.trail.shift();
  }

  /** Live position, extrapolated from the last processed time to `now`. */
  positionAt(now: number): V2 | null {
    const f = this.filter;
    if (!f.initialized) return null;
    const p = f.position();
    const v = f.velocity();
    const dt = Math.min(2, Math.max(0, now - f.t));
    return [p[0] + v[0] * dt, p[1] + v[1] * dt];
  }
}
