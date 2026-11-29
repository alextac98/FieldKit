import type { Grade } from '../core/report';
import type { Theme } from './theme';

export const GRADE_COPY: Record<Grade, { title: string; short: string; body: string }> = {
  great: {
    title: 'Great field',
    short: 'Great',
    body: 'Cones should be within about ¾ m (2½ ft) of the right spots.',
  },
  good: {
    title: 'Good for pickup',
    short: 'Good',
    body: 'Cones should be within a meter or so of the right spots. Play on.',
  },
  rough: {
    title: 'A bit rough',
    short: 'Rough',
    body: 'Some cones may be 1½ m (5 ft) or more off. Fixing the flagged cones will help.',
  },
  incomplete: {
    title: 'Incomplete',
    short: 'Incomplete',
    body: 'Not every corner was placed, so the field can’t be fully checked.',
  },
};

export function gradeColorOf(g: Grade, t: Theme): string {
  return g === 'great' || g === 'good' ? t.good : g === 'rough' ? t.warn : t.bad;
}
