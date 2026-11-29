import { describe, expect, test } from 'vitest';
import { closedMessage } from '../models/shuttle-closed-message';

const at = '2026-11-29T17:00:00Z';
const answer = (reason, date, start = '10:30', end = '14:30') => ({ reason, nextAvailable: date ? { date, window: { start, end } } : null });

describe('closed shuttle message', () => {
  test.each([
    ['day_not_scheduled', '2026-11-30', 'The shuttle is closed today. It runs again tomorrow from 10:30 AM to 2:30 PM.', 'El autobús está cerrado hoy. Vuelve a funcionar mañana de 10:30 a. m. a 2:30 p. m.'],
    ['outside_hours', '2026-11-29', 'The shuttle is closed now. It runs again today from 10:30 AM to 2:30 PM.', 'El autobús está cerrado ahora. Vuelve a funcionar hoy de 10:30 a. m. a 2:30 p. m.'],
    ['outside_hours', '2026-11-30', 'The shuttle is closed now. It runs again tomorrow from 10:30 AM to 2:30 PM.', 'El autobús está cerrado ahora. Vuelve a funcionar mañana de 10:30 a. m. a 2:30 p. m.'],
    ['outside_hours', '2026-12-01', 'The shuttle is closed now. It runs again Tuesday from 10:30 AM to 2:30 PM.', 'El autobús está cerrado ahora. Vuelve a funcionar el martes de 10:30 a. m. a 2:30 p. m.'],
    ['other', '2026-12-01', 'The shuttle is closed now. It runs again Tuesday from 10:30 AM to 2:30 PM.', 'El autobús está cerrado ahora. Vuelve a funcionar el martes de 10:30 a. m. a 2:30 p. m.'],
    ['day_not_scheduled', null, 'The shuttle is closed today.', 'El autobús está cerrado hoy.'],
    ['outside_hours', null, 'The shuttle is closed now.', 'El autobús está cerrado ahora.'],
    ['other', null, 'The shuttle is closed.', 'El autobús está cerrado.'],
  ])('%s %s', (reason, date, en, es) => {
    expect(closedMessage(answer(reason, date), 'en', new Date(at))).toBe(en);
    expect(closedMessage(answer(reason, date), 'es', new Date(at))).toBe(es);
  });
  test('compares New York calendar dates at a month boundary', () => {
    expect(closedMessage(answer('outside_hours', '2026-12-01'), 'en', new Date('2026-12-01T02:00:00Z'))).toBe('The shuttle is closed now. It runs again tomorrow from 10:30 AM to 2:30 PM.');
    expect(closedMessage(answer('outside_hours', '2026-12-01'), 'es', new Date('2026-12-01T02:00:00Z'))).toBe('El autobús está cerrado ahora. Vuelve a funcionar mañana de 10:30 a. m. a 2:30 p. m.');
  });
});
