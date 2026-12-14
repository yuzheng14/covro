import { useId } from 'react';
import type { PreviewMode } from '../../shared/preview-access';

const colors = {
  standard: ['#a4ebcf', '#51bb96', '#13765d'],
  custom: ['#b5d5ff', '#739ef0', '#375ab9'],
  full: ['#ffdb9a', '#f6aa50', '#a85515'],
};

export function PreviewModeIcon({ mode }: { mode: PreviewMode }) {
  const id = useId();
  const [light, mid, dark] = colors[mode];
  return (
    <svg className="preview-illustration" viewBox="0 0 80 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".3" y2="1">
          <stop stopColor={light} />
          <stop offset="1" stopColor={mid} />
        </linearGradient>
      </defs>
      {mode === 'full' ? (
        <>
          <path d="M10 37 17 15Q18 11 23 11H54Q59 11 60 15L67 37V47H10Z" fill={mid} />
          <path d="M11 37 18 16Q19 13 23 13H54Q58 13 59 16L66 37Z" fill={`url(#${id})`} />
          <rect x="10" y="33" width="57" height="19" rx="6" fill={dark} />
          <path d="M18 42.5H32" stroke={light} strokeWidth="3" strokeLinecap="round" />
          <path
            d="M53 39V32a8 8 0 0 1 16 0"
            stroke="#754121"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <rect
            x="48"
            y="38"
            width="25"
            height="20"
            rx="5"
            fill={`url(#${id})`}
            stroke="#fff"
            strokeOpacity=".5"
          />
          <path d="M60.5 46v4" stroke="#754121" strokeWidth="4" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M10 15Q10 9 16 9H29C34 9 34 15 39 15H59Q65 15 65 21V47H10Z" fill={dark} />
          <rect
            x="15"
            y="19"
            width="45"
            height="24"
            rx="3"
            fill="white"
            transform="rotate(-6 15 19)"
          />
          <rect x="14" y="21" width="48" height="24" rx="3" fill={light} />
          <path
            d="M7 29Q6.5 24 12 24H63Q69 24 68 30L65 48Q64 54 58 54H17Q11 54 10 48Z"
            fill={`url(#${id})`}
            stroke="#fff"
            strokeOpacity=".45"
          />
          {mode === 'standard' ? (
            <>
              <path
                d="M60 31Q66 35 73 36V45Q73 55 60 60Q47 55 47 45V36Q54 35 60 31Z"
                fill={dark}
                stroke="white"
                strokeOpacity=".75"
                strokeWidth="1.5"
              />
              <path
                d="m54 45 4 4 8-8"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          ) : (
            <>
              <circle
                cx="60"
                cy="46"
                r="13"
                fill={dark}
                stroke="white"
                strokeOpacity=".75"
                strokeWidth="1.5"
              />
              <path d="M54 46H66M60 40V52" stroke="white" strokeWidth="3" strokeLinecap="round" />
            </>
          )}
        </>
      )}
    </svg>
  );
}
