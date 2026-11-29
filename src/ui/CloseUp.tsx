import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import type { Guidance } from '../core/session';
import type { FieldSide, UnitSystem } from '../core/types';
import { formatDistance } from '../core/units';
import { useTheme } from './theme';

/**
 * Zoomed-in view for the last few meters, oriented like the field diagram
 * (B end up). The target is the crosshair in the middle; the shaded circle is
 * "good enough" — inside it, more nudging is below what GPS can resolve.
 */
export function CloseUp({
  guidance,
  side,
  units,
  size,
}: {
  guidance: Guidance;
  side: FieldSide;
  units: UnitSystem;
  size: number;
}) {
  const t = useTheme();
  if (guidance.kind === 'anchor') return null;

  // You relative to the target, in field axes (x toward B, y into the field).
  let rel: [number, number];
  let oneD = false;
  if (guidance.kind === 'direction') {
    rel = [-guidance.remaining, 0];
    oneD = true;
  } else if (guidance.offsetField) {
    rel = [-guidance.offsetField[0], -guidance.offsetField[1]];
  } else {
    return null;
  }
  const dist = Math.hypot(rel[0], rel[1]);
  const R = Math.max(2, Math.min(6, dist * 1.4));
  const s = size / 2 / R;
  const c = size / 2;
  const toScreen = (fx: number, fy: number): [number, number] => [c + (side === 'right' ? fy : -fy) * s, c - fx * s];
  const [yx, yy] = toScreen(rel[0], rel[1]);
  const tol = guidance.tolerance;
  const grid: number[] = [];
  for (let v = -Math.floor(R); v <= Math.floor(R); v++) grid.push(v);

  // Arrow from you toward the target.
  const ang = Math.atan2(c - yy, c - yx);
  const len = Math.min(dist * s - 10, size * 0.3);
  const ax = yx + Math.cos(ang) * len;
  const ay = yy + Math.sin(ang) * len;
  const head = 10;

  return (
    <Svg width={size} height={size} accessibilityLabel="Close-up placement view">
      <Circle cx={c} cy={c} r={size / 2 - 1} fill={t.grass} />
      {grid.map((v) => (
        <G key={v}>
          {!oneD && <Line x1={c + v * s} x2={c + v * s} y1={0} y2={size} stroke={t.grassLine} strokeOpacity={0.18} />}
          <Line x1={0} x2={size} y1={c + v * s} y2={c + v * s} stroke={t.grassLine} strokeOpacity={0.18} />
        </G>
      ))}
      {oneD ? (
        <>
          <Line x1={0} x2={size} y1={c - tol * s} y2={c - tol * s} stroke={t.good} strokeOpacity={0.6} strokeWidth={2} />
          <Line x1={0} x2={size} y1={c + tol * s} y2={c + tol * s} stroke={t.good} strokeOpacity={0.6} strokeWidth={2} />
          <Line x1={0} x2={size} y1={c} y2={c} stroke={t.accent} strokeWidth={3} />
        </>
      ) : (
        <>
          <Circle cx={c} cy={c} r={tol * s} fill={t.good} fillOpacity={0.25} stroke={t.good} strokeWidth={2} />
          <Line x1={c - 14} x2={c + 14} y1={c} y2={c} stroke={t.accent} strokeWidth={3} />
          <Line x1={c} x2={c} y1={c - 14} y2={c + 14} stroke={t.accent} strokeWidth={3} />
        </>
      )}
      {dist * s > 24 && (
        <G>
          <Line x1={yx} y1={yy} x2={ax} y2={ay} stroke={t.text} strokeWidth={4} strokeLinecap="round" />
          <Path
            d={`M ${ax + Math.cos(ang) * head} ${ay + Math.sin(ang) * head} L ${ax + Math.cos(ang + 2.4) * head} ${ay + Math.sin(ang + 2.4) * head} L ${ax + Math.cos(ang - 2.4) * head} ${ay + Math.sin(ang - 2.4) * head} Z`}
            fill={t.text}
          />
        </G>
      )}
      <Circle cx={yx} cy={yy} r={9} fill={t.you} stroke="#fff" strokeWidth={3} />
      <SvgText x={c} y={18} fontSize={13} fontWeight="700" fill={t.grassLine} textAnchor="middle">
        ▲ B end
      </SvgText>
      {/* Bottom-left corner sits outside the round view, on the page background. */}
      <SvgText x={4} y={size - 6} fontSize={12} fill={t.textMuted} textAnchor="start">
        {`Grid: ${formatDistance(1, units)}`}
      </SvgText>
    </Svg>
  );
}
