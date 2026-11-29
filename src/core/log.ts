import type { FilterParams } from './kalman';
import type { FieldPlan } from './plan';
import type { Action } from './session';
import type { ConeSet, FieldTemplate } from './templates';
import type { FieldSide, GnssStatus, LocationSample, MotionBatch, UnitSystem } from './types';

/**
 * Sensor log format (JSON Lines), written by the native module:
 *   {"k":"meta", ...device info}
 *   {"k":"loc","t","lat","lon","alt","hAcc","spd","spdAcc","crs","crsAcc"}
 *   {"k":"imu","acc":[t,x,y,z,...],"gyro":[t,x,y,z,...]}
 *   {"k":"stat","t","sats","used","cn0","dual"}
 *   {"k":"gnss", ...raw Android GNSS measurement}        (Android only)
 *   {"k":"evt","t","e":{...}}                             (app events, below)
 */
export type LogEvent =
  | {
      type: 'session-start';
      template: FieldTemplate;
      coneSet: ConeSet;
      side: FieldSide;
      units: UnitSystem;
      plan?: FieldPlan | null;
      params?: Partial<FilterParams>;
      anchorHoldSec?: number;
      lagSec?: number;
      demo?: boolean;
    }
  | { type: 'action'; action: Action }
  | { type: 'logger-start' }
  | { type: 'mark'; label: string }
  | { type: 'note'; text: string };

export interface ParsedLog {
  meta: Record<string, unknown> | null;
  locations: LocationSample[];
  motion: MotionBatch[];
  status: GnssStatus[];
  events: { t: number; e: LogEvent }[];
  rawGnssCount: number;
  lines: number;
  badLines: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseLog(text: string): ParsedLog {
  const out: ParsedLog = {
    meta: null,
    locations: [],
    motion: [],
    status: [],
    events: [],
    rawGnssCount: 0,
    lines: 0,
    badLines: 0,
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    out.lines++;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(line);
    } catch {
      out.badLines++;
      continue;
    }
    switch (o.k) {
      case 'meta':
        out.meta = o;
        break;
      case 'loc': {
        const t = num(o.t);
        const lat = num(o.lat);
        const lon = num(o.lon);
        const hAcc = num(o.hAcc);
        if (t == null || lat == null || lon == null || hAcc == null) {
          out.badLines++;
          break;
        }
        out.locations.push({
          t,
          lat,
          lon,
          hAcc,
          alt: num(o.alt),
          speed: num(o.spd),
          speedAcc: num(o.spdAcc),
          course: num(o.crs),
          courseAcc: num(o.crsAcc),
        });
        break;
      }
      case 'imu':
        out.motion.push({
          acc: Array.isArray(o.acc) ? (o.acc as number[]) : [],
          gyro: Array.isArray(o.gyro) ? (o.gyro as number[]) : [],
        });
        break;
      case 'stat':
        out.status.push({
          t: num(o.t) ?? 0,
          satellites: num(o.sats) ?? 0,
          usedInFix: num(o.used) ?? 0,
          meanCn0: num(o.cn0) ?? 0,
          dualFrequency: typeof o.dual === 'boolean' ? o.dual : null,
        });
        break;
      case 'gnss':
        out.rawGnssCount++;
        break;
      case 'evt':
        if (o.e && typeof o.e === 'object') out.events.push({ t: num(o.t) ?? 0, e: o.e as LogEvent });
        break;
      default:
        out.badLines++;
    }
  }
  return out;
}

/** Serialize a location sample to a log line (used by the demo source). */
export function locationLine(s: LocationSample): string {
  return JSON.stringify({
    k: 'loc',
    t: s.t,
    lat: s.lat,
    lon: s.lon,
    alt: s.alt ?? null,
    hAcc: s.hAcc,
    spd: s.speed ?? null,
    spdAcc: s.speedAcc ?? null,
    crs: s.course ?? null,
    crsAcc: s.courseAcc ?? null,
  });
}
