import React from 'react';
import { Headphones, Play, Square, X } from 'lucide-react';
import { LoopAttemptSummary, RecordedTake } from '../types/music';
import { getTimingWindow } from '../engine/scoringEngine';
import { TakePlaybackMode } from '../engine/takePlayer';

interface TimingBiasStripProps {
  summary: LoopAttemptSummary;
  recordedTake?: RecordedTake | null;
  takePlaybackMode?: TakePlaybackMode;
  onPlayTake?: (mode: 'user' | 'reference') => void;
  onStopTake?: () => void;
  onDismiss: () => void;
}

/**
 * Compact Rushing vs. Dragging timeline plotted right after a Rhythm / Rhythm-Tap pass.
 * Each dot is a beat/note onset: above center = Early (rushing), below center = Late (dragging).
 */
export const TimingBiasStrip: React.FC<TimingBiasStripProps> = ({
  summary,
  recordedTake,
  takePlaybackMode = 'idle',
  onPlayTake,
  onStopTake,
  onDismiss,
}) => {
  const points = summary.timingPoints;
  if (!points || points.length === 0) return null;

  const { perfectMs, maxWindowMs } = getTimingWindow(summary.tempoPercent, summary.bpm);
  const clampMs = Math.max(180, Math.min(360, maxWindowMs));

  const W = 560;
  const H = 44;
  const padL = 46;
  const padR = 14;
  const midY = H / 2;
  const usableW = W - padL - padR;
  const halfH = H / 2 - 5;

  const yForMs = (ms: number) => {
    const clamped = Math.max(-clampMs, Math.min(clampMs, ms));
    return midY + (clamped / clampMs) * halfH;
  };
  const perfectHalfH = (perfectMs / clampMs) * halfH;

  // Compute an actionable 1-line diagnosis
  const avg = summary.avgOffsetMs;
  const earlyCount = points.filter((p) => p.status === 'early').length;
  const lateCount = points.filter((p) => p.status === 'late').length;
  const missedCount = points.filter((p) => p.status === 'missed').length;

  let diagnosis = 'Locked right in the pocket — steady pulse!';
  if (missedCount > points.length * 0.25) {
    diagnosis = `${missedCount} missed onsets — try slowing Tempo by -10% or using Rhythm Tap first.`;
  } else if (avg <= -22 || (earlyCount >= 3 && earlyCount > lateCount * 1.5)) {
    diagnosis = `Tending to rush (${avg}ms avg) — try Drop-Out Metronome to anchor internal pulse.`;
  } else if (avg >= 22 || (lateCount >= 3 && lateCount > earlyCount * 1.5)) {
    diagnosis = `Tending to drag (+${avg}ms avg) — keep eyes 1–2 beats ahead on transitions.`;
  } else if (summary.meanAbsOffsetMs > perfectMs) {
    diagnosis = `Mixed early/late (±${summary.meanAbsOffsetMs}ms) — try & Ticks to tighten subdivision.`;
  }

  // Locate measure change markers for subtle vertical ticks
  const measureTicks: Array<{ idx: number; mNum: number }> = [];
  let prevM: number | null = null;
  points.forEach((p, idx) => {
    if (p.measureNumber !== prevM) {
      measureTicks.push({ idx, mNum: p.measureNumber });
      prevM = p.measureNumber;
    }
  });

  const xForIdx = (idx: number) =>
    points.length <= 1 ? padL + usableW / 2 : padL + (idx / (points.length - 1)) * usableW;

  return (
    <div className="timing-bias-strip" role="region" aria-label="Timing bias summary">
      <div className="timing-bias-meta">
        <span className="timing-bias-title">
          {summary.rhythmTapOnly ? 'Rhythm Tap' : 'Timing Bias'}:{' '}
          <strong>
            {avg >= 0 ? '+' : ''}
            {avg}ms
          </strong>{' '}
          <span className="muted">(±{summary.meanAbsOffsetMs}ms)</span>
        </span>
        <span className="timing-bias-hint">{diagnosis}</span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="timing-bias-svg"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {/* Early / Late labels on left gutter */}
        <text x={4} y={11} fontSize="8" fontWeight="700" fill="#fbbf24">
          EARLY
        </text>
        <text x={4} y={midY + 3} fontSize="8" fontWeight="700" fill="#34d399">
          0ms
        </text>
        <text x={4} y={H - 4} fontSize="8" fontWeight="700" fill="#fb923c">
          LATE
        </text>

        {/* Green ±perfectMs corridor */}
        <rect
          x={padL}
          y={midY - perfectHalfH}
          width={usableW}
          height={perfectHalfH * 2}
          fill="rgba(34, 197, 94, 0.13)"
          rx={2}
        />

        {/* Center 0ms line */}
        <line
          x1={padL}
          x2={W - padR}
          y1={midY}
          y2={midY}
          stroke="rgba(148, 163, 184, 0.45)"
          strokeWidth={1}
          strokeDasharray="3 2"
        />

        {/* Measure boundary markers */}
        {measureTicks.map(({ idx, mNum }) => {
          const x = xForIdx(idx);
          return (
            <g key={`m_${mNum}_${idx}`}>
              <line
                x1={x}
                x2={x}
                y1={3}
                y2={H - 3}
                stroke="rgba(148, 163, 184, 0.22)"
                strokeWidth={0.8}
              />
              <text x={x + 2} y={9.5} fontSize="7.5" fill="rgba(148, 163, 184, 0.65)">
                m.{mNum}
              </text>
            </g>
          );
        })}

        {/* Individual onset dots */}
        {points.map((p, idx) => {
          const x = xForIdx(idx);
          if (p.status === 'missed') {
            return (
              <g key={idx}>
                <line
                  x1={x - 2.5}
                  x2={x + 2.5}
                  y1={midY - 2.5}
                  y2={midY + 2.5}
                  stroke="#ef4444"
                  strokeWidth={1.6}
                />
                <line
                  x1={x - 2.5}
                  x2={x + 2.5}
                  y1={midY + 2.5}
                  y2={midY - 2.5}
                  stroke="#ef4444"
                  strokeWidth={1.6}
                />
                <title>{`m.${p.measureNumber} (${p.hand}) — Missed`}</title>
              </g>
            );
          }
          const y = yForMs(p.offsetMs);
          const fill =
            p.status === 'hit' ? '#22c55e' : p.status === 'early' ? '#fbbf24' : '#fb923c';
          const ring = p.hand === 'LH' ? '#a78bfa' : '#38bdf8';
          return (
            <circle
              key={idx}
              cx={x}
              cy={y}
              r={3.2}
              fill={fill}
              stroke={ring}
              strokeWidth={0.9}
            >
              <title>{`m.${p.measureNumber} (${p.hand}) — ${p.offsetMs >= 0 ? '+' : ''}${p.offsetMs}ms (${p.status})`}</title>
            </circle>
          );
        })}
      </svg>

      {recordedTake && recordedTake.userNotes.length > 0 && onPlayTake && (
        <div className="take-ab-controls" aria-label="Compare your recorded take against reference">
          <button
            type="button"
            className={`btn btn-pill ${takePlaybackMode === 'user' ? 'active' : ''}`}
            onClick={() =>
              takePlaybackMode === 'user' ? onStopTake?.() : onPlayTake('user')
            }
            title="Hear your exact recorded MIDI timing, holds, and dynamics played back through the current instrument"
          >
            {takePlaybackMode === 'user' ? <Square size={11} /> : <Play size={11} />}
            <span>{takePlaybackMode === 'user' ? 'Stop Take' : 'Hear Myself'}</span>
          </button>
          <button
            type="button"
            className={`btn btn-pill ${takePlaybackMode === 'reference' ? 'active' : ''}`}
            onClick={() =>
              takePlaybackMode === 'reference' ? onStopTake?.() : onPlayTake('reference')
            }
            title="Hear the exact score reference at the same tempo for instant A/B comparison"
          >
            {takePlaybackMode === 'reference' ? <Square size={11} /> : <Headphones size={11} />}
            <span>{takePlaybackMode === 'reference' ? 'Stop Ref' : 'Reference'}</span>
          </button>
        </div>
      )}

      <button
        type="button"
        className="btn btn-icon timing-bias-close"
        onClick={onDismiss}
        title="Dismiss timing strip"
      >
        <X size={13} />
      </button>
    </div>
  );
};
