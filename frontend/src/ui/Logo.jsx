export function Logo({ size = 26 }) {
  return (
    <span className="logo">
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" fill="none" strokeWidth="3.4">
        <rect x="2" y="10" width="16" height="12" rx="6" stroke="#14b8a6" />
        <rect x="14" y="10" width="16" height="12" rx="6" stroke="currentColor" />
      </svg>
      ApprovalChain
    </span>
  );
}
