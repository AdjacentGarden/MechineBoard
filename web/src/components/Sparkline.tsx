import React, { useId } from 'react';

interface SparklineProps {
  values: number[];
  color?: string;
  height?: number;
  width?: number;
}

export const Sparkline: React.FC<SparklineProps> = React.memo(
  ({ values, color = '#0071E3', height = 20, width = 64 }) => {
    const gradId = useId();

    if (!values || values.length < 2) {
      return <div style={{ width, height }} className="border-b border-black/10" />;
    }

    const pts = values.map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * width;
      const clamped = Math.max(0, Math.min(100, v));
      const y = height - (clamped / 100) * (height - 3) - 1.5;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const areaPoints = `0,${height} ${pts.join(' ')} ${width},${height}`;

    return (
      <svg width={width} height={height} className="shrink-0 overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <polygon fill={`url(#${gradId})`} points={areaPoints} />
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={pts.join(' ')}
        />
      </svg>
    );
  }
);
Sparkline.displayName = 'Sparkline';
