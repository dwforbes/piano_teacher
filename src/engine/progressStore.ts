import { LoopAttemptSummary, MeasureMastery, ScoreProgress } from '../types/music';

const STORAGE_PREFIX = 'clavierlab_progress_v1_';

export function loadScoreProgress(scoreId: string): ScoreProgress {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + scoreId);
    if (raw) {
      const parsed = JSON.parse(raw) as ScoreProgress;
      if (parsed && typeof parsed.measures === 'object') {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return { scoreId, measures: {} };
}

export function recordAttemptProgress(
  scoreId: string,
  summary: LoopAttemptSummary,
): ScoreProgress {
  const progress = loadScoreProgress(scoreId);
  const now = Date.now();

  for (const [mStr, score] of Object.entries(summary.measureScores)) {
    const mNum = Number(mStr);
    const existing: MeasureMastery = progress.measures[mNum] ?? {
      measureNumber: mNum,
      bestWaitScore: 0,
      bestRhythmScore: 0,
      bestTempoPercent: 0,
      attempts: 0,
      lastPracticedAt: now,
    };

    existing.attempts += 1;
    existing.lastPracticedAt = now;

    if (summary.mode === 'wait') {
      existing.bestWaitScore = Math.max(existing.bestWaitScore, score);
    } else if (summary.mode === 'rhythm') {
      existing.bestRhythmScore = Math.max(existing.bestRhythmScore, score);
      if (score >= 85) {
        existing.bestTempoPercent = Math.max(
          existing.bestTempoPercent,
          summary.tempoPercent,
        );
      }
    }

    progress.measures[mNum] = existing;
  }

  try {
    localStorage.setItem(STORAGE_PREFIX + scoreId, JSON.stringify(progress));
  } catch {
    // ignore quota errors
  }

  return progress;
}

export function clearScoreProgress(scoreId: string): ScoreProgress {
  try {
    localStorage.removeItem(STORAGE_PREFIX + scoreId);
  } catch {
    // ignore
  }
  return { scoreId, measures: {} };
}

/**
 * Returns a 0..100 mastery number for heatmap coloring.
 * Weighs rhythmic accuracy & tempo higher than wait-mode familiarity.
 */
export function computeMeasureMasteryPercent(m?: MeasureMastery): number {
  if (!m || m.attempts === 0) return 0;
  // Wait mode alone caps mastery at 45% (familiar, not yet rhythmic)
  const waitComponent = (m.bestWaitScore / 100) * 45;
  // Rhythmic accuracy + tempo scaling fills 0..100%
  const tempoFactor = Math.min(1, Math.max(0.4, m.bestTempoPercent / 100));
  const rhythmComponent = m.bestRhythmScore * tempoFactor;
  return Math.round(Math.max(waitComponent, rhythmComponent));
}
