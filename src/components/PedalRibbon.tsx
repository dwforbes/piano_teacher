import React, { useMemo } from 'react';
import { Footprints, X } from 'lucide-react';
import { ChordSpan } from '../engine/chordAnalyzer';
import { evaluatePedalTimeline } from '../engine/pedalAnalyzer';
import { MeasureInfo, RecordedPedalEvent } from '../types/music';

interface PedalRibbonProps {
  pedalEvents: RecordedPedalEvent[];
  sustainDown: boolean;
  chordSpans: ChordSpan[];
  measures: MeasureInfo[];
  loopStartBeat: number;
  loopEndBeat: number;
  currentBeat: number | null;
  onDismiss: () => void;
}

const SEG_COLORS: Record<string, string> = {
  clean_syncopated: '#22c55e',
  harmonic_mud: '#ef4444',
  dry_gap: '#f59e0b',
  pedal_up: 'rgba(100, 116, 139, 0.2)',
};

export const PedalRibbon: React.FC<PedalRibbonProps> = ({
  pedalEvents,
  sustainDown,
  chordSpans,
  measures,
  loopStartBeat,
  loopEndBeat,
  currentBeat,
  onDismiss,
}) => {
  const analysis = useMemo(
    () => evaluatePedalTimeline(pedalEvents, chordSpans, measures, loopStartBeat, loopEndBeat),
    [pedalEvents, chordSpans, measures, loopStartBeat, loopEndBeat],
  );

  const span = Math.max(0.5, loopEndBeat - loopStartBeat);
  const W = 580;
  const H = 34;
  const padL = 8;
  const padR = 8;
  const usableW = W - padL - padR;

  const xForBeat = (b: number) =>
    padL + Math.max(0, Math.min(1, (b - loopStartBeat) / span)) * usableW;

  return (
    <div className="pedal-ribbon-strip" role="region" aria-label="Sustain pedal syncopation guide">
      <div className="pedal-ribbon-meta">
        <span className={`pedal-live-badge ${sustainDown ? 'is-down' : ''}`}>
          <Footprints size={12} /> {sustainDown ? 'PEDAL DOWN' : 'PEDAL UP'}
        </span>
        {analysis.cleanChanges + analysis.muddyChanges + analysis.dryGaps > 0 && (
          <span className="pedal-clarity-score">
            Clarity: <strong>{analysis.clarityScore}%</strong>
          </span>
        )}
        <span className="pedal-ribbon-tip">{analysis.tip}</span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="pedal-ribbon-svg"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {/* Background track */}
        <rect
          x={padL}
          y={15}
          width={usableW}
          height={12}
          rx={3}
          fill="rgba(30, 41, 59, 0.85)"
        />

        {/* Colored pedal segments */}
        {analysis.segments.map((seg, i) => {
          const x1 = xForBeat(seg.startBeat);
          const x2 = xForBeat(seg.endBeat);
          const w = Math.max(2, x2 - x1);
          const y = seg.status === 'pedal_up' ? 23 : 15;
          const h = seg.status === 'pedal_up' ? 3 : 12;
          return (
            <rect
              key={i}
              x={x1}
              y={y}
              width={w}
              height={h}
              rx={2}
              fill={SEG_COLORS[seg.status] ?? SEG_COLORS.pedal_up}
              fillOpacity={seg.status === 'pedal_up' ? 0.45 : 0.85}
            />
          );
        })}

        {/* Harmonic chord change markers */}
        {analysis.chordMarkers.map((cm, idx) => {
          const x = xForBeat(cm.beat);
          const stroke =
            cm.outcome === 'mud'
              ? '#f87171'
              : cm.outcome === 'dry'
                ? '#fbbf24'
                : cm.outcome === 'clean'
                  ? '#4ade80'
                  : '#94a3b8';
          return (
            <g key={`${cm.beat}_${idx}`}>
              <line
                x1={x}
                x2={x}
                y1={11}
                y2={H - 3}
                stroke={stroke}
                strokeWidth={1.2}
                strokeDasharray="2 2"
              />
              <text x={Math.min(W - 34, x + 2)} y={10} fontSize="8" fill={stroke} fontWeight="700">
                {cm.label}
              </text>
            </g>
          );
        })}

        {/* Live playhead */}
        {currentBeat !== null && currentBeat >= loopStartBeat && currentBeat <= loopEndBeat && (
          <line
            x1={xForBeat(currentBeat)}
            x2={xForBeat(currentBeat)}
            y1={2}
            y2={H - 2}
            stroke="#38bdf8"
            strokeWidth={1.8}
          />
        )}
      </svg>

      <button
        type="button"
        className="btn btn-icon timing-bias-close"
        onClick={onDismiss}
        title="Hide Sustain Pedal Guide"
      >
        <X size={13} />
      </button>
    </div>
  );
};
