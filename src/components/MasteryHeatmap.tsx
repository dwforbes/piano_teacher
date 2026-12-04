import React from 'react';
import { MeasureInfo, ScoreProgress } from '../types/music';
import { computeMeasureMasteryPercent } from '../engine/progressStore';

interface MasteryHeatmapProps {
  measures: MeasureInfo[];
  progress: ScoreProgress;
  startMeasure: number;
  endMeasure: number;
  activeMeasureNumber: number | null;
  onSelectMeasure: (measureNumber: number, extendRange: boolean) => void;
}

function masteryToColor(pct: number): string {
  if (pct <= 0) return '#1e293b';
  if (pct < 40) return '#b45309'; // amber-dark (familiar)
  if (pct < 70) return '#ca8a04'; // yellow-gold (building)
  if (pct < 88) return '#0d9488'; // teal (solid)
  return '#16a34a'; // green (mastered)
}

export const MasteryHeatmap: React.FC<MasteryHeatmapProps> = ({
  measures,
  progress,
  startMeasure,
  endMeasure,
  activeMeasureNumber,
  onSelectMeasure,
}) => {
  return (
    <div className="heatmap-wrapper">
      <div className="heatmap-header">
        <span className="heatmap-title">
          Measure Mastery Map <span className="muted">(click to loop · Shift+click to extend range)</span>
        </span>
        <div className="heatmap-legend">
          <span><i style={{ background: '#1e293b' }} /> Unplayed</span>
          <span><i style={{ background: '#b45309' }} /> Learning</span>
          <span><i style={{ background: '#0d9488' }} /> Solid</span>
          <span><i style={{ background: '#16a34a' }} /> Mastered</span>
        </div>
      </div>
      <div className="heatmap-grid">
        {measures.map((m) => {
          const stat = progress.measures[m.number];
          const pct = computeMeasureMasteryPercent(stat);
          const inLoop = m.number >= startMeasure && m.number <= endMeasure;
          const isCurrent = m.number === activeMeasureNumber;

          const tooltip = stat
            ? `m.${m.number} — Mastery ${pct}% | Wait best: ${stat.bestWaitScore}% | Rhythm best: ${stat.bestRhythmScore}% @ ${stat.bestTempoPercent}% tempo (${stat.attempts} tries)`
            : `m.${m.number} — Not practiced yet`;

          return (
            <button
              key={m.index}
              type="button"
              title={tooltip}
              onClick={(e) => onSelectMeasure(m.number, e.shiftKey)}
              className={`heatmap-cell ${inLoop ? 'in-loop' : ''} ${isCurrent ? 'is-current' : ''}`}
              style={{ backgroundColor: masteryToColor(pct) }}
            >
              {m.number}
            </button>
          );
        })}
      </div>
    </div>
  );
};
