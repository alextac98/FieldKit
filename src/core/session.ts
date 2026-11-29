import {
  type FieldFrame,
  fromField,
  makeFrame,
  offsetCov,
  relativeCov,
  sigmaOf,
  toField,
  vecToField,
} from './field';
import type { LocalFrame } from './geo';
import { DEFAULT_PARAMS, type FilterParams, LayoutFilter } from './kalman';
import { buildSequence, type Step } from './sequence';
import { DEFAULT_STATIONARY, type StationaryParams } from './stationary';
import { buildCones, type ConeSet, type ConeSpec, coneId, type FieldTemplate } from './templates';
import { Tracker } from './tracker';
import type { FieldSide, LocationSample, MotionBatch, UnitSystem, V2 } from './types';

export interface SessionConfig {
  template: FieldTemplate;
  coneSet: ConeSet;
  side: FieldSide;
  units: UnitSystem;
  /** Number of fields side by side (default 1). */
  fields?: number;
  /** Gap between neighboring fields, m (default 0). */
  gap?: number;
  params?: Partial<FilterParams>;
  stationary?: Partial<StationaryParams>;
  /** Seconds to stand still at corner A before it can be placed. */
  anchorHoldSec?: number;
  /** Processing delay that lets late GPS fixes arrive before we use them, s. */
  lagSec?: number;
}

/**
 * User actions. `step` is the step index the user was looking at when they
 * tapped; actions for a stale step are ignored (protects against double taps).
 */
export type Action =
  | { type: 'place'; t: number; step: number }
  | { type: 'revisit'; t: number; step: number }
  | { type: 'skip'; t: number; step: number }
  | { type: 'undo'; t: number; step: number }
  | {
      type: 'adjust';
      t: number;
      step: number;
      coneIds: string[];
      /** Where each cone should go, field coordinates (defaults to the template spot). */
      targets?: Record<string, V2>;
    }
  | { type: 'finish'; t: number; step: number };

export interface Closure {
  coneId: string;
  t: number;
  /** How far the estimate was from the cone when the user stood at it, m. */
  error: number;
}

export type ConeState = 'todo' | 'placed' | 'skipped';

export interface ConeView {
  spec: ConeSpec;
  state: ConeState;
  /** Estimated position of the placed cone, east/north m. */
  estEN: V2 | null;
  /** Estimated position in field coordinates (needs the A–B frame). */
  estField: V2 | null;
  /** Target position in east/north (needs the frame). */
  targetEN: V2 | null;
  latLon: { lat: number; lon: number } | null;
  targetLatLon: { lat: number; lon: number } | null;
  /** Estimated placement error in field axes (est − target). */
  error: V2 | null;
  /** 1-sigma uncertainty of that error, m. */
  sigma: number | null;
  /**
   * 1-sigma uncertainty relative to the cone's own field (its A and B
   * corners). Same as `sigma` on field 1; smaller on later fields, where
   * `sigma` also includes the A–B direction error times the distance.
   */
  shapeSigma: number | null;
}

export type Guidance =
  | {
      kind: 'anchor';
      coneId: string;
      ready: boolean;
      holdProgress: number;
      waitingFor: 'gps' | 'accuracy' | 'still' | null;
    }
  | {
      kind: 'direction';
      coneId: string;
      distance: number;
      remaining: number;
      sigma: number;
      /** Radius within which the spot counts as good enough, m. */
      tolerance: number;
      good: boolean;
      close: boolean;
    }
  | {
      kind: 'place' | 'revisit';
      coneId: string;
      offsetEN: V2;
      offsetField: V2 | null;
      distance: number;
      sigma: number;
      tolerance: number;
      good: boolean;
      close: boolean;
    };

export interface Snapshot {
  now: number;
  initialized: boolean;
  gps: { hAcc: number | null; age: number | null; fixes: number };
  stillFor: number;
  step: Step | null;
  stepIndex: number;
  stepCount: number;
  done: boolean;
  pendingActions: number;
  you: {
    en: V2;
    field: V2 | null;
    latLon: { lat: number; lon: number } | null;
    sigma: number;
    speed: number;
  } | null;
  trailField: V2[];
  trailEN: V2[];
  frame: FieldFrame | null;
  cones: ConeView[];
  guidance: Guidance | null;
  closures: Closure[];
  origin: { lat: number; lon: number } | null;
  canUndo: boolean;
  canSkip: boolean;
}

const CLOSE_RANGE = 3.0;

export class SessionEngine {
  readonly config: Required<Omit<SessionConfig, 'params' | 'stationary'>> & {
    params: FilterParams;
    stationary: StationaryParams;
  };
  readonly cones: ConeSpec[];
  readonly filter: LayoutFilter;
  readonly tracker: Tracker;
  private steps: Step[];
  private stepIdx = 0;
  private placedAt = new Map<string, number>();
  private skipped = new Set<string>();
  private closures: Closure[] = [];
  /** Every action that was applied, in order (for logs and tests). */
  readonly applied: Action[] = [];

  constructor(config: SessionConfig) {
    this.config = {
      template: config.template,
      coneSet: config.coneSet,
      side: config.side,
      units: config.units,
      fields: config.fields ?? 1,
      gap: config.gap ?? 0,
      anchorHoldSec: config.anchorHoldSec ?? 8,
      lagSec: config.lagSec ?? 1.2,
      params: { ...DEFAULT_PARAMS, ...config.params },
      stationary: { ...DEFAULT_STATIONARY, ...config.stationary },
    };
    this.cones = buildCones(config.template, config.coneSet, { fields: this.config.fields, gap: this.config.gap });
    this.steps = buildSequence(this.cones);
    this.tracker = new Tracker({
      params: this.config.params,
      stationary: this.config.stationary,
      lag: this.config.lagSec,
    });
    this.filter = this.tracker.filter;
  }

  // ---- input -------------------------------------------------------------

  ingestLocation(s: LocationSample): void {
    this.tracker.ingestLocation(s);
  }

  ingestMotion(b: MotionBatch): void {
    this.tracker.ingestMotion(b);
  }

  act(a: Action): void {
    this.tracker.schedule(a.t, () => this.processAction(a));
  }

  /** Process everything older than `now − lag`. Pass Infinity to flush. */
  advance(now: number): void {
    this.tracker.advance(now);
  }

  private processAction(a: Action): void {
    if (a.step !== this.stepIdx) return;
    const step = this.steps[this.stepIdx] as Step | undefined;
    switch (a.type) {
      case 'place': {
        if (!step || !this.filter.initialized) return;
        if (step.kind === 'revisit') return;
        this.filter.addClone(step.coneId);
        this.placedAt.set(step.coneId, a.t);
        this.skipped.delete(step.coneId);
        this.stepIdx++;
        break;
      }
      case 'revisit': {
        if (!step || step.kind !== 'revisit' || !this.filter.initialized) return;
        const r = this.filter.revisit(step.coneId);
        if (r) {
          this.closures.push({
            coneId: step.coneId,
            t: a.t,
            error: Math.hypot(r.innovation[0], r.innovation[1]),
          });
        }
        this.stepIdx++;
        break;
      }
      case 'skip': {
        if (!step || step.kind === 'anchor' || step.kind === 'direction') return;
        if (step.kind === 'place' && !step.adjust) this.skipped.add(step.coneId);
        this.stepIdx++;
        break;
      }
      case 'undo': {
        if (!this.canUndo()) return;
        const prev = this.steps[this.stepIdx - 1];
        if (this.placedAt.has(prev.coneId) && this.filter.hasClone(prev.coneId)) {
          this.filter.removeClone(prev.coneId);
          this.placedAt.delete(prev.coneId);
        }
        this.skipped.delete(prev.coneId);
        this.stepIdx--;
        break;
      }
      case 'adjust': {
        const ids = a.coneIds.filter((id) => id !== 'A' && this.placedAt.has(id));
        if (ids.length === 0) return;
        const extra: Step[] = ids.map((id) => {
          const target = a.targets?.[id];
          return target ? { kind: 'place', coneId: id, adjust: true, target } : { kind: 'place', coneId: id, adjust: true };
        });
        // Finish with a drift check at the nearest corner that stayed put.
        const lastSpec = this.cones.find((c) => c.id === ids[ids.length - 1]);
        const check = this.cones
          .filter((c) => c.kind === 'corner' && !ids.includes(c.id) && this.placedAt.has(c.id))
          .sort((p, q) => (lastSpec ? specDist(p, lastSpec) - specDist(q, lastSpec) : 0))[0];
        extra.push({ kind: 'revisit', coneId: check?.id ?? 'A' });
        this.steps.splice(this.stepIdx, 0, ...extra);
        break;
      }
      case 'finish':
        this.stepIdx = this.steps.length;
        break;
    }
    this.applied.push(a);
  }

  private canUndo(): boolean {
    if (this.stepIdx === 0) return false;
    const prev = this.steps[this.stepIdx - 1];
    if (prev.kind === 'anchor' || prev.kind === 'revisit' || prev.adjust) return false;
    // Undoing B would invalidate every later cone's frame; only allow when it was the last one.
    return true;
  }

  // ---- queries -----------------------------------------------------------

  get imuAvailable(): boolean {
    return this.tracker.imuAvailable;
  }

  get stepIndex(): number {
    return this.stepIdx;
  }

  get currentStep(): Step | null {
    return this.steps[this.stepIdx] ?? null;
  }

  get allSteps(): readonly Step[] {
    return this.steps;
  }

  get localFrame(): LocalFrame | null {
    return this.tracker.local;
  }

  frame(): FieldFrame | null {
    const a = this.filter.clone('A');
    const b = this.filter.clone('B');
    if (!a || !b) return null;
    return makeFrame(a, b, this.config.side);
  }

  private tolerance(sigma: number): number {
    return Math.min(1.5, Math.max(0.3, sigma));
  }

  snapshot(now: number): Snapshot {
    const f = this.filter;
    const tr = this.tracker;
    const init = f.initialized;
    const frame = this.frame();
    const step = this.currentStep;
    const POS = LayoutFilter.POS_INDEX;

    let you: Snapshot['you'] = null;
    if (init) {
      const v = f.velocity();
      const en = this.tracker.positionAt(now) as V2;
      const rel = f.hasClone('A') ? relativeCov(f, POS, 'A') : null;
      const sigma = rel
        ? sigmaOf(rel)
        : Math.sqrt(Math.max(f.P[0][0], f.P[1][1]));
      you = {
        en,
        field: frame ? toField(frame, en) : null,
        latLon: tr.local ? tr.local.toLatLon(en[0], en[1]) : null,
        sigma,
        speed: Math.hypot(v[0], v[1]),
      };
    }

    const cones: ConeView[] = this.cones.map((spec) => {
      const placed = f.hasClone(spec.id);
      const estEN = placed ? f.clone(spec.id) : null;
      const targetEN = frame ? fromField(frame, spec.fx, spec.fy) : null;
      const estField = frame && estEN ? toField(frame, estEN) : null;
      let error: V2 | null = null;
      let sigma: number | null = null;
      let shapeSigma: number | null = null;
      if (frame && estField) {
        error = [estField[0] - spec.fx, estField[1] - spec.fy];
        if (spec.id === 'A') sigma = 0;
        else sigma = sigmaOf(offsetCov(f, frame, spec.fx, spec.fy, f.cloneIndex(spec.id)));
        shapeSigma = spec.field === 1 ? sigma : this.fieldShapeSigma(spec) ?? sigma;
      }
      const local = this.tracker.local;
      const ll = (v: V2 | null) => (v && local ? local.toLatLon(v[0], v[1]) : null);
      return {
        spec,
        state: placed ? 'placed' : this.skipped.has(spec.id) ? 'skipped' : 'todo',
        estEN,
        estField,
        targetEN,
        latLon: ll(estEN),
        targetLatLon: ll(targetEN),
        error,
        sigma,
        shapeSigma,
      };
    });

    let guidance: Guidance | null = null;
    if (step && you) {
      const a = f.clone('A');
      if (step.kind === 'anchor') {
        guidance = this.anchorGuidance(step.coneId);
      } else if (step.kind === 'direction' && a) {
        const d: V2 = [you.en[0] - a[0], you.en[1] - a[1]];
        const r = Math.hypot(d[0], d[1]);
        const cov = relativeCov(f, POS, 'A');
        let sigma = you.sigma;
        if (cov && r > 0.5) {
          const ur = [d[0] / r, d[1] / r];
          sigma = Math.sqrt(
            Math.max(
              0,
              ur[0] * (cov[0][0] * ur[0] + cov[0][1] * ur[1]) + ur[1] * (cov[1][0] * ur[0] + cov[1][1] * ur[1]),
            ),
          );
        }
        const target = this.cones.find((c) => c.id === step.coneId);
        const L = target ? Math.hypot(target.fx, target.fy) : this.config.template.length;
        const remaining = L - r;
        guidance = {
          kind: 'direction',
          coneId: step.coneId,
          distance: r,
          remaining,
          sigma,
          tolerance: this.tolerance(sigma),
          good: Math.abs(remaining) < this.tolerance(sigma),
          close: Math.abs(remaining) < CLOSE_RANGE,
        };
      } else if (step.kind === 'place' && frame) {
        const spec = this.cones.find((c) => c.id === step.coneId) as ConeSpec;
        const [tx, ty] = step.target ?? [spec.fx, spec.fy];
        const target = fromField(frame, tx, ty);
        const off: V2 = [target[0] - you.en[0], target[1] - you.en[1]];
        const dist = Math.hypot(off[0], off[1]);
        const sigma = sigmaOf(offsetCov(f, frame, tx, ty, POS));
        guidance = {
          kind: 'place',
          coneId: step.coneId,
          offsetEN: off,
          offsetField: vecToField(frame, off),
          distance: dist,
          sigma,
          tolerance: this.tolerance(sigma),
          good: dist < this.tolerance(sigma),
          close: dist < CLOSE_RANGE,
        };
      } else if (step.kind === 'revisit') {
        const c = f.clone(step.coneId);
        if (c) {
          const off: V2 = [c[0] - you.en[0], c[1] - you.en[1]];
          const dist = Math.hypot(off[0], off[1]);
          const cov = relativeCov(f, POS, step.coneId);
          const sigma = cov ? sigmaOf(cov) : you.sigma;
          guidance = {
            kind: 'revisit',
            coneId: step.coneId,
            offsetEN: off,
            offsetField: frame ? vecToField(frame, off) : null,
            distance: dist,
            sigma,
            tolerance: this.tolerance(sigma),
            good: dist < this.tolerance(sigma),
            close: dist < CLOSE_RANGE,
          };
        }
      }
    } else if (step && step.kind === 'anchor') {
      guidance = this.anchorGuidance(step.coneId);
    }

    return {
      now,
      initialized: init,
      gps: {
        hAcc: tr.lastFix?.hAcc ?? null,
        age: tr.lastFix ? now - tr.lastFix.t : null,
        fixes: tr.fixCount,
      },
      stillFor: tr.stillFor,
      step,
      stepIndex: this.stepIdx,
      stepCount: this.steps.length,
      done: this.stepIdx >= this.steps.length,
      pendingActions: tr.pendingCallbacks,
      you,
      trailField: frame ? tr.trail.map((p) => toField(frame, p)) : [],
      trailEN: [...tr.trail],
      frame,
      cones,
      guidance,
      closures: [...this.closures],
      origin: tr.local ? { lat: tr.local.lat0, lon: tr.local.lon0 } : null,
      canUndo: this.canUndo(),
      canSkip: !!step && step.kind !== 'anchor' && step.kind !== 'direction',
    };
  }

  /** Uncertainty of a later field's cone relative to that field's own A–B line. */
  private fieldShapeSigma(spec: ConeSpec): number | null {
    const f = this.filter;
    const aId = coneId('A', spec.field);
    const bId = coneId('B', spec.field);
    if (spec.id === aId) return 0;
    const a = f.clone(aId);
    const b = f.clone(bId);
    const aSpec = this.cones.find((c) => c.id === aId);
    if (!a || !b || !aSpec) return null;
    const fk = makeFrame(a, b, this.config.side);
    if (!fk) return null;
    const cov = offsetCov(f, fk, spec.fx - aSpec.fx, spec.fy - aSpec.fy, f.cloneIndex(spec.id), { a: aId, b: bId });
    return sigmaOf(cov);
  }

  private anchorGuidance(coneId: string): Guidance {
    const hold = this.config.anchorHoldSec;
    let waitingFor: 'gps' | 'accuracy' | 'still' | null = null;
    const tr = this.tracker;
    if (!this.filter.initialized) waitingFor = tr.lastFix ? 'accuracy' : 'gps';
    else if (tr.lastFix && tr.lastFix.hAcc > 15) waitingFor = 'accuracy';
    // Without IMU data we can't detect standing still; don't block on it.
    else if (tr.imuAvailable && tr.stillFor < hold) waitingFor = 'still';
    return {
      kind: 'anchor',
      coneId,
      ready: waitingFor === null,
      holdProgress: tr.imuAvailable ? Math.min(1, tr.stillFor / hold) : 1,
      waitingFor,
    };
  }
}

function specDist(a: ConeSpec, b: ConeSpec): number {
  return Math.hypot(a.fx - b.fx, a.fy - b.fy);
}
