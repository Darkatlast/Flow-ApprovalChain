// The policy engine: pure functions, no database. Everything about "who may decide" is here.

const DENIALS = {
  inactive: 'This account is deactivated.',
  closed: 'This request is no longer waiting for a decision.',
  admin_cannot_approve: 'Administrators run the platform and can never approve requests.',
  self_approval: 'You submitted this request, so someone else has to decide it.',
  already_decided: 'You already decided an earlier step of this request. Each step needs a different person.',
  delegate_of_submitter: 'You are standing in for the person who submitted this request, so you cannot decide it for them.',
  principal_already_decided: 'The person you are standing in for already took part in this request.',
  not_your_step: 'This step is waiting for someone else.',
};

/** Denials that mean someone tried to get around separation of duties, not just the wrong queue. */
export const SEPARATION_CODES = ['admin_cannot_approve', 'self_approval', 'already_decided', 'delegate_of_submitter', 'principal_already_decided'];

const deny = (code) => ({ allowed: false, code, reason: DENIALS[code], onBehalfOf: null });

/** Role plus attributes: does this person hold the authority this step asks for? */
export const holdsAuthority = (person, step, request) =>
  person.active && person.role === step.role && (!step.sameDepartment || person.department === request.department);

/**
 * May `user` decide the current step of `request`?
 * `principals` are the people who have an active delegation to `user`.
 */
export function evaluate({ user, request, principals = [] }) {
  if (!user.active) return deny('inactive');
  if (request.status !== 'pending') return deny('closed');
  if (user.role === 'admin') return deny('admin_cannot_approve');

  const step = request.steps[request.currentStep];
  const principal = [user, ...principals].filter((person) => holdsAuthority(person, step, request));
  if (!principal.length) return deny('not_your_step');

  const id = (person) => String(person._id);
  const involved = new Set(request.steps.flatMap((s) => [s.decidedBy?.id, s.onBehalfOf?.id]).filter(Boolean));
  if (id(user) === request.submittedBy.id) return deny('self_approval');
  if (involved.has(id(user))) return deny('already_decided');

  let refusal = null;
  for (const person of principal) {
    if (id(person) === request.submittedBy.id) refusal ??= 'delegate_of_submitter';
    else if (involved.has(id(person))) refusal ??= 'principal_already_decided';
    else return { allowed: true, code: 'ok', reason: null, onBehalfOf: person === user ? null : person };
  }
  return deny(refusal);
}

/** Highest priority active policy whose conditions all hold. An empty condition matches anything. */
export function matchPolicy(policies, { category, amount, department }) {
  const matches = ({ active, conditions: c }) =>
    active
    && (!c.categories.length || c.categories.includes(category))
    && (!c.departments.length || c.departments.includes(department))
    && (c.minAmount === null || (amount ?? 0) >= c.minAmount)
    && (c.maxAmount === null || (amount ?? 0) < c.maxAmount);
  return policies.filter(matches).sort((a, b) => b.priority - a.priority)[0] ?? null;
}

/**
 * Who could decide each step, if `submitter` sent this in. A step is staffed only when there are
 * enough different people for every step that asks for the same authority.
 */
export function staffChain({ steps, people, submitter, department }) {
  const needed = new Map();
  return steps.map((step) => {
    const candidates = people.filter(
      (person) => holdsAuthority(person, step, { department }) && String(person._id) !== String(submitter._id),
    );
    const key = `${step.role}:${step.sameDepartment}`;
    needed.set(key, (needed.get(key) ?? 0) + 1);
    return { ...step, candidates, staffed: candidates.length >= needed.get(key) };
  });
}
