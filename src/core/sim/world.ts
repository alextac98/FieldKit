import { bearingOf, LocalFrame } from '../geo';
import type { LocationSample, MotionBatch, V2 } from '../types';
import { Rng } from './rng';

/**
 * Error model for a simulated phone. These are assumptions, not measurements:
 * the simulator checks that the software behaves sensibly, it can't tell you
 * how accurate a real phone is. Phase 0 field logs do that.
 */
export interface SimParams {
  origin: { lat: number; lon: number };
  seed: number;
  /** Slowly wandering GPS position error: size (m) and correlation time (s). */
  biasSigma: number;
  biasTau: number;
  /** Fast GPS position noise, m. */
  whiteSigma: number;
  /** Accuracy the phone reports, m. */
  reportedHAcc: number;
  speedNoise: number;
  courseNoiseDeg: number;
  /** Delay between a fix's timestamp and its delivery, s. */
  gpsLatency: number;
  walkSpeed: number;
  accel: number;
  imuRate: number;
}

export const DEFAULT_SIM: SimParams = {
  origin: { lat: 37.4419, lon: -122.143 },
  seed: 1,
  biasSigma: 1.5,
  biasTau: 120,
  whiteSigma: 0.4,
  reportedHAcc: 3.5,
  speedNoise: 0.08,
  courseNoiseDeg: 5,
  gpsLatency: 0.3,
  walkSpeed: 1.35,
  accel: 1.2,
  imuRate: 50,
};

export type WalkGoal = { kind: 'stop' } | { kind: 'point'; p: V2 } | { kind: 'heading'; dir: V2 };

export class SimWorld {
  readonly params: SimParams;
  readonly local: LocalFrame;
  private rng: Rng;
  t = 1000;
  pos: V2 = [0, 0];
  vel: V2 = [0, 0];
  goal: WalkGoal = { kind: 'stop' };
  private bias: V2;
  private nextGps: number;
  private nextImu: number;
  private pending: LocationSample[] = [];
  /** Seconds the walker has been standing still. */
  stillFor = 0;

  constructor(params: Partial<SimParams> = {}) {
    this.params = { ...DEFAULT_SIM, ...params };
    this.local = new LocalFrame(this.params.origin.lat, this.params.origin.lon);
    this.rng = new Rng(this.params.seed);
    this.bias = [this.rng.gauss(this.params.biasSigma), this.rng.gauss(this.params.biasSigma)];
    this.nextGps = this.t + 0.5;
    this.nextImu = this.t;
  }

  get walking(): boolean {
    return Math.hypot(this.vel[0], this.vel[1]) > 0.15;
  }

  /** Advance the world by dt seconds; returns sensor data delivered in that time. */
  step(dt: number): { locations: LocationSample[]; motion: MotionBatch } {
    const p = this.params;
    const motion: MotionBatch = { acc: [], gyro: [] };
    const end = this.t + dt;
    const h = 1 / p.imuRate;
    while (this.nextImu <= end) {
      this.moveTo(this.nextImu);
      this.imuSample(motion);
      if (this.nextGps <= this.t) {
        this.gpsFix();
        this.nextGps += 1;
      }
      this.nextImu += h;
    }
    this.moveTo(end);
    const locations: LocationSample[] = [];
    while (this.pending.length > 0 && this.pending[0].t + p.gpsLatency <= this.t) {
      locations.push(this.pending.shift() as LocationSample);
    }
    return { locations, motion };
  }

  private moveTo(t: number): void {
    const dt = t - this.t;
    if (dt <= 0) return;
    const p = this.params;
    let desired: V2 = [0, 0];
    if (this.goal.kind === 'point') {
      const d: V2 = [this.goal.p[0] - this.pos[0], this.goal.p[1] - this.pos[1]];
      const dist = Math.hypot(d[0], d[1]);
      if (dist > 0.02) {
        const s = Math.min(p.walkSpeed, Math.sqrt(2 * p.accel * dist) * 0.9);
        desired = [(d[0] / dist) * s, (d[1] / dist) * s];
      }
    } else if (this.goal.kind === 'heading') {
      desired = [this.goal.dir[0] * p.walkSpeed, this.goal.dir[1] * p.walkSpeed];
    }
    const dv: V2 = [desired[0] - this.vel[0], desired[1] - this.vel[1]];
    const dvn = Math.hypot(dv[0], dv[1]);
    const maxDv = p.accel * 2 * dt;
    if (dvn > maxDv) {
      dv[0] *= maxDv / dvn;
      dv[1] *= maxDv / dvn;
    }
    this.vel = [this.vel[0] + dv[0], this.vel[1] + dv[1]];
    if (desired[0] === 0 && desired[1] === 0 && Math.hypot(this.vel[0], this.vel[1]) < 0.05) {
      this.vel = [0, 0];
    }
    this.pos = [this.pos[0] + this.vel[0] * dt, this.pos[1] + this.vel[1] * dt];
    this.stillFor = this.walking ? 0 : this.stillFor + dt;
    this.t = t;
  }

  private imuSample(out: MotionBatch): void {
    const r = this.rng;
    const t = this.t;
    if (this.walking) {
      const ph = 2 * Math.PI * 1.9 * t;
      out.acc.push(t, 0.8 * Math.sin(ph / 2) + r.gauss(0.4), 0.6 * Math.cos(ph) + r.gauss(0.4), 2.0 * Math.sin(ph) + r.gauss(0.4));
      out.gyro.push(t, 0.3 * Math.sin(ph / 2) + r.gauss(0.12), 0.2 * Math.cos(ph) + r.gauss(0.12), r.gauss(0.15));
    } else {
      out.acc.push(t, r.gauss(0.07), r.gauss(0.07), r.gauss(0.07));
      out.gyro.push(t, r.gauss(0.03), r.gauss(0.03), r.gauss(0.03));
    }
  }

  private gpsFix(): void {
    const p = this.params;
    const r = this.rng;
    const phi = Math.exp(-1 / p.biasTau);
    const q = p.biasSigma * Math.sqrt(1 - phi * phi);
    this.bias = [phi * this.bias[0] + r.gauss(q), phi * this.bias[1] + r.gauss(q)];
    const z: V2 = [
      this.pos[0] + this.bias[0] + r.gauss(p.whiteSigma),
      this.pos[1] + this.bias[1] + r.gauss(p.whiteSigma),
    ];
    const ll = this.local.toLatLon(z[0], z[1]);
    const trueSpeed = Math.hypot(this.vel[0], this.vel[1]);
    const speed = Math.max(0, trueSpeed + r.gauss(p.speedNoise));
    const course =
      trueSpeed > 0.3 ? (bearingOf(this.vel) + r.gauss(p.courseNoiseDeg / Math.max(trueSpeed, 0.5)) + 360) % 360 : -1;
    this.pending.push({
      t: this.t,
      lat: ll.lat,
      lon: ll.lon,
      alt: 10,
      hAcc: p.reportedHAcc * (1 + 0.1 * r.gauss()),
      speed,
      speedAcc: p.speedNoise * 1.5,
      course,
      courseAcc: course >= 0 ? (p.courseNoiseDeg / Math.max(trueSpeed, 0.5)) * 1.5 : null,
    });
  }
}
