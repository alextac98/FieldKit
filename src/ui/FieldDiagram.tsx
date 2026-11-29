import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import type { ConeView, Snapshot } from '../core/session';
import { type FieldTemplate, fieldOffset } from '../core/templates';
import type { FieldSide, V2 } from '../core/types';
import { useTheme } from './theme';

/** What the diagram draws: a live snapshot, or a saved field (no step, no you). */
export interface DiagramData {
  cones: Pick<ConeView, 'spec' | 'state' | 'estField'>[];
  step?: Snapshot['step'];
  guidance?: Snapshot['guidance'];
  you?: Snapshot['you'];
  trailField?: V2[];
}

/**
 * Top-down field view, drawn the way you see it standing at corner A facing
 * corner B: A at the bottom, B at the top, the field to your left or right.
 * Positions are relative to the cones already placed, so it needs no compass.
 */
export function FieldDiagram({
  snapshot,
  template,
  side,
  width,
  height,
  fields = 1,
  gap = 0,
}: {
  snapshot: DiagramData | null;
  template: FieldTemplate;
  side: FieldSide;
  width: number;
  height: number;
  fields?: number;
  gap?: number;
}) {
  const t = useTheme();
  const L = template.length;
  const W = template.width;
  const TW = fields * W + (fields - 1) * gap;
  const margin = 6;
  const s = Math.min(width / (TW + 2 * margin), height / (L + 2 * margin));
  const ox = (width - (TW + 2 * margin) * s) / 2;
  const oy = (height - (L + 2 * margin) * s) / 2;
  const sx = (fy: number) => ox + (margin + (side === 'right' ? fy : TW - fy)) * s;
  const sy = (fx: number) => oy + (margin + L - fx) * s;
  const pt = (p: V2): V2 => [sx(p[1]), sy(p[0])];
  const clampPt = (p: V2): { p: V2; clamped: boolean } => {
    const x = Math.min(width - 8, Math.max(8, p[0]));
    const y = Math.min(height - 8, Math.max(8, p[1]));
    return { p: [x, y], clamped: x !== p[0] || y !== p[1] };
  };

  const step = snapshot?.step ?? null;
  const g = snapshot?.guidance ?? null;

  // Where to draw "you" in field coordinates.
  let youField: V2 | null = snapshot?.you?.field ?? null;
  if (!youField && snapshot?.you && step) {
    if (step.kind === 'anchor') youField = [0, 0];
    else if (g?.kind === 'direction') youField = [g.distance, 0];
  }
  const sigmaPx = Math.max(4, (snapshot?.you?.sigma ?? 0) * s);

  const ez = template.endZone;
  const coneR = Math.max(4, Math.min(9, 1.2 * s));

  const target = step ? snapshot?.cones.find((c) => c.spec.id === step.coneId) : undefined;
  let targetField: V2 | null = null;
  if (target) {
    if (step?.kind === 'revisit') targetField = target.estField ?? [target.spec.fx, target.spec.fy];
    else targetField = step?.target ?? [target.spec.fx, target.spec.fy];
  }
  // With several fields, labels would crowd the gaps: label only the field you're on.
  const activeField = target?.spec.field ?? null;
  const labelled = (field: number) => fields === 1 || field === activeField;
  const fieldIdx = Array.from({ length: fields }, (_, i) => i + 1);

  return (
    <Svg width={width} height={height} accessibilityLabel={fields > 1 ? `Diagram of ${fields} fields` : 'Field diagram'}>
      {fieldIdx.map((k) => {
        const y0 = fieldOffset(template, k, gap);
        const fieldX = Math.min(sx(y0), sx(y0 + W));
        return (
          <G key={`f-${k}`}>
            <Rect x={fieldX} y={sy(L)} width={W * s} height={L * s} fill={t.grass} />
            {ez > 0 && (
              <>
                <Rect x={fieldX} y={sy(L)} width={W * s} height={ez * s} fill={t.endZone} />
                <Rect x={fieldX} y={sy(ez)} width={W * s} height={ez * s} fill={t.endZone} />
                <Line x1={fieldX} x2={fieldX + W * s} y1={sy(ez)} y2={sy(ez)} stroke={t.grassLine} strokeWidth={1.5} />
                <Line x1={fieldX} x2={fieldX + W * s} y1={sy(L - ez)} y2={sy(L - ez)} stroke={t.grassLine} strokeWidth={1.5} />
              </>
            )}
            <Rect x={fieldX} y={sy(L)} width={W * s} height={L * s} fill="none" stroke={t.grassLine} strokeWidth={2} />
            {template.brick != null &&
              [ez + template.brick, L - ez - template.brick].map((bx) => (
                <G key={bx}>
                  <Line x1={sx(y0 + W / 2) - 4} x2={sx(y0 + W / 2) + 4} y1={sy(bx) - 4} y2={sy(bx) + 4} stroke={t.grassLine} strokeWidth={1.5} />
                  <Line x1={sx(y0 + W / 2) - 4} x2={sx(y0 + W / 2) + 4} y1={sy(bx) + 4} y2={sy(bx) - 4} stroke={t.grassLine} strokeWidth={1.5} />
                </G>
              ))}
            {fields > 1 && (
              <SvgText x={sx(y0 + W / 2)} y={sy(L) - 6} fontSize={12} fontWeight="700" fill={k === activeField ? t.accent : t.textMuted} textAnchor="middle">
                {`Field ${k}`}
              </SvgText>
            )}
          </G>
        );
      })}

      {/* Planned spots */}
      {snapshot?.cones.map((c) => {
        const [x, y] = pt([c.spec.fx, c.spec.fy]);
        const current = step?.coneId === c.spec.id;
        if (c.state === 'skipped') {
          return (
            <G key={`t-${c.spec.id}`}>
              <Line x1={x - 5} x2={x + 5} y1={y - 5} y2={y + 5} stroke={t.textMuted} strokeWidth={2} />
              <Line x1={x - 5} x2={x + 5} y1={y + 5} y2={y - 5} stroke={t.textMuted} strokeWidth={2} />
            </G>
          );
        }
        return (
          <Circle
            key={`t-${c.spec.id}`}
            cx={x}
            cy={y}
            r={current ? coneR + 5 : coneR}
            fill="none"
            stroke={current ? t.accent : t.grassLine}
            strokeWidth={current ? 3 : 1.5}
            strokeDasharray={current ? undefined : '3,3'}
          />
        );
      })}

      {/* Trail */}
      {snapshot?.trailField && snapshot.trailField.length > 1 && (
        <Polyline
          points={snapshot.trailField.map((p) => pt(p).join(',')).join(' ')}
          fill="none"
          stroke={t.you}
          strokeOpacity={0.5}
          strokeWidth={2}
        />
      )}

      {/* Line to target */}
      {youField && targetField && step?.kind !== 'anchor' && (
        <Line
          x1={clampPt(pt(youField)).p[0]}
          y1={clampPt(pt(youField)).p[1]}
          x2={pt(targetField)[0]}
          y2={pt(targetField)[1]}
          stroke={t.accent}
          strokeWidth={2}
          strokeDasharray="6,4"
        />
      )}

      {/* Placed cones */}
      {snapshot?.cones
        .filter((c) => c.state === 'placed')
        .map((c) => {
          const f = c.estField ?? [c.spec.fx, c.spec.fy];
          const [x, y] = pt(f);
          const r = coneR;
          return (
            <G key={`p-${c.spec.id}`}>
              <Path d={`M ${x} ${y - r} L ${x + r} ${y + r * 0.8} L ${x - r} ${y + r * 0.8} Z`} fill={t.accent} stroke="#000" strokeWidth={1} />
            </G>
          );
        })}

      {/* Labels */}
      {snapshot?.cones.filter((c) => labelled(c.spec.field)).map((c) => {
        const [x, y] = pt([c.spec.fx, c.spec.fy]);
        const local = c.spec.fy - fieldOffset(template, c.spec.field, gap);
        let left = side === 'right' ? local < W / 2 : local > W / 2;
        // A sideline facing a neighboring field: put the label inside its own field.
        const facesNeighbor = (local < W / 2 && c.spec.field > 1) || (local >= W / 2 && c.spec.field < fields);
        if (facesNeighbor) left = !left;
        const dx = c.spec.kind === 'brick' ? 12 : left ? -14 : 14;
        return (
          <SvgText
            key={`l-${c.spec.id}`}
            x={x + dx}
            y={y + 5}
            fontSize={13}
            fontWeight="700"
            fill={t.text}
            textAnchor={c.spec.kind === 'brick' ? 'start' : left ? 'end' : 'start'}>
            {c.spec.label}
          </SvgText>
        );
      })}

      {/* You */}
      {youField &&
        (() => {
          const { p, clamped } = clampPt(pt(youField));
          return (
            <G>
              {!clamped && <Circle cx={p[0]} cy={p[1]} r={sigmaPx} fill={t.you} fillOpacity={0.18} />}
              <Circle cx={p[0]} cy={p[1]} r={7} fill={t.you} stroke="#fff" strokeWidth={2.5} />
            </G>
          );
        })()}
    </Svg>
  );
}
