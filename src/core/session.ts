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
import { bearingOf, type LocalFrame, unitFromBearing } from './geo';
import { DEFAULT_PARAMS, type FilterParams, LayoutFilter } from './kalman';
import { type FieldPlan, nearestStartIndex, planStart, type PlanStart, startToLatLon } from './plan';
import { buildSequence, type Step } from './sequence';
import { DEFAULT_STATIONARY, type StationaryParams } from './stationary';
import { buildCones, type ConeSet, type ConeSpec, type FieldTemplate } from './templates';
import { Tracker } from './tracker';
import type { FieldSide, LocationSample, MotionBatch, UnitSystem, V2 } from './types';

export interface SessionConfig {
  template: FieldTemplate;
  coneSet: ConeSet;
  /** Which side of A→B the field is on. With a plan, the plan decides instead. */
  side: FieldSide;
  units: UnitSystem;
  /**
   * Where the field was planned on the map. Corner A becomes the plan corner
   * nearest to where you stand, the field keeps the plan's direction, and B
   * gets a real target. Without a plan, B goes wherever you walk.
   */
  plan?: FieldPlan | null;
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
  | { type: 'finish'; t: number; step: number }
  /**
   * Before corner A: "I'm standing on this landmark", tapped on the map.
   * Shifts the plan by the difference between the map and GPS, which fixes
   * satellite-photo offsets. Null lat/lon clears it.
   */
  | { type: 'landmark'; t: number; step: number; lat: number | null; lon: number | null };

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
}

export type Guidance =
  | {
      kind: 'anchor';
      coneId: string;
      ready: boolean;
      holdProgress: number;
      waitingFor: 'gps' | 'accuracy' | 'still' | null;
      /** With a plan: how to get to the planned start corner. */
      toStart: { offsetEN: V2; distance: number } | null;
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
  /** The field frame from the placed A and B cones. */
  frame: FieldFrame | null;
  /**
   * Frame to draw with: `frame` once B is down; before that, with a plan,
   * the planned direction from the placed A.
   */
  viewFrame: FieldFrame | null;
  /** Which side of A→B the field is on (the plan can change it until A is placed). */
  side: FieldSide;
  /** With a plan: the labeled plan (nearest corner as A, shifted by any landmark). */
  start: PlanStart | null;
  /** Shift applied by a landmark, east/north m (null if none). */
  landmark: V2 | null;
  /** Once A and B are down: how the field compares with the plan. */
  vsPlan: { offset: number; angle: number } | null;
  cones: ConeView[];
  guidance: Guidance | null;
  closures: Closure[];
  origin: { lat: number; lon: number } | null;
  canUndo: boolean;
  canSkip: boolean;
}

const CLOSE_RANGE = 3.0;

export class SessionEngine {
  readonly config: Required<Omit<SessionConfig, 'params' | 'stationary' | 'plan'>> & {
    plan: FieldPlan | null;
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
  private side: FieldSide;
  /** Landmark correction to the plan, east/north m. */
  private shift: V2 | null = null;
  /** The plan's labeling, fixed when A is placed. */
  private locked: { start: PlanStart; aEN: V2; u: V2 } | null = null;
  /** Every action that was applied, in order (for logs and tests). */
  readonly applied: Action[] = [];

  constructor(config: SessionConfig) {
    this.config = {
      template: config.template,
      coneSet: config.coneSet,
      side: config.side,
      units: config.units,
      plan: config.plan ?? null,
      anchorHoldSec: config.anchorHoldSec ?? 8,
      lagSec: config.lagSec ?? 1.2,
      params: { ...DEFAULT_PARAMS, ...config.params },
      stationary: { ...DEFAULT_STATIONARY, ...config.stationary },
    };
    this.side = config.side;
    this.cones = buildCones(config.template, config.coneSet);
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
        if (step.kind === 'anchor' && this.config.plan) {
          const s = this.startFor(this.filter.position());
          if (s) {
            this.locked = s;
            this.side = s.start.side;
          }
        }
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
      case 'landmark': {
        const local = this.tracker.local;
        if (!step || step.kind !== 'anchor' || !this.config.plan || !this.filter.initialized || !local) return;
        if (a.lat == null || a.lon == null) {
          this.shift = null;
        } else {
          const p = this.filter.position();
          const m = local.toEN(a.lat, a.lon);
          this.shift = [p[0] - m[0], p[1] - m[1]];
        }
        break;
      }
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

  /** Which side of A→B the field is on (decided by the plan once A is placed). */
  get fieldSide(): FieldSide {
    return this.side;
  }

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
    return makeFrame(a, b, this.side);
  }

  /** Before B: the planned direction from the placed A. */
  private planFrame(): FieldFrame | null {
    const a = this.filter.clone('A');
    if (!a || !this.locked) return null;
    const L = this.config.template.length;
    const u = this.locked.u;
    return makeFrame(a, [a[0] + L * u[0], a[1] + L * u[1]], this.side);
  }

  /**
   * The plan labeled from the corner nearest `pos` (east/north), with any
   * landmark shift. Null without a plan or before the first GPS fix.
   */
  private startFor(pos: V2): { start: PlanStart; aEN: V2; u: V2 } | null {
    const plan = this.config.plan;
    const local = this.tracker.local;
    if (!plan || !local) return null;
    const sh = this.shift ?? [0, 0];
    const c = local.toEN(plan.center.lat, plan.center.lon);
    const rel: V2 = [pos[0] - c[0] - sh[0], pos[1] - c[1] - sh[1]];
    const raw = planStart(plan, this.config.template, nearestStartIndex(plan, this.config.template, rel));
    const a0 = local.toEN(raw.cornerA.lat, raw.cornerA.lon);
    const aEN: V2 = [a0[0] + sh[0], a0[1] + sh[1]];
    return {
      start: { ...raw, cornerA: local.toLatLon(aEN[0], aEN[1]) },
      aEN,
      u: unitFromBearing(raw.bearing),
    };
  }

  private tolerance(sigma: number): number {
    return Math.min(1.5, Math.max(0.3, sigma));
  }

  snapshot(now: number): Snapshot {
    const f = this.filter;
    const tr = this.tracker;
    const init = f.initialized;
    const frame = this.frame();
    const view = frame ?? this.planFrame();
    const step = this.currentStep;
    const POS = LayoutFilter.POS_INDEX;
    const local = this.tracker.local;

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
        field: view ? toField(view, en) : null,
        latLon: tr.local ? tr.local.toLatLon(en[0], en[1]) : null,
        sigma,
        speed: Math.hypot(v[0], v[1]),
      };
    }

    // Before A is down, the plan labeled from the corner nearest to you.
    const start = this.locked ?? (you ? this.startFor(you.en) : null);

    const cones: ConeView[] = this.cones.map((spec) => {
      const placed = f.hasClone(spec.id);
      const estEN = placed ? f.clone(spec.id) : null;
      let targetEN = view ? fromField(view, spec.fx, spec.fy) : null;
      if (!targetEN && start && local) {
        const ll = startToLatLon(start.start, spec.fx, spec.fy);
        targetEN = local.toEN(ll.lat, ll.lon);
      }
      const estField = view && estEN ? toField(view, estEN) : null;
      let error: V2 | null = null;
      let sigma: number | null = null;
      if (frame && estField) {
        error = [estField[0] - spec.fx, estField[1] - spec.fy];
        if (spec.id === 'A') sigma = 0;
        else sigma = sigmaOf(offsetCov(f, frame, spec.fx, spec.fy, f.cloneIndex(spec.id)));
      }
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
      };
    });

    let guidance: Guidance | null = null;
    if (step && you) {
      const a = f.clone('A');
      if (step.kind === 'anchor') {
        guidance = this.anchorGuidance(step.coneId, start && you ? start.aEN : null, you.en);
      } else if (step.kind === 'direction' && a && view) {
        // Planned direction: B has a real target.
        const target = fromField(view, this.config.template.length, 0);
        const off: V2 = [target[0] - you.en[0], target[1] - you.en[1]];
        const dist = Math.hypot(off[0], off[1]);
        const cov = relativeCov(f, POS, 'A');
        const sigma = cov ? sigmaOf(cov) : you.sigma;
        guidance = {
          kind: 'place',
          coneId: step.coneId,
          offsetEN: off,
          offsetField: vecToField(view, off),
          distance: dist,
          sigma,
          tolerance: this.tolerance(sigma),
          good: dist < this.tolerance(sigma),
          close: dist < CLOSE_RANGE,
        };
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
      guidance = this.anchorGuidance(step.coneId, null, null);
    }

    let vsPlan: Snapshot['vsPlan'] = null;
    if (frame && this.locked) {
      const aEst = frame.origin;
      const da = Math.hypot(aEst[0] - this.locked.aEN[0], aEst[1] - this.locked.aEN[1]);
      let angle = bearingOf(frame.u) - bearingOf(this.locked.u);
      angle = ((angle + 540) % 360) - 180;
      vsPlan = { offset: da, angle };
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
      trailField: view ? tr.trail.map((p) => toField(view, p)) : [],
      trailEN: [...tr.trail],
      frame,
      viewFrame: view,
      side: start?.start.side ?? this.side,
      start: start?.start ?? null,
      landmark: this.shift ? [...this.shift] : null,
      vsPlan,
      cones,
      guidance,
      closures: [...this.closures],
      origin: tr.local ? { lat: tr.local.lat0, lon: tr.local.lon0 } : null,
      canUndo: this.canUndo(),
      canSkip: !!step && step.kind !== 'anchor' && step.kind !== 'direction',
    };
  }

  private anchorGuidance(coneId: string, startEN: V2 | null, youEN: V2 | null): Guidance {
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
      toStart:
        startEN && youEN
          ? (() => {
              const off: V2 = [startEN[0] - youEN[0], startEN[1] - youEN[1]];
              return { offsetEN: off, distance: Math.hypot(off[0], off[1]) };
            })()
          : null,
    };
  }
}

function specDist(a: ConeSpec, b: ConeSpec): number {
  return Math.hypot(a.fx - b.fx, a.fy - b.fy);
}
