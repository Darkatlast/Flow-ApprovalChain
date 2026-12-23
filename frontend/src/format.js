const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export const formatDateTime = (value) => (value ? dateTime.format(new Date(value)) : '');
export const formatDate = (value) => (value ? dateOnly.format(new Date(value)) : '');

export function formatAgo(value) {
  const seconds = (new Date(value) - Date.now()) / 1000;
  for (const [unit, size] of [['day', 86_400], ['hour', 3600], ['minute', 60]]) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

export const formatMoney = (amount, currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);

export const formatBytes = (n) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

export const ROLES = { employee: 'Employee', manager: 'Manager', finance: 'Finance', director: 'Director', admin: 'Administrator' };
export const APPROVER_ROLES = ['manager', 'finance', 'director'];
export const CATEGORIES = { purchase: 'Purchase', expense: 'Expense', contract: 'Contract', hr: 'HR', other: 'Other' };
export const STATUSES = { pending: 'In progress', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' };

const ACTIONS = {
  'system.initialised': 'Platform set up',
  'system.demo_data_created': 'Demo data created',
  'auth.signed_in': 'Signed in',
  'auth.signed_out': 'Signed out',
  'auth.sign_in_failed': 'Sign-in failed',
  'account.password_changed': 'Changed their password',
  'account.authenticator_added': 'Added an authenticator app',
  'account.passkey_added': 'Added a passkey',
  'account.passkey_removed': 'Removed a passkey',
  'user.created': 'Created an account',
  'user.updated': 'Changed an account',
  'user.password_reset': 'Reset a password',
  'user.mfa_reset': 'Reset identity checks',
  'policy.created': 'Created a policy',
  'policy.updated': 'Changed a policy',
  'policy.deleted': 'Deleted a policy',
  'delegation.created': 'Delegated approvals',
  'delegation.revoked': 'Ended a delegation',
  'request.submitted': 'Submitted the request',
  'request.withdrawn': 'Withdrew the request',
  'request.decision_blocked': 'Blocked by separation of duties',
  'request.step_approved': 'Approved and signed',
  'request.step_rejected': 'Rejected and signed',
  'request.approved': 'Request approved',
  'request.rejected': 'Request rejected',
  'approval.identity_confirmed': 'Confirmed their identity',
  'approval.identity_check_failed': 'Failed an identity check',
  'document.viewed': 'Opened the document',
  'document.tampered': 'Changed document detected',
  'evidence.exported': 'Exported the evidence pack',
  'alert.reviewed': 'Reviewed an alert',
  'audit.verified': 'Verified the audit chain',
  'audit.verification_failed': 'Audit chain verification failed',
};
export const actionLabel = (action) => ACTIONS[action] ?? action;
export const isAlarming = (action) => /failed|blocked|tampered/.test(action);
