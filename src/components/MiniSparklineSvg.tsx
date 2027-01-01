'use client';

interface SparklinePoint {
  date: string;
  value: number;
}

interface MiniSparklineSvgProps {
  points: readonly SparklinePoint[];
  strokeColor?: string;
  fillColor?: string;
  ariaLabel: string;
  height?: number;
}

export function MiniSparklineSvg({
  points,
  strokeColor = '#10b981',
  fillColor = 'rgba(16, 185, 129, 0.14)',
  ariaLabel,
  height = 56,
}: MiniSparklineSvgProps) {
  if (points.length === 0) {
    return null;
  }

  const width = 240;
  const padX = 10;
  const padY = 10;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const values = points.map((p) => p.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = maxVal - minVal;

  const coords = points.map((point, index) => {
    const x =
      points.length === 1
        ? width / 2
        : padX + (index / (points.length - 1)) * innerW;
    const y =
      range <= 1e-6
        ? height / 2
        : padY + (1 - (point.value - minVal) / range) * innerH;
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...point };
  });

  const polylineStr = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const areaPath =
    coords.length >= 2
      ? `M ${first.x} ${height - padY} L ${coords
          .map((c) => `${c.x} ${c.y}`)
          .join(' L ')} L ${last.x} ${height - padY} Z`
      : '';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full overflow-visible"
      role="img"
      aria-label={ariaLabel}
    >
      <line
        x1={padX}
        y1={height - padY}
        x2={width - padX}
        y2={height - padY}
        stroke="rgba(255,255,255,0.08)"
        strokeWidth="1"
      />
      {areaPath ? <path d={areaPath} fill={fillColor} /> : null}
      {coords.length >= 2 ? (
        <polyline
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylineStr}
        />
      ) : null}
      {coords.map((coord, idx) => {
        const isLast = idx === coords.length - 1;
        return (
          <circle
            key={`${coord.date}_${idx}`}
            cx={coord.x}
            cy={coord.y}
            r={isLast ? 3.8 : 2.3}
            fill={isLast ? strokeColor : '#18181d'}
            stroke={strokeColor}
            strokeWidth={isLast ? 1.5 : 1.6}
          />
        );
      })}
    </svg>
  );
}
