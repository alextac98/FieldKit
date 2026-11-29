/**
 * Detects "standing still" from the IMU: low linear acceleration and low
 * rotation over a short window. Handheld phones sway a little even when the
 * user is still, so thresholds are loose compared with walking (~1.5–3 m/s²).
 */
export interface StationaryParams {
  window: number;
  accRmsMax: number;
  gyroMeanMax: number;
  minDuration: number;
}

export const DEFAULT_STATIONARY: StationaryParams = {
  window: 1.0,
  accRmsMax: 0.45,
  gyroMeanMax: 0.4,
  minDuration: 0.6,
};

export class StationaryDetector {
  private acc: number[] = []; // [t, |a|², ...]
  private gyro: number[] = []; // [t, |w|, ...]
  private stillSince: number | null = null;
  readonly params: StationaryParams;
  lastAccRms = Number.NaN;
  lastGyroMean = Number.NaN;

  constructor(params: StationaryParams = DEFAULT_STATIONARY) {
    this.params = params;
  }

  pushAcc(t: number, x: number, y: number, z: number): void {
    this.acc.push(t, x * x + y * y + z * z);
  }

  pushGyro(t: number, x: number, y: number, z: number): void {
    this.gyro.push(t, Math.sqrt(x * x + y * y + z * z));
  }

  private trim(buf: number[], tMin: number): void {
    let i = 0;
    while (i < buf.length && buf[i] < tMin) i += 2;
    if (i > 0) buf.splice(0, i);
  }

  /** Evaluate at time t (call in time order). Returns seconds standing still, or 0. */
  evaluate(t: number): number {
    const { window, accRmsMax, gyroMeanMax, minDuration } = this.params;
    this.trim(this.acc, t - window);
    this.trim(this.gyro, t - window);
    let n = 0;
    let s = 0;
    for (let i = 0; i < this.acc.length; i += 2) {
      if (this.acc[i] > t) break;
      s += this.acc[i + 1];
      n++;
    }
    let ng = 0;
    let sg = 0;
    for (let i = 0; i < this.gyro.length; i += 2) {
      if (this.gyro[i] > t) break;
      sg += this.gyro[i + 1];
      ng++;
    }
    if (n < 5) {
      // No (or too little) IMU data: can't tell.
      this.stillSince = null;
      this.lastAccRms = Number.NaN;
      return 0;
    }
    const accRms = Math.sqrt(s / n);
    const gyroMean = ng > 0 ? sg / ng : 0;
    this.lastAccRms = accRms;
    this.lastGyroMean = gyroMean;
    const still = accRms < accRmsMax && gyroMean < gyroMeanMax;
    if (!still) {
      this.stillSince = null;
      return 0;
    }
    if (this.stillSince == null) this.stillSince = t;
    const d = t - this.stillSince;
    return d >= minDuration ? d : 0;
  }
}
