import { makeFrame, toField } from '../field';
import { unitFromBearing } from '../geo';
import type { Action, SessionEngine } from '../session';
import type { V2 } from '../types';
import type { SimWorld } from './world';

export interface SimUserOptions {
  /** Tap the buttons automatically (demo autoplay and tests). */
  autoActions: boolean;
  /** Direction the user walks from A toward B, degrees from north. */
  headingDeg: number;
  /** Seconds to stand still before deciding a spot is good. */
  settleSec: number;
  /** Give up nudging after this many tries and place anyway. */
  maxNudges: number;
}

const DEFAULTS: SimUserOptions = { autoActions: true, headingDeg: 35, settleSec: 1.6, maxNudges: 4 };

/**
 * A simulated person following the app's guidance. It only sees what a real
 * user sees (the guidance the engine shows), except when revisiting a cone,
 * where it walks to the cone's true position — just like a person walking
 * back to a physical cone.
 */
export class SimUser {
  readonly opts: SimUserOptions;
  /** True positions of cones as physically placed. */
  readonly truth = new Map<string, V2>();
  private nudges = 0;
  private lastStep = -1;
  private walkingToFine = false;
  private startGoal: V2 | null = null;
  private atStart = false;

  constructor(
    private engine: SessionEngine,
    private world: SimWorld,
    opts: Partial<SimUserOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  /** The simulated person's true position. */
  worldPos(): V2 {
    return [this.world.pos[0], this.world.pos[1]];
  }

  /** Decide what to do now. Returns an action if the user taps something. */
  tick(now: number): Action | null {
    const snap = this.engine.snapshot(now);
    const w = this.world;
    if (snap.stepIndex !== this.lastStep) {
      this.lastStep = snap.stepIndex;
      this.nudges = 0;
      this.walkingToFine = false;
    }
    if (snap.pendingActions > 0) {
      w.goal = { kind: 'stop' };
      return null;
    }
    const g = snap.guidance;
    const step = snap.step;
    if (!step || !g) {
      w.goal = { kind: 'stop' };
      return null;
    }
    const settled = w.stillFor >= this.opts.settleSec;
    const act = (type: 'place' | 'revisit'): Action | null => {
      if (!this.opts.autoActions) return null;
      if (type === 'place') this.truth.set(step.coneId, [...w.pos] as V2);
      return { type, t: now, step: snap.stepIndex };
    };

    if (g.kind === 'anchor') {
      // With a plan: walk to the start corner once, then stand there. (GPS
      // wobbles, so chasing the arrow forever would never let you stand still.)
      if (g.toStart && !this.atStart) {
        if (!this.startGoal) {
          this.startGoal = [w.pos[0] + g.toStart.offsetEN[0], w.pos[1] + g.toStart.offsetEN[1]];
          w.goal = { kind: 'point', p: this.startGoal };
          return null;
        }
        const left = Math.hypot(this.startGoal[0] - w.pos[0], this.startGoal[1] - w.pos[1]);
        if (left > 0.3 || w.walking) return null;
        this.atStart = true;
      }
      w.goal = { kind: 'stop' };
      return g.ready ? act('place') : null;
    }

    if (g.kind === 'direction') {
      const dir = unitFromBearing(this.opts.headingDeg);
      if (!g.close && !this.walkingToFine) {
        w.goal = { kind: 'heading', dir };
        return null;
      }
      return this.fineApproach(settled, g.good, [dir[0] * g.remaining, dir[1] * g.remaining], act, 'place');
    }

    if (g.kind === 'revisit') {
      const tp = this.truth.get(g.coneId);
      if (tp) {
        const d = Math.hypot(tp[0] - w.pos[0], tp[1] - w.pos[1]);
        if (d > 0.05) {
          w.goal = { kind: 'point', p: tp };
          return null;
        }
      }
      w.goal = { kind: 'stop' };
      return settled ? act('revisit') : null;
    }

    // place
    if (!g.close && !this.walkingToFine) {
      w.goal = { kind: 'point', p: [w.pos[0] + g.offsetEN[0], w.pos[1] + g.offsetEN[1]] };
      return null;
    }
    return this.fineApproach(settled, g.good, g.offsetEN, act, 'place');
  }

  /** Close range: walk to where the guidance says, stand still, re-check. */
  private fineApproach(
    settled: boolean,
    good: boolean,
    offset: V2,
    act: (type: 'place' | 'revisit') => Action | null,
    type: 'place' | 'revisit',
  ): Action | null {
    const w = this.world;
    if (!this.walkingToFine) {
      this.walkingToFine = true;
      w.goal = { kind: 'point', p: [w.pos[0] + offset[0], w.pos[1] + offset[1]] };
      return null;
    }
    if (w.walking || !settled) return null;
    if (good || this.nudges >= this.opts.maxNudges) return act(type);
    this.nudges++;
    w.goal = { kind: 'point', p: [w.pos[0] + offset[0], w.pos[1] + offset[1]] };
    return null;
  }

  /**
   * True errors of the physically placed cones, measured the same way the app
   * defines the field: origin at true A, x-axis through true B.
   */
  trueErrors(): Map<string, V2> {
    const out = new Map<string, V2>();
    const a = this.truth.get('A');
    const b = this.truth.get('B');
    if (!a || !b) return out;
    const f = makeFrame(a, b, this.engine.fieldSide);
    if (!f) return out;
    for (const spec of this.engine.cones) {
      const p = this.truth.get(spec.id);
      if (!p) continue;
      const fp = toField(f, p);
      out.set(spec.id, [fp[0] - spec.fx, fp[1] - spec.fy]);
    }
    return out;
  }
}
