import type { HourlyPoint } from '../types';
import { formatValue } from '../types';

interface Props {
  points: HourlyPoint[];
  field: 'temperature' | 'usAqi' | 'pm25';
  label: string;
  unit: string;
  color: string;
}

export function Chart({ points, field, label, unit, color }: Props) {
  const values = points.map((p) => p[field]).filter((v): v is number => v !== null);
  if (!values.length) return <p className="muted">No hourly data available.</p>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const low = field === 'temperature' ? Math.floor(min - 1) : Math.min(0, min);
  const high = max === low ? low + 1 : Math.ceil(max + (max - low) * 0.1);
  const width = 720, height = 220, left = 42, right = 16, top = 14, bottom = 34;
  const x = (i: number) => left + (points.length === 1 ? 0 : (i / (points.length - 1)) * (width - left - right));
  const y = (v: number) => top + (1 - (v - low) / (high - low)) * (height - top - bottom);

  let path = '';
  let drawing = false;
  points.forEach((p, i) => {
    const v = p[field];
    if (v === null) {
      drawing = false;
    } else {
      path += (drawing ? ' L ' : ' M ') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
      drawing = true;
    }
  });

  return (
    <svg className="chart" viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label={label + ' over the next 24 hours'}>
      {[0, 1, 2, 3].map((i) => {
        const v = low + ((high - low) * i) / 3;
        return (
          <g key={i}>
            <line x1={left} x2={width - right} y1={y(v)} y2={y(v)} stroke="#e6ece8" />
            <text x={left - 8} y={y(v) + 4} textAnchor="end">{Math.round(v)}</text>
          </g>
        );
      })}
      <path d={path.trim()} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => {
        const v = p[field];
        return (
          <g key={p.time}>
            {v !== null && <circle cx={x(i)} cy={y(v)} r="3" fill={color}><title>{p.time.slice(11, 16) + ': ' + formatValue(v, unit)}</title></circle>}
            {i % 4 === 0 && <text x={x(i)} y={height - 8} textAnchor="middle">{p.time.slice(11, 16)}</text>}
          </g>
        );
      })}
    </svg>
  );
}
