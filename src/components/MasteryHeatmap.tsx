import React, { useMemo } from 'react';
import { Award, Clock, Target } from 'lucide-react';
import { MeasureInfo, ScoreProgress } from '../types/music';
import {
  computeMeasureFreshness,
  computeMeasureMasteryPercent,
  computePhraseLadderState,
  selectReviewDuePhrase,
  selectWeakestPhrase,
} from '../engine/progressStore';
import { MeasureSectionTag, RecurringPattern } from '../engine/structureAnalyzer';

interface MasteryHeatmapProps {
  measures: MeasureInfo[];
  progress: ScoreProgress;
  startMeasure: number;
  endMeasure: number;
  activeMeasureNumber: number | null;
  highlightedPattern?: RecurringPattern | null;
  measureTags?: Record<number, MeasureSectionTag>;
  showSectionGuides?: boolean;
  isColdRunActive?: boolean;
  onSelectMeasure: (measureNumber: number, extendRange: boolean) => void;
  onPracticeWeakest?: (startMeasure: number, endMeasure: number, reason: string) => void;
  onSelectLadderStep?: (stepId: 'lh' | 'rh' | 'wait_both' | 'rhythm_slow' | 'rhythm_target') => void;
  onStartColdRun?: () => void;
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
  highlightedPattern,
  measureTags,
  showSectionGuides = false,
  isColdRunActive = false,
  onSelectMeasure,
  onPracticeWeakest,
  onSelectLadderStep,
  onStartColdRun,
}) => {
  const weakestRec = useMemo(
    () => selectWeakestPhrase(measures, progress, 3),
    [measures, progress],
  );
  const reviewDueRec = useMemo(
    () => selectReviewDuePhrase(measures, progress),
    [measures, progress],
  );
  const latestColdRun = progress.coldRuns?.[0];
  const ladder = useMemo(
    () => computePhraseLadderState(measures, progress, startMeasure, endMeasure),
    [measures, progress, startMeasure, endMeasure],
  );
  // Fast lookup: measureNumber -> occurrence index (0 = 1st, 1+ = repeat) for the active highlighted pattern
  const highlightMap = useMemo(() => {
    const map = new Map<number, { color: string; tag: string; occIndex: number; title: string }>();
    if (!highlightedPattern) return map;
    highlightedPattern.occurrences.forEach((occ, idx) => {
      for (let m = occ.startMeasure; m <= occ.endMeasure; m++) {
        if (!map.has(m)) {
          map.set(m, {
            color: highlightedPattern.color,
            tag: highlightedPattern.tag,
            occIndex: idx,
            title: highlightedPattern.title,
          });
        }
      }
    });
    return map;
  }, [highlightedPattern]);

  return (
    <div className="heatmap-wrapper">
      <div className="heatmap-header">
        <span className="heatmap-title">
          Measure Mastery Map{' '}
          <span className="muted">(click to loop · Shift+click to extend range)</span>
          {highlightedPattern && (
            <span
              className="heatmap-pattern-indicator"
              style={{ borderColor: highlightedPattern.color, color: highlightedPattern.color }}
            >
              Highlighting {highlightedPattern.title} ({highlightedPattern.occurrences.length}×)
            </span>
          )}
        </span>
        <div className="heatmap-actions-row">
          {reviewDueRec && onPracticeWeakest && (
            <button
              type="button"
              className="chip review-due-btn"
              onClick={() =>
                onPracticeWeakest(
                  reviewDueRec.startMeasure,
                  reviewDueRec.endMeasure,
                  `Spaced Repetition: ${reviewDueRec.count} mastered bar${reviewDueRec.count > 1 ? 's' : ''} due for review (${reviewDueRec.oldestDays}d ago)`,
                )
              }
              title={`Refresh ${reviewDueRec.count} mastered bar(s) not practiced in ${reviewDueRec.oldestDays}+ days`}
            >
              <Clock size={12} /> Review Due (mm.{reviewDueRec.startMeasure}–{reviewDueRec.endMeasure})
            </button>
          )}
          {weakestRec && onPracticeWeakest && (
            <button
              type="button"
              className="chip weakest-bars-btn"
              onClick={() =>
                onPracticeWeakest(
                  weakestRec.startMeasure,
                  weakestRec.endMeasure,
                  weakestRec.reason,
                )
              }
              title={weakestRec.reason}
            >
              <Target size={12} /> Weakest Bars (mm.{weakestRec.startMeasure}–{weakestRec.endMeasure})
            </button>
          )}
          {onStartColdRun && measures.length > 0 && (
            <button
              type="button"
              className={`chip cold-run-btn ${isColdRunActive ? 'active' : ''}`}
              onClick={onStartColdRun}
              title={
                latestColdRun
                  ? `Full-piece hint-free readiness test at 100% tempo (Last Cold Run: ${latestColdRun.overallScore}% @ ${latestColdRun.tempoPercent}%)`
                  : 'Cold Run: test true performance readiness with a single full-piece Rhythm pass (hints OFF)'
              }
            >
              <Award size={12} />{' '}
              {isColdRunActive
                ? 'Exit Cold Run'
                : latestColdRun
                  ? `Cold Run (Last ${latestColdRun.overallScore}%)`
                  : 'Cold Run'}
            </button>
          )}
          {ladder.steps.length > 0 && (
            <div className="mastery-ladder" title="Guided Mastery Ladder for the active loop (click a step to configure)">
              <span className="muted small">Ladder:</span>
              {ladder.steps.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={`ladder-step ${st.done ? 'is-done' : ''} ${st.active ? 'is-next' : ''}`}
                  title={st.hint}
                  onClick={() =>
                    onSelectLadderStep?.(
                      st.id as 'lh' | 'rh' | 'wait_both' | 'rhythm_slow' | 'rhythm_target',
                    )
                  }
                >
                  {st.done ? '✓ ' : ''}
                  {st.label}
                </button>
              ))}
            </div>
          )}
          <div className="heatmap-legend">
            <span><i style={{ background: '#1e293b' }} /> Unplayed</span>
            <span><i style={{ background: '#b45309' }} /> Learning</span>
            <span><i style={{ background: '#0d9488' }} /> Solid</span>
            <span><i style={{ background: '#16a34a' }} /> Mastered</span>
          </div>
        </div>
      </div>
      <div className="heatmap-grid">
        {measures.map((m) => {
          const stat = progress.measures[m.number];
          const pct = computeMeasureMasteryPercent(stat);
          const freshness = computeMeasureFreshness(stat);
          const inLoop = m.number >= startMeasure && m.number <= endMeasure;
          const isCurrent = m.number === activeMeasureNumber;
          const hl = highlightMap.get(m.number);
          const secTag = showSectionGuides ? measureTags?.[m.number] : undefined;

          const baseTip = stat
            ? `m.${m.number} — Mastery ${pct}% | Wait best: ${stat.bestWaitScore}% | Rhythm best: ${stat.bestRhythmScore}% @ ${stat.bestTempoPercent}% tempo (${stat.attempts} tries)${
                freshness.isReviewDue
                  ? ` · Review Due (${Math.floor(freshness.daysSince)}d since last practice)`
                  : ''
              }`
            : `m.${m.number} — Not practiced yet`;
          const tooltip = hl
            ? `${baseTip} | ${hl.title} (${hl.occIndex === 0 ? '1st appearance' : `repeat #${hl.occIndex}`})`
            : secTag
              ? `${baseTip} | Section ${secTag.tag}`
              : baseTip;

          const cellStyle: React.CSSProperties = {
            backgroundColor: masteryToColor(pct),
          };
          if (hl) {
            cellStyle.boxShadow = `0 0 0 2px ${hl.color}, 0 0 10px ${hl.color}66`;
            cellStyle.borderColor = hl.color;
          } else if (secTag) {
            cellStyle.borderTopColor = secTag.color;
            cellStyle.borderTopWidth = '2px';
          }

          return (
            <button
              key={m.index}
              type="button"
              title={tooltip}
              onClick={(e) => onSelectMeasure(m.number, e.shiftKey)}
              className={`heatmap-cell ${inLoop ? 'in-loop' : ''} ${isCurrent ? 'is-current' : ''} ${
                hl ? 'is-pattern-hl' : ''
              } ${freshness.isReviewDue ? 'is-review-due' : ''}`}
              style={cellStyle}
            >
              {m.number}
            </button>
          );
        })}
      </div>
    </div>
  );
};
