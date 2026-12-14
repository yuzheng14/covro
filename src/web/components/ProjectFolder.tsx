import { useId } from 'react';

const colors = [
  ['#a3e8cb', '#40b38c', '#167859'],
  ['#bdd9ff', '#70a0ec', '#4069b6'],
  ['#ffe6ac', '#ebb35e', '#b5782f'],
] as const;

export function ProjectFolder({ projectId, size = 20 }: { projectId?: string; size?: number }) {
  const id = useId();
  // Derive a stable tint from identity, independent of display order and filtering.
  let hash = 0;
  for (const char of projectId ?? '') hash = (31 * hash + char.charCodeAt(0)) >>> 0;
  const [start, end, tab] = projectId
    ? colors[hash % colors.length]!
    : ['#d5dce3', '#a7b2be', '#657180'];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={start} />
          <stop offset="1" stopColor={end} />
        </linearGradient>
      </defs>
      <path d="M2 6Q2 3 5 3H9L12 6H19Q22 6 22 9V18H2Z" fill={tab} />
      <path d="M4 11V8L20 7V13" fill="white" />
      <path
        d="M1 11Q1 9 3 9H21Q23 9 23 11L22 18Q22 21 19 21H5Q2 21 2 18Z"
        fill={`url(#${id})`}
        stroke={end}
        strokeWidth=".6"
      />
    </svg>
  );
}
