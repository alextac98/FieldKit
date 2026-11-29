import type { V2 } from './types';

const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const D2R = Math.PI / 180;

/**
 * Local tangent-plane frame (east/north meters) around an origin.
 * Uses the WGS84 radii of curvature at the origin; error is well under a
 * millimeter over a few hundred meters, which is all a field needs.
 */
export class LocalFrame {
  readonly lat0: number;
  readonly lon0: number;
  private readonly mPerRadLat: number;
  private readonly mPerRadLon: number;

  constructor(lat0: number, lon0: number) {
    this.lat0 = lat0;
    this.lon0 = lon0;
    const phi = lat0 * D2R;
    const s = Math.sin(phi);
    const w = Math.sqrt(1 - WGS84_E2 * s * s);
    const rN = WGS84_A / w;
    const rM = (WGS84_A * (1 - WGS84_E2)) / (w * w * w);
    this.mPerRadLat = rM;
    this.mPerRadLon = rN * Math.cos(phi);
  }

  toEN(lat: number, lon: number): V2 {
    let dLon = lon - this.lon0;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    return [dLon * D2R * this.mPerRadLon, (lat - this.lat0) * D2R * this.mPerRadLat];
  }

  toLatLon(e: number, n: number): { lat: number; lon: number } {
    let lon = this.lon0 + e / this.mPerRadLon / D2R;
    if (lon > 180) lon -= 360;
    if (lon < -180) lon += 360;
    return { lat: this.lat0 + n / this.mPerRadLat / D2R, lon };
  }
}

/** Bearing in degrees clockwise from north for an east/north vector. */
export function bearingOf(v: V2): number {
  const b = (Math.atan2(v[0], v[1]) * 180) / Math.PI;
  return (b + 360) % 360;
}

/** Unit east/north vector for a bearing in degrees. */
export function unitFromBearing(deg: number): V2 {
  const r = deg * D2R;
  return [Math.sin(r), Math.cos(r)];
}
