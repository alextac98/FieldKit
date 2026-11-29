import type { FieldPlan } from '../core/plan';
import { type ConeSet, type FieldTemplate, TEMPLATES } from '../core/templates';
import type { FieldSide, UnitSystem } from '../core/types';
import { Store } from './store';

export type { FieldPlan };

export interface Setup {
  template: FieldTemplate;
  coneSet: ConeSet;
  /** Which side of A→B the field is on. Only used without a map plan. */
  side: FieldSide;
  units: UnitSystem;
  demo: boolean;
  demoAuto: boolean;
  voice: boolean;
  /** Where the field goes, placed on the map. Null: set up from where you stand. */
  plan: FieldPlan | null;
  /** The saved field this setup came from (a saved plan is replaced when it's set up). */
  sourceId: string | null;
}

export const setupStore = new Store<Setup>({
  template: TEMPLATES[0],
  coneSet: 'standard',
  side: 'right',
  units: TEMPLATES[0].units,
  demo: false,
  demoAuto: true,
  voice: true,
  plan: null,
  sourceId: null,
});
