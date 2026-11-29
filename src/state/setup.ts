import { type ConeSet, type FieldTemplate, TEMPLATES, YARD } from '../core/templates';
import type { FieldSide, UnitSystem } from '../core/types';
import { Store } from './store';

/** Where the user planned the field on the map (optional). */
export interface FieldPlan {
  /** Planned corner A. */
  cornerA: { lat: number; lon: number };
  /** Bearing from A toward B, degrees clockwise from north. */
  bearing: number;
}

export interface Setup {
  template: FieldTemplate;
  coneSet: ConeSet;
  side: FieldSide;
  units: UnitSystem;
  /** Fields side by side (1–4). */
  fields: number;
  /** Gap between neighboring fields, m. */
  gap: number;
  demo: boolean;
  demoAuto: boolean;
  voice: boolean;
  plan: FieldPlan | null;
}

export const setupStore = new Store<Setup>({
  template: TEMPLATES[0],
  coneSet: 'standard',
  side: 'right',
  units: TEMPLATES[0].units,
  fields: 1,
  gap: 5 * YARD,
  demo: false,
  demoAuto: true,
  voice: true,
  plan: null,
});
