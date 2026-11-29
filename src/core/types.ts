/** A 2-D vector in local east/north meters (or field x/y meters). */
export type V2 = [number, number];

/** One GNSS fix. All times are monotonic seconds on the sensor clock. */
export interface LocationSample {
  t: number;
  lat: number;
  lon: number;
  alt?: number | null;
  /** Horizontal accuracy (68% radius), meters. */
  hAcc: number;
  /** Ground speed, m/s (Doppler-derived on most phones). */
  speed?: number | null;
  speedAcc?: number | null;
  /** Course over ground, degrees clockwise from true north. */
  course?: number | null;
  courseAcc?: number | null;
}

/**
 * IMU samples, batched. Flat arrays of [t, x, y, z, t, x, y, z, ...].
 * acc = linear (gravity-removed) acceleration in m/s², gyro = rotation rate in rad/s.
 */
export interface MotionBatch {
  acc: number[];
  gyro: number[];
}

export interface GnssStatus {
  t: number;
  satellites: number;
  usedInFix: number;
  meanCn0: number;
  /** True when at least one satellite used in the fix is on L5/E5a. */
  dualFrequency: boolean | null;
}

export type UnitSystem = 'metric' | 'imperial';
export type FieldSide = 'left' | 'right';
