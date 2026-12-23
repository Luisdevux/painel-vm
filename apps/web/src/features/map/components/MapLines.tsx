import { useId, useState } from 'react';
import type { Curve, LinkLabel, MapLink } from '../lib/map-links';

export interface DrawnLink {
  link: MapLink;
  curve: Curve;
  title: string;
  isOn: boolean;
  isDim: boolean;
}

interface MapLinesProps {
  links: DrawnLink[];
  labels: LinkLabel[];
  width: number;
  height: number;
  isStill: boolean;
  isFirstDraw: boolean;
  onPick: (key: string) => void;
}

function Pulse({ path, isOn, index }: { path: string; isOn: boolean; index: number }) {
  const duration = isOn ? 3.4 : 6.5;
  const travel = isOn ? 0.6 : 0.42;
  const timing = {
    dur: `${duration}s`,
    begin: `${-((index * 1.37) % duration).toFixed(2)}s`,
    repeatCount: 'indefinite',
  };
  return (
    <circle r={isOn ? 2.6 : 2.1} opacity={0} style={{ fill: 'var(--map-flow)' }}>
      <animateMotion
        {...timing}
        path={path}
        calcMode="spline"
        keyPoints="0;1;1"
        keyTimes={`0;${travel};1`}
        keySplines=".4 0 .4 1;0 0 1 1"
      />
      <animate
        {...timing}
        attributeName="opacity"
        values="0;.95;.95;0;0"
        keyTimes={`0;${travel * 0.15};${travel * 0.85};${travel};1`}
      />
    </circle>
  );
}

export function MapLines({
  links,
  labels,
  width,
  height,
  isStill,
  isFirstDraw,
  onPick,
}: MapLinesProps) {
  const id = useId();
  const [className] = useState(
    () =>
      `map-lines absolute left-0 top-0 overflow-visible pointer-events-none${isFirstDraw ? ' map-lines-first' : ''}`,
  );

  return (
    <>
      <svg width={width} height={height} className={`${className} z-[1]`}>
        <defs>
          {(['line', 'on'] as const).map((kind) => (
            <marker
              key={kind}
              id={`${id}${kind}`}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path
                d="M0 0L8 4L0 8z"
                style={{ fill: kind === 'on' ? 'var(--foreground)' : 'var(--map-line)' }}
              />
            </marker>
          ))}
        </defs>
        {links.map(({ link, curve, title, isOn, isDim }, index) => (
          <g key={link.key}>
            <path
              className="map-hit"
              data-link={link.key}
              d={curve.path}
              tabIndex={0}
              role="button"
              aria-label={`Ligação: ${title}`}
              onClick={() => onPick(link.key)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                onPick(link.key);
              }}
            >
              <title>{title}</title>
            </path>
            <path
              className="map-line"
              data-on={isOn || undefined}
              data-dim={isDim || undefined}
              data-guess={!link.isConfirmed || undefined}
              d={curve.path}
              markerEnd={isDim ? undefined : `url(#${id}${isOn ? 'on' : 'line'})`}
            />
            {isOn && link.isConfirmed && link.isActive && (
              <path className="map-dashes" d={curve.path} />
            )}
            {link.isActive && link.isConfirmed && !isDim && !isStill && (
              <Pulse path={curve.path} isOn={isOn} index={index} />
            )}
          </g>
        ))}
      </svg>
      <svg width={width} height={height} aria-hidden="true" className={`${className} z-[3]`}>
        {labels.map((label) => (
          <text
            key={label.key}
            className="map-label"
            x={label.x}
            y={label.y}
            textAnchor={label.anchor}
          >
            {label.text}
          </text>
        ))}
      </svg>
    </>
  );
}
