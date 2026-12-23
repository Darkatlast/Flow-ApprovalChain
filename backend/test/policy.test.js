import { ObjectId } from 'mongodb';
import { describe, expect, test } from 'vitest';
import { evaluate, matchPolicy } from '../src/services/policy.js';

const person = (role, department = 'Operations', extra = {}) => ({ _id: new ObjectId(), name: role, role, department, active: true, ...extra });
const sara = person('employee');
const omar = person('manager');
const hina = person('manager');
const bilal = person('finance', 'Finance');
const admin = person('admin', 'Security');

const request = (over = {}) => ({
  status: 'pending', currentStep: 0, department: 'Operations', submittedBy: { id: String(sara._id) },
  steps: [
    { role: 'manager', sameDepartment: true, status: 'pending' },
    { role: 'finance', sameDepartment: false, status: 'waiting' },
  ],
  ...over,
});
const decidedBy = (user, principal) => ({
  role: 'manager', sameDepartment: true, status: 'approved',
  decidedBy: { id: String(user._id) }, onBehalfOf: principal ? { id: String(principal._id) } : null,
});
const atFinance = (first) => request({ currentStep: 1, steps: [first, { role: 'finance', sameDepartment: false, status: 'pending' }] });
const check = (user, req, principals = []) => evaluate({ user, request: req, principals });

describe('who may decide', () => {
  test.each([
    ['the right role in the right department', omar, request(), [], true, 'ok'],
    ['the right role in another department', person('manager', 'Marketing'), request(), [], false, 'not_your_step'],
    ['a later step out of turn', bilal, request(), [], false, 'not_your_step'],
    ['a deactivated approver', { ...omar, active: false }, request(), [], false, 'inactive'],
    ['an admin', admin, request(), [], false, 'admin_cannot_approve'],
    ['the submitter', omar, request({ submittedBy: { id: String(omar._id) } }), [], false, 'self_approval'],
    ['a finished request', omar, request({ status: 'approved' }), [], false, 'closed'],
    ['a delegate for the right person', bilal, request(), [omar], true, 'ok'],
    ['a delegate for the submitter', bilal, request({ submittedBy: { id: String(omar._id) } }), [omar], false, 'delegate_of_submitter'],
    ['a delegate whose principal was deactivated', bilal, request(), [{ ...omar, active: false }], false, 'not_your_step'],
    ['someone who already decided an earlier step', bilal, atFinance(decidedBy(bilal, omar)), [], false, 'already_decided'],
    ['a delegate for someone who already decided', hina, atFinance(decidedBy(bilal)), [bilal], false, 'principal_already_decided'],
    ['a delegate for someone already represented', hina, atFinance(decidedBy(omar, bilal)), [bilal], false, 'principal_already_decided'],
  ])('%s', (_name, user, req, principals, allowed, code) => {
    expect(check(user, req, principals)).toMatchObject({ allowed, code });
  });

  test('a delegate is recorded as acting for the principal; own authority comes first', () => {
    expect(check(bilal, request(), [omar]).onBehalfOf._id).toEqual(omar._id);
    expect(check(hina, request(), [omar]).onBehalfOf).toBe(null);
  });
});

describe('which chain applies', () => {
  const policy = (name, priority, conditions, active = true) => ({
    name, priority, active, conditions: { categories: [], departments: [], minAmount: null, maxAmount: null, ...conditions },
  });
  const policies = [
    policy('fallback', 0, {}),
    policy('small', 10, { categories: ['purchase'], maxAmount: 5000 }),
    policy('large', 10, { categories: ['purchase'], minAmount: 5000 }),
    policy('hr only', 30, { departments: ['HR'] }),
    policy('off', 99, {}, false),
  ];
  test.each([
    [{ category: 'purchase', amount: 4999.99, department: 'Operations' }, 'small'],
    [{ category: 'purchase', amount: 5000, department: 'Operations' }, 'large'],
    [{ category: 'purchase', amount: 5000, department: 'HR' }, 'hr only'],
    [{ category: 'contract', amount: null, department: 'Operations' }, 'fallback'],
  ])('%o -> %s', (attributes, name) => expect(matchPolicy(policies, attributes).name).toBe(name));

  test('nothing matches', () => expect(matchPolicy([], { category: 'x', amount: 1, department: 'y' })).toBe(null));
});
