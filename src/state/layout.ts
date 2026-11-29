import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { AccessibilityInfo } from 'react-native';

import { planCornersEN, shiftPlan } from '../core/plan';
import { type Adjustment, adjustPlan, buildReport, type LayoutReport } from '../core/report';
import { type Action, SessionEngine, type Snapshot } from '../core/session';
import { SimUser } from '../core/sim/user';
import type { GnssStatus } from '../core/types';
import { DemoSource, DeviceSource, ensurePreciseLocation, type SensorSource } from '../sensors/source';
import { defaultFieldName, toSavedField } from '../core/saved';
import { newId, savedStore, upsertSaved } from './saved';
import type { Setup } from './setup';
import { Store } from './store';

export interface LayoutState {
  status: 'idle' | 'starting' | 'running' | 'error';
  error: string | null;
  warning: string | null;
  setup: Setup | null;
  snapshot: Snapshot | null;
  gnss: GnssStatus | null;
  demo: boolean;
  demoSpeed: number;
  logUri: string | null;
  /** Identifies this layout (the saved-field id). */
  sessionId: string | null;
}

const IDLE: LayoutState = {
  status: 'idle',
  error: null,
  warning: null,
  setup: null,
  snapshot: null,
  gnss: null,
  demo: false,
  demoSpeed: 4,
  logUri: null,
  sessionId: null,
};

export const layoutStore = new Store<LayoutState>(IDLE);

function stepPhrase(s: Snapshot): string | null {
  const step = s.step;
  if (!step) return 'All cones are down.';
  switch (step.kind) {
    case 'anchor':
      return s.start ? 'Walk to the nearest corner of the field and hold still there.' : 'Stand where corner A goes and hold still.';
    case 'direction':
      return s.start ? 'Walk to corner B, along the planned sideline.' : 'Walk along the sideline toward corner B.';
    case 'place':
      return step.adjust ? `Walk to cone ${step.coneId} and move it.` : `Walk to cone ${step.coneId}.`;
    case 'revisit':
      return `Walk back to cone ${step.coneId} and hold your phone right above it.`;
  }
}

/**
 * Runs one layout session: owns the sensor source and the engine, advances
 * the engine on a timer, publishes snapshots, and gives voice/haptic cues.
 */
class LayoutController {
  private engine: SessionEngine | null = null;
  private source: SensorSource | null = null;
  private simUser: SimUser | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastStep = -1;
  private lastGood = false;
  private lastReady = false;
  private voice = true;
  /** With a screen reader on, cues go through it instead of a second voice. */
  private screenReader = false;

  constructor() {
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => (this.screenReader = on))
      .catch(() => {});
    AccessibilityInfo.addEventListener('screenReaderChanged', (on) => (this.screenReader = on));
  }

  get running(): boolean {
    return this.engine != null;
  }

  async start(setup: Setup): Promise<void> {
    await this.stop();
    layoutStore.set({
      ...IDLE,
      status: 'starting',
      setup,
      demo: setup.demo,
      demoSpeed: layoutStore.get().demoSpeed,
      // Setting up a saved plan turns that plan into the finished field.
      sessionId:
        setup.sourceId && savedStore.get().fields.find((f) => f.id === setup.sourceId)?.status === 'planned'
          ? setup.sourceId
          : newId(),
    });
    this.voice = setup.voice;
    try {
      if (!setup.demo) {
        const perm = await ensurePreciseLocation();
        if (!perm.ok) throw new Error(perm.message);
      }
      const engine = new SessionEngine({
        template: setup.template,
        coneSet: setup.coneSet,
        side: setup.side,
        units: setup.units,
        plan: setup.plan,
      });
      const source: SensorSource = setup.demo
        ? new DemoSource(layoutStore.get().demoSpeed, setup.plan ? { origin: demoOrigin(setup) } : {})
        : new DeviceSource('layout');
      this.engine = engine;
      this.source = source;
      if (source instanceof DemoSource) {
        this.simUser = new SimUser(engine, source.world, {
          autoActions: setup.demoAuto,
        });
      }
      await source.start({
        onLocation: (s) => engine.ingestLocation(s),
        onMotion: (b) => engine.ingestMotion(b),
        onStatus: (g) => layoutStore.set((p) => ({ ...p, gnss: g })),
        onError: (m) => layoutStore.set((p) => ({ ...p, warning: m })),
      });
      source.logEvent({
        type: 'session-start',
        template: setup.template,
        coneSet: setup.coneSet,
        side: setup.side,
        units: setup.units,
        plan: setup.plan,
        anchorHoldSec: engine.config.anchorHoldSec,
        lagSec: engine.config.lagSec,
        demo: setup.demo,
      });
      this.lastStep = -1;
      this.timer = setInterval(() => this.tick(), 200);
      layoutStore.set((p) => ({ ...p, status: 'running', logUri: source.logUri }));
    } catch (e) {
      await this.stop();
      layoutStore.set({ ...IDLE, status: 'error', setup, error: e instanceof Error ? e.message : String(e) });
    }
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const src = this.source;
    this.source = null;
    this.engine = null;
    this.simUser = null;
    Speech.stop();
    if (src) await src.stop();
  }

  reset(): void {
    layoutStore.set(IDLE);
  }

  setDemoSpeed(speed: number): void {
    if (this.source instanceof DemoSource) this.source.speed = speed;
    layoutStore.set((p) => ({ ...p, demoSpeed: speed }));
  }

  setVoice(on: boolean): void {
    this.voice = on;
    if (!on) Speech.stop();
  }

  /**
   * "I'm standing on this landmark" (tapped on the map), or null to clear.
   * Corrects the plan for satellite-photo and GPS offsets before corner A.
   */
  landmark(at: { lat: number; lon: number } | null): void {
    const e = this.engine;
    const src = this.source;
    if (!e || !src) return;
    const a: Action = { type: 'landmark', t: src.now(), step: e.stepIndex, lat: at?.lat ?? null, lon: at?.lon ?? null };
    e.act(a);
    src.logEvent({ type: 'action', action: a });
    this.publish();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }

  private act(type: Exclude<Action['type'], 'adjust' | 'landmark'>): void {
    const e = this.engine;
    const src = this.source;
    if (!e || !src) return;
    const a = { type, t: src.now(), step: e.stepIndex } as Action;
    const step = e.currentStep;
    if (type === 'place' && step && this.simUser) {
      this.simUser.truth.set(step.coneId, this.simUser.worldPos());
    }
    e.act(a);
    src.logEvent({ type: 'action', action: a });
    this.publish();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }

  place(): void {
    this.act('place');
  }
  revisit(): void {
    this.act('revisit');
  }
  skip(): void {
    this.act('skip');
  }
  undo(): void {
    this.act('undo');
  }
  finish(): void {
    this.act('finish');
  }

  adjust(adjustments: Adjustment[]): void {
    const e = this.engine;
    const src = this.source;
    if (!e || !src || adjustments.length === 0) return;
    const a: Action = { type: 'adjust', t: src.now(), step: e.stepIndex, ...adjustPlan(adjustments) };
    e.act(a);
    src.logEvent({ type: 'action', action: a });
    // Publish now so screens see the pending action instead of a stale
    // "done" snapshot (the layout screen would bounce back to the report).
    this.publish();
  }

  private publish(): void {
    const e = this.engine;
    const src = this.source;
    if (!e || !src) return;
    const snap = e.snapshot(src.now());
    layoutStore.set((p) => ({ ...p, snapshot: snap }));
  }

  /**
   * Save (or re-save, after fixes) the current layout to Your fields. Keeps
   * the name and date of an earlier save of the same session.
   */
  async saveField(): Promise<boolean> {
    const s = layoutStore.get();
    if (!s.snapshot || !s.setup || !s.sessionId) return false;
    const existing = savedStore.get().fields.find((f) => f.id === s.sessionId);
    const now = new Date();
    const name = existing?.name ?? `${s.setup.demo ? 'Demo · ' : ''}${defaultFieldName(s.setup.template, now)}`;
    const field = toSavedField(s.snapshot, buildReport(s.snapshot, s.setup.units), s.setup, {
      id: s.sessionId,
      name,
      savedAt: existing?.status === 'done' ? new Date(existing.savedAt) : now,
    });
    if (!field) return false;
    await upsertSaved(field);
    return true;
  }

  report(): LayoutReport | null {
    const s = layoutStore.get().snapshot;
    const setup = layoutStore.get().setup;
    return s && setup ? buildReport(s, setup.units) : null;
  }

  private tick(): void {
    const e = this.engine;
    const src = this.source;
    if (!e || !src) return;
    const now = src.now();
    e.advance(now);
    if (this.simUser) {
      const a = this.simUser.tick(now);
      if (a) {
        e.act(a);
        src.logEvent({ type: 'action', action: a });
      }
    }
    const snap = e.snapshot(now);
    this.cues(snap);
    layoutStore.set((p) => ({ ...p, snapshot: snap }));
  }

  private say(text: string): void {
    if (this.screenReader) {
      AccessibilityInfo.announceForAccessibility(text);
      return;
    }
    if (!this.voice) return;
    Speech.stop();
    Speech.speak(text, { rate: 1.05 });
  }

  private cues(s: Snapshot): void {
    if (s.stepIndex !== this.lastStep) {
      const first = this.lastStep === -1;
      this.lastStep = s.stepIndex;
      this.lastGood = false;
      this.lastReady = false;
      const phrase = stepPhrase(s);
      if (phrase && !first) this.say(phrase);
      if (s.done) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      return;
    }
    const g = s.guidance;
    if (!g) return;
    if (g.kind === 'anchor') {
      if (g.ready && !this.lastReady) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        this.say('Ready. Put cone A at your feet and tap Place.');
      }
      this.lastReady = g.ready;
      return;
    }
    if (g.kind === 'direction' || g.kind === 'place') {
      if (g.good && !this.lastGood) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        this.say(`Stop. Cone ${g.coneId} goes right below your phone.`);
      }
      this.lastGood = g.good;
    }
  }
}

export const layoutController = new LayoutController();

/** Demo walker's start: about 20 m outside one corner of the plan, like arriving at the park. */
function demoOrigin(setup: Setup): { lat: number; lon: number } {
  const plan = setup.plan!;
  const c = planCornersEN(plan, setup.template)[0];
  const r = Math.hypot(c[0], c[1]);
  const k = (r + 20) / r;
  return shiftPlan(plan, [c[0] * k, c[1] * k]).center;
}
