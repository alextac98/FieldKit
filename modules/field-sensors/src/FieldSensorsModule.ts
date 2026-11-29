import { NativeModule, requireOptionalNativeModule } from 'expo';

import type { FieldSensorsModuleEvents, StartOptions } from './FieldSensors.types';

declare class FieldSensorsModule extends NativeModule<FieldSensorsModuleEvents> {
  isAvailable(): boolean;
  /** Monotonic clock (seconds) shared by every sample this module emits. */
  now(): number;
  /** Append one JSON line to the open sensor log. */
  logEvent(json: string): void;
  /** iOS: ask for precise location for this session. Resolves 'full' or 'reduced'. */
  requestTemporaryFullAccuracyAsync(purposeKey: string): Promise<'full' | 'reduced'>;
  startAsync(options: StartOptions): Promise<void>;
  stopAsync(): Promise<void>;
}

/** Null when the native module isn't in this build (e.g. Expo Go or web). */
export default requireOptionalNativeModule<FieldSensorsModule>('FieldSensors');
