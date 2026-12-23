import { describe, expect, test } from 'vitest';
import { levelFor, scoreDecision } from '../src/services/risk.js';

const monday = (time) => new Date(`2026-12-21T${time}Z`);
const calm = {
  now: monday('11:00:00'), timezone: 'UTC', viewedAt: monday('10:50:00'), ip: '10.0.0.1', knownIps: ['10.0.0.1'],
  recentDecisions: 1, amount: 100, pastAmounts: [100, 120, 90, 110, 100], credentialResetAt: null, recentMfaFailures: 0,
};
const signals = (over) => scoreDecision({ ...calm, ...over }).signals.map((s) => s.code);

test('ordinary behaviour scores zero', () => expect(scoreDecision(calm)).toEqual({ score: 0, level: 'low', signals: [] }));

describe('signals', () => {
  test.each([
    ['off_hours', { now: monday('03:00:00'), viewedAt: monday('02:50:00') }],
    ['off_hours', { now: new Date('2026-12-20T11:00:00Z'), viewedAt: new Date('2026-12-20T10:50:00Z') }],
    ['document_not_opened', { viewedAt: null }],
    ['rapid_decision', { viewedAt: monday('10:59:55') }],
    ['new_location', { ip: '203.0.113.9' }],
    ['burst', { recentDecisions: 6 }],
    ['unusual_amount', { amount: 1000 }],
    ['recent_credential_reset', { credentialResetAt: monday('09:00:00') }],
    ['mfa_failures', { recentMfaFailures: 3 }],
  ])('%s', (code, over) => expect(signals(over)).toEqual([code]));

  test('office hours follow the configured time zone', () => {
    expect(signals({ timezone: 'Asia/Karachi', now: monday('03:00:00'), viewedAt: monday('02:50:00') })).toEqual([]); // 08:00 there
  });
  test('a first ever decision is not a new location', () => expect(signals({ ip: '203.0.113.9', knownIps: [] })).toEqual([]));
  test('too little history says nothing about amounts', () => expect(signals({ amount: 1000, pastAmounts: [100] })).toEqual([]));
});

test('levels change at 25 and 60, and the score stops at 100', () => {
  expect([0, 24, 25, 59, 60, 100].map(levelFor)).toEqual(['low', 'low', 'medium', 'medium', 'high', 'high']);
  const worst = scoreDecision({ ...calm, now: monday('03:00:00'), viewedAt: null, ip: 'x', recentDecisions: 9, amount: 1e6, credentialResetAt: monday('02:00:00'), recentMfaFailures: 5 });
  expect(worst).toMatchObject({ score: 100, level: 'high' });
});
