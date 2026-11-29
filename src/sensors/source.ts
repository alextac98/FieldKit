import { Platform } from 'react-native';
import * as Location from 'expo-location';
import { Directory, File, Paths } from 'expo-file-system';

import FieldSensors from '../../modules/field-sensors';
import { type LogEvent, locationLine } from '../core/log';
import { SimWorld, type SimParams } from '../core/sim/world';
import type { GnssStatus, LocationSample, MotionBatch } from '../core/types';

export interface SensorHandlers {
  onLocation(s: LocationSample): void;
  onMotion(b: MotionBatch): void;
  onStatus?(s: GnssStatus): void;
  onError?(message: string): void;
}

export interface SensorSource {
  readonly kind: 'device' | 'demo';
  start(h: SensorHandlers): Promise<void>;
  stop(): Promise<void>;
  /** Current time on the same clock as the samples, seconds. */
  now(): number;
  logEvent(e: LogEvent): void;
  /** file:// URI of the sensor log for this run, if any. */
  readonly logUri: string | null;
}

export function sensorsAvailable(): boolean {
  return FieldSensors != null && Platform.OS !== 'web';
}

function newLogFile(prefix: string): File {
  const dir = new Directory(Paths.document, 'logs');
  if (!dir.exists) dir.create({ intermediates: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return new File(dir, `${prefix}-${stamp}.jsonl`);
}

export interface PermissionResult {
  ok: boolean;
  message?: string;
}

/** Ask for precise, while-in-use location. */
export async function ensurePreciseLocation(): Promise<PermissionResult> {
  let perm = await Location.getForegroundPermissionsAsync();
  if (perm.status !== 'granted') perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    return { ok: false, message: 'Location permission is needed to place cones. You can turn it on in Settings.' };
  }
  if (Platform.OS === 'android' && perm.android?.accuracy === 'coarse') {
    return {
      ok: false,
      message: 'Cone Setter needs precise location. In Settings → Apps → Cone Setter → Permissions → Location, turn on "Use precise location".',
    };
  }
  if (Platform.OS === 'ios' && perm.ios?.accuracy === 'reduced' && FieldSensors) {
    const r = await FieldSensors.requestTemporaryFullAccuracyAsync('FieldLayout');
    if (r !== 'full') {
      return { ok: false, message: 'Cone Setter needs Precise Location. Turn it on in Settings → Cone Setter → Location.' };
    }
  }
  return { ok: true };
}

/** Real phone sensors via the native module. Writes a sensor log for every run. */
export class DeviceSource implements SensorSource {
  readonly kind = 'device' as const;
  private subs: { remove(): void }[] = [];
  private file: File;

  constructor(prefix: string) {
    this.file = newLogFile(prefix);
  }

  get logUri(): string {
    return this.file.uri;
  }

  async start(h: SensorHandlers): Promise<void> {
    const m = FieldSensors;
    if (!m) throw new Error('Sensor module not available in this build.');
    this.subs = [
      m.addListener('onLocation', (e) =>
        h.onLocation({
          t: e.t,
          lat: e.lat,
          lon: e.lon,
          alt: e.alt,
          hAcc: e.hAcc,
          speed: e.speed,
          speedAcc: e.speedAcc,
          course: e.course,
          courseAcc: e.courseAcc,
        }),
      ),
      m.addListener('onMotion', (e) => h.onMotion({ acc: e.acc, gyro: e.gyro })),
      m.addListener('onGnssStatus', (e) => h.onStatus?.(e)),
      m.addListener('onError', (e) => h.onError?.(e.message)),
    ];
    await m.startAsync({ imuRateHz: 50, logPath: this.file.uri, rawGnss: true });
  }

  async stop(): Promise<void> {
    for (const s of this.subs) s.remove();
    this.subs = [];
    await FieldSensors?.stopAsync();
  }

  now(): number {
    return FieldSensors ? FieldSensors.now() : performance.now() / 1000;
  }

  logEvent(e: LogEvent): void {
    FieldSensors?.logEvent(JSON.stringify({ k: 'evt', t: this.now(), e }));
  }
}

/**
 * Simulated phone for demo mode: a person walking on a field with a
 * realistic-ish GPS error model. Runs faster than real time.
 */
export class DemoSource implements SensorSource {
  readonly kind = 'demo' as const;
  readonly world: SimWorld;
  speed: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lines: string[] = [];
  private file: File;

  constructor(speed = 4, sim: Partial<SimParams> = {}) {
    this.world = new SimWorld({ seed: Math.floor(Math.random() * 1e9), ...sim });
    this.speed = speed;
    this.file = newLogFile('demo');
    this.lines.push(JSON.stringify({ k: 'meta', platform: 'demo', sim: this.world.params }));
  }

  get logUri(): string {
    return this.file.uri;
  }

  async start(h: SensorHandlers): Promise<void> {
    const stepMs = 50;
    this.timer = setInterval(() => {
      const { locations, motion } = this.world.step((stepMs / 1000) * this.speed);
      for (const l of locations) {
        this.lines.push(locationLine(l));
        h.onLocation(l);
      }
      this.lines.push(JSON.stringify({ k: 'imu', acc: motion.acc, gyro: motion.gyro }));
      h.onMotion(motion);
    }, stepMs);
    h.onStatus?.({ t: this.world.t, satellites: 28, usedInFix: 22, meanCn0: 38, dualFrequency: true });
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      this.file.create({ overwrite: true });
      await this.file.write(this.lines.join('\n') + '\n');
    } catch {
      // Saving the demo log is best-effort.
    }
  }

  now(): number {
    return this.world.t;
  }

  logEvent(e: LogEvent): void {
    this.lines.push(JSON.stringify({ k: 'evt', t: this.now(), e }));
  }
}
