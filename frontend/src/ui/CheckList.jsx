import { CircleCheck, CircleX } from 'lucide-react';

export function CheckList({ checks }) {
  return (
    <ul className="checks">
      {checks.map((c) => (
        <li key={c.id}>
          {c.ok ? <CircleCheck size={17} className="good-text" role="img" aria-label="Passed" /> : <CircleX size={17} className="bad-text" role="img" aria-label="Failed" />}
          <div><span>{c.label}</span><small>{c.detail}</small></div>
        </li>
      ))}
    </ul>
  );
}
