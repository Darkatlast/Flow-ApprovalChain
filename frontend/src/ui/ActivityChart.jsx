import { useState } from 'react';

const HEIGHT = 150;
const BAND = 40;
const BAR = 20;
const LEFT = 30;
const shortDay = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** A bar with rounded top corners only: bars grow from the baseline. */
const roundedTop = (x, y, h) => {
  const r = Math.min(4, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + BAR - r}Q${x + BAR},${y} ${x + BAR},${y + r}V${y + h}Z`;
};

export function ActivityChart({ days }) {
  const [active, setActive] = useState(null);
  const tick = Math.max(1, Math.ceil(Math.max(...days.map((d) => d.approved + d.rejected)) / 4));
  const y = (n) => HEIGHT - (n / (tick * 4)) * HEIGHT;
  const width = LEFT + days.length * BAND;
  const current = active === null ? null : days[active];

  return (
    <figure className="chart">
      <div className="legend"><span><i className="swatch swatch-approved" />Approved</span><span><i className="swatch swatch-rejected" />Rejected</span></div>
      <div className="chart-area">
        <svg viewBox={`0 -8 ${width} ${HEIGHT + 34}`} role="img" aria-label="Decisions per day over the last 14 days. The same numbers are in the table below.">
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}><line className="grid" x1={LEFT} x2={width} y1={y(i * tick)} y2={y(i * tick)} /><text className="axis" x={LEFT - 8} y={y(i * tick) + 4} textAnchor="end">{i * tick}</text></g>
          ))}
          {days.map((d, i) => {
            const x = LEFT + i * BAND + (BAND - BAR) / 2;
            const base = y(d.approved);
            const gap = d.approved && d.rejected ? 2 : 0;
            return (
              <g key={d.day} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}>
                <rect className={`hit ${active === i ? 'hit-on' : ''}`} x={LEFT + i * BAND} y={-8} width={BAND} height={HEIGHT + 8} />
                {d.approved > 0 && (d.rejected ? <rect className="bar-approved" x={x} y={base} width={BAR} height={HEIGHT - base} /> : <path className="bar-approved" d={roundedTop(x, base, HEIGHT - base)} />)}
                {d.rejected > 0 && <path className="bar-rejected" d={roundedTop(x, y(d.approved + d.rejected), base - y(d.approved + d.rejected) - gap)} />}
                {(days.length - 1 - i) % 3 === 0 && <text className="axis" x={x + BAR / 2} y={HEIGHT + 20} textAnchor="middle">{shortDay(d.day)}</text>}
              </g>
            );
          })}
        </svg>
        {current && (
          <div className="tooltip" style={{ left: `${Math.min(82, Math.max(18, ((LEFT + (active + 0.5) * BAND) / width) * 100))}%` }}>
            <strong>{shortDay(current.day)}</strong>
            <span><i className="swatch swatch-approved" />{current.approved} approved</span>
            <span><i className="swatch swatch-rejected" />{current.rejected} rejected</span>
          </div>
        )}
      </div>
      <details>
        <summary>Show as a table</summary>
        <table className="table"><thead><tr><th>Day</th><th className="num">Approved</th><th className="num">Rejected</th></tr></thead>
          <tbody>{days.map((d) => <tr key={d.day}><td>{shortDay(d.day)}</td><td className="num">{d.approved}</td><td className="num">{d.rejected}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}
