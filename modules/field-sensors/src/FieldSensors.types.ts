export type NativeLocation = {
  t: number;
  lat: number;
  lon: number;
  alt: number | null;
  hAcc: number;
  speed: number | null;
  speedAcc: number | null;
  course: number | null;
  courseAcc: number | null;
};

export type NativeMotion = {
  /** Flat [t, x, y, z, ...] linear acceleration, m/s². */
  acc: number[];
  /** Flat [t, x, y, z, ...] rotation rate, rad/s. */
  gyro: number[];
};

export type NativeGnssStatus = {
  t: number;
  satellites: number;
  usedInFix: number;
  meanCn0: number;
  dualFrequency: boolean | null;
};

export type StartOptions = {
  imuRateHz?: number;
  /** file:// URI or absolute path for the JSON Lines sensor log. */
  logPath?: string | null;
  /** Android: also log raw GNSS measurements. */
  rawGnss?: boolean;
};

export type FieldSensorsModuleEvents = {
  onLocation: (e: NativeLocation) => void;
  onMotion: (e: NativeMotion) => void;
  onGnssStatus: (e: NativeGnssStatus) => void;
  onError: (e: { message: string }) => void;
};
