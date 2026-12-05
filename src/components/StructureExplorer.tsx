import React, { useMemo, useState } from 'react';
import { Layers, Pin, Sparkles, X } from 'lucide-react';
import {
  PatternOccurrence,
  RecurringPattern,
  ScoreStructureReport,
  StructureScope,
} from '../engine/structureAnalyzer';

interface StructureExplorerProps {
  report: ScoreStructureReport;
  activeStartMeasure: number;
  activeEndMeasure: number;
  pinnedPatternId: string | null;
  hoveredPatternId: string | null;
  onPinPattern: (patternId: string | null) => void;
  onHoverPattern: (patternId: string | null) => void;
  onSelectOccurrence: (pattern: RecurringPattern, occ: PatternOccurrence) => void;
  onClose: () => void;
}

function formatTranspose(semi: number): string {
  if (semi === 0) return '';
  if (semi === 12) return '+8va';
  if (semi === -12) return '-8va';
  if (semi === 24) return '+2×8va';
  if (semi === -24) return '-2×8va';
  return `${semi > 0 ? '+' : ''}${semi}st`;
}

function formatOccurrenceLabel(pattern: RecurringPattern, occ: PatternOccurrence, idx: number): string {
  const barStr =
    occ.startMeasure === occ.endMeasure
      ? `m.${occ.startMeasure}`
      : `mm.${occ.startMeasure}–${occ.endMeasure}`;

  if (pattern.scope === 'motif') {
    const beatStr =
      occ.startBeatInMeasure !== undefined && occ.startBeatInMeasure > 0.05
        ? ` b.${(occ.startBeatInMeasure + 1).toFixed(1).replace(/\.0$/, '')}`
        : '';
    const handTag = occ.hand !== 'both' ? ` · ${occ.hand}` : '';
    const pitchTag = occ.startPitch ? ` · ${occ.startPitch}` : '';
    const tr = formatTranspose(occ.transposeSemitones);
    return `${barStr}${beatStr}${handTag}${pitchTag}${tr ? ` (${tr})` : ''}`;
  }

  if (idx === 0) return `${barStr} (1st)`;
  const pct = Math.round(occ.similarity * 100);
  return pct >= 99 ? barStr : `${barStr} (${pct}%)`;
}

export const StructureExplorer: React.FC<StructureExplorerProps> = ({
  report,
  activeStartMeasure,
  activeEndMeasure,
  pinnedPatternId,
  hoveredPatternId,
  onPinPattern,
  onHoverPattern,
  onSelectOccurrence,
  onClose,
}) => {
  const [filterScope, setFilterScope] = useState<'all' | StructureScope>('all');

  const counts = useMemo(() => {
    const c = { all: report.patterns.length, both: 0, RH: 0, LH: 0, motif: 0 };
    for (const p of report.patterns) {
      c[p.scope]++;
    }
    return c;
  }, [report.patterns]);

  const visiblePatterns = useMemo(
    () =>
      filterScope === 'all'
        ? report.patterns
        : report.patterns.filter((p) => p.scope === filterScope),
    [report.patterns, filterScope],
  );

  const activeHighlightId = hoveredPatternId ?? pinnedPatternId;

  return (
    <section className="structure-panel" aria-label="Song Structure and Repetition Explorer">
      <div className="structure-header">
        <div className="structure-title-group">
          <span className="structure-title">
            <Layers size={15} />
            <strong>Structure &amp; Repetition Map</strong>
          </span>
          <span className="structure-savings-pill">
            <strong>{report.uniqueMeasures}</strong> of {report.totalMeasures} unique bars
            {report.repeatSavingsPercent > 0 && (
              <>
                {' '}· <span className="savings-highlight">{report.repeatSavingsPercent}% repeats</span>
              </>
            )}
          </span>
          {(report.rhSavingsPercent > 0 || report.lhSavingsPercent > 0) && (
            <span className="structure-hand-stats muted small">
              RH {report.rhSavingsPercent}% · LH {report.lhSavingsPercent}% repeats
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={onClose}
          title="Close Structure Map"
        >
          <X size={14} />
        </button>
      </div>

      {/* Light-at-the-end-of-the-tunnel learning plan callout */}
      {report.topLeverageHint && (
        <div className="structure-leverage-banner">
          <Sparkles size={14} />
          <span>{report.topLeverageHint}</span>
        </div>
      )}

      {/* Compact color-coded form timeline across all measures */}
      {report.totalMeasures > 0 && Object.keys(report.measureTags).length > 0 && (
        <div className="structure-timeline-wrap">
          <div className="structure-timeline-label muted small">
            Piece Form (click a block to pin &amp; highlight all repeats):
          </div>
          <div className="structure-timeline">
            {Array.from({ length: report.totalMeasures }, (_, i) => {
              const mNum = i + 1;
              const tag = report.measureTags[mNum];
              const isHighlighted = tag && activeHighlightId === tag.patternId;
              const inLoop = mNum >= activeStartMeasure && mNum <= activeEndMeasure;
              return (
                <button
                  key={mNum}
                  type="button"
                  className={`timeline-bar-seg ${isHighlighted ? 'is-highlighted' : ''} ${
                    inLoop ? 'in-loop' : ''
                  }`}
                  style={{
                    backgroundColor: tag ? tag.color : 'rgba(148, 163, 184, 0.16)',
                    opacity: tag ? (tag.isFirstOccurrence ? 0.95 : 0.62) : 0.45,
                  }}
                  title={
                    tag
                      ? `m.${mNum} — Section ${tag.tag} (${
                          tag.isFirstOccurrence ? 'first appearance' : 'repeat'
                        })`
                      : `m.${mNum} — unique passage`
                  }
                  onMouseEnter={() => tag && onHoverPattern(tag.patternId)}
                  onMouseLeave={() => onHoverPattern(null)}
                  onClick={() => {
                    if (tag) {
                      onPinPattern(pinnedPatternId === tag.patternId ? null : tag.patternId);
                    }
                  }}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Filter tabs */}
      <div className="structure-filter-row">
        <div className="segmented">
          <button
            type="button"
            className={filterScope === 'all' ? 'active' : ''}
            onClick={() => setFilterScope('all')}
          >
            All ({counts.all})
          </button>
          <button
            type="button"
            className={filterScope === 'both' ? 'active' : ''}
            onClick={() => setFilterScope('both')}
          >
            Both Hands ({counts.both})
          </button>
          <button
            type="button"
            className={filterScope === 'RH' ? 'active' : ''}
            onClick={() => setFilterScope('RH')}
          >
            RH ({counts.RH})
          </button>
          <button
            type="button"
            className={filterScope === 'LH' ? 'active' : ''}
            onClick={() => setFilterScope('LH')}
          >
            LH ({counts.LH})
          </button>
          <button
            type="button"
            className={filterScope === 'motif' ? 'active' : ''}
            onClick={() => setFilterScope('motif')}
          >
            Motifs &amp; Fugue ({counts.motif})
          </button>
        </div>

        {pinnedPatternId && (
          <button
            type="button"
            className="chip active"
            onClick={() => onPinPattern(null)}
            title="Clear pinned highlight on heatmap and score"
          >
            <Pin size={11} /> Clear Highlight
          </button>
        )}
      </div>

      {/* Pattern cards */}
      {visiblePatterns.length === 0 ? (
        <div className="structure-empty muted small">
          {filterScope === 'all'
            ? 'This piece is through-composed with mostly unique bars — no large verbatim repeats detected.'
            : `No recurring ${filterScope} patterns found in this piece.`}
        </div>
      ) : (
        <div className="structure-cards">
          {visiblePatterns.map((pat) => {
            const isPinned = pinnedPatternId === pat.id;
            const isHovered = hoveredPatternId === pat.id;
            return (
              <div
                key={pat.id}
                className={`structure-card ${isPinned ? 'is-pinned' : ''} ${
                  isHovered ? 'is-hovered' : ''
                }`}
                onMouseEnter={() => onHoverPattern(pat.id)}
                onMouseLeave={() => onHoverPattern(null)}
              >
                <div className="structure-card-top">
                  <button
                    type="button"
                    className="structure-card-head"
                    onClick={() => onPinPattern(isPinned ? null : pat.id)}
                    title="Click to pin/unpin highlight across all occurrences on the Mastery Map and sheet music"
                  >
                    <span
                      className="structure-badge"
                      style={{ backgroundColor: pat.color }}
                    >
                      {pat.tag}
                    </span>
                    <span className="structure-card-title">{pat.title}</span>
                    <span className={`structure-kind-pill kind-${pat.kind}`}>
                      {pat.kind === 'exact'
                        ? 'Exact'
                        : pat.kind === 'near'
                          ? 'Near-exact'
                          : 'Transposed'}
                    </span>
                    {isPinned && <Pin size={12} className="pin-icon" />}
                  </button>
                  <span className="structure-card-meta muted small">
                    {pat.occurrences.length}× ·{' '}
                    {pat.scope === 'motif'
                      ? `~${pat.beatSpan} beats`
                      : `${pat.measureSpan} ${pat.measureSpan === 1 ? 'bar' : 'bars'}`}
                  </span>
                </div>

                <div className="structure-card-summary muted small">{pat.summary}</div>

                <div className="structure-occ-list">
                  {pat.occurrences.map((occ, idx) => {
                    const isCurrentRange =
                      occ.startMeasure === activeStartMeasure &&
                      occ.endMeasure === activeEndMeasure;
                    return (
                      <button
                        key={`${pat.id}_${idx}`}
                        type="button"
                        className={`occ-chip ${isCurrentRange ? 'active' : ''}`}
                        style={{
                          borderColor: isCurrentRange ? pat.color : undefined,
                        }}
                        onClick={() => onSelectOccurrence(pat, occ)}
                        title={`Jump practice range to ${
                          occ.startMeasure === occ.endMeasure
                            ? `m.${occ.startMeasure}`
                            : `mm.${occ.startMeasure}–${occ.endMeasure}`
                        } and highlight all repeats`}
                      >
                        {formatOccurrenceLabel(pat, occ, idx)}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
