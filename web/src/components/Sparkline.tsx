import React from 'react';

interface SparklineProps {
  values: number[];
  color?: string;
  height?: number;
  width?: number;
}

export const Sparkline: React.FC<SparklineProps> = React.memo(
  ({ values, color = '#22d3ee', height = 20, width = 64 }) => {
    if (!values || values.length < 2) {
      return <div style={{ width, height }} className="opacity-30 border-b border-slate-700" />;
    }
    const pts = values.map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * width;
      const clamped = Math.max(0, Math.min(100, v));
      const y = height - (clamped / 100) * (height - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    return (
      <svg width={width} height={height} className="shrink-0 overflow-visible" aria-hidden="true">
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={pts.join(' ')}
        />
      </svg>
    );
  }
);
Sparkline.displayName = 'Sparkline';
