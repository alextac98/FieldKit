import { adjustPlan, buildReport } from '../report';
import { type LogEvent, locationLine } from '../log';
import { type Action, type SessionConfig, SessionEngine, type Snapshot } from '../session';
import type { V2 } from '../types';
import { SimUser, type SimUserOptions } from './user';
import { type SimParams, SimWorld } from './world';

export interface SimRunResult {
  engine: SessionEngine;
  user: SimUser;
  snapshot: Snapshot;
  elapsed: number;
  completed: boolean;
  trueErrors: Map<string, V2>;
}

/** Run a whole simulated layout, start to finish, as fast as the CPU allows. */
export function runSimulatedLayout(
  config: SessionConfig,
  sim: Partial<SimParams> = {},
  user: Partial<SimUserOptions> = {},
  opts: {
    dt?: number;
    maxTime?: number;
    /** After the last step, accept the report's suggested adjustments once. */
    autoAdjust?: boolean;
    /** If given, log lines (same format as the phone writes) are appended here. */
    record?: string[];
    onTick?: (engine: SessionEngine, t: number) => void;
  } = {},
): SimRunResult {
  const dt = opts.dt ?? 0.1;
  const maxTime = opts.maxTime ?? 3600;
  const engine = new SessionEngine(config);
  const world = new SimWorld(sim);
  const rec = opts.record;
  if (rec) {
    rec.push(JSON.stringify({ k: 'meta', source: 'simulator', sim }));
    const e: LogEvent = { type: 'session-start', ...config, params: config.params };
    rec.push(JSON.stringify({ k: 'evt', t: world.t, e }));
  }
  const act = (a: Action) => {
    engine.act(a);
    rec?.push(JSON.stringify({ k: 'evt', t: a.t, e: { type: 'action', action: a } }));
  };
  const su = new SimUser(engine, world, user);
  const start = world.t;
  let completed = false;
  let adjusted = false;
  while (world.t - start < maxTime) {
    const { locations, motion } = world.step(dt);
    for (const l of locations) {
      engine.ingestLocation(l);
      rec?.push(locationLine(l));
    }
    engine.ingestMotion(motion);
    rec?.push(JSON.stringify({ k: 'imu', acc: motion.acc, gyro: motion.gyro }));
    engine.advance(world.t);
    const a = su.tick(world.t);
    if (a) act(a);
    opts.onTick?.(engine, world.t);
    if (engine.currentStep == null) {
      if (opts.autoAdjust && !adjusted) {
        adjusted = true;
        const report = buildReport(engine.snapshot(world.t), config.units);
        if (report.adjustments.length > 0) {
          act({
            type: 'adjust',
            t: world.t,
            step: engine.stepIndex,
            ...adjustPlan(report.adjustments),
          });
          continue;
        }
      }
      if (engine.snapshot(world.t).pendingActions > 0) continue;
      completed = true;
      break;
    }
  }
  engine.advance(Number.POSITIVE_INFINITY);
  return {
    engine,
    user: su,
    snapshot: engine.snapshot(world.t),
    elapsed: world.t - start,
    completed,
    trueErrors: su.trueErrors(),
  };
}
