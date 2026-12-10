import {
  ColdRunRecord,
  LoopAttemptSummary,
  MasteryLadderStage,
  MeasureInfo,
  MeasureMastery,
  ScoreProgress,
} from '../types/music';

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
  return { scoreId, measures: {}, coldRuns: [] };
}

/**
 * Records a full-piece hint-free Cold Run readiness attempt on the piece's saved progress.
 */
export function recordColdRun(scoreId: string, record: ColdRunRecord): ScoreProgress {
  const progress = loadScoreProgress(scoreId);
  const existing = Array.isArray(progress.coldRuns) ? progress.coldRuns : [];
  progress.coldRuns = [record, ...existing].slice(0, 20);
  try {
    localStorage.setItem(STORAGE_PREFIX + scoreId, JSON.stringify(progress));
  } catch {
    // ignore quota errors
  }
  return progress;
}

export interface MeasureFreshness {
  daysSince: number;
  freshness: number; // 0..1 (1 = practiced within 3 days)
  isReviewDue: boolean;
}

const DAY_MS = 86_400_000;

/**
 * Spaced-repetition retention curve for a practiced measure:
 * - 0..3 days: full freshness (1.0)
 * - 3..7 days: gentle decay (1.0 -> 0.6)
 * - 7+ days on solid/mastered bars (>=65%): flagged as `isReviewDue`
 */
export function computeMeasureFreshness(
  m?: MeasureMastery,
  nowMs: number = Date.now(),
): MeasureFreshness {
  if (!m || m.attempts === 0 || !m.lastPracticedAt) {
    return { daysSince: 0, freshness: 1, isReviewDue: false };
  }
  const daysSince = Math.max(0, (nowMs - m.lastPracticedAt) / DAY_MS);
  const mastery = computeMeasureMasteryPercent(m);
  if (daysSince <= 3) {
    return { daysSince, freshness: 1, isReviewDue: false };
  }
  const freshness = Math.max(0.25, 1 - (daysSince - 3) * 0.08);
  const isReviewDue = mastery >= 65 && daysSince >= 7;
  return { daysSince, freshness, isReviewDue };
}

/**
 * Finds the oldest "Review Due" phrase (2–4 bars) whose mastered bars haven't been refreshed in 7+ days.
 */
export function selectReviewDuePhrase(
  measures: MeasureInfo[],
  progress: ScoreProgress,
  nowMs: number = Date.now(),
  windowBars = 4,
): { startMeasure: number; endMeasure: number; oldestDays: number; count: number } | null {
  const dueBars = measures
    .map((m) => {
      const f = computeMeasureFreshness(progress.measures[m.number], nowMs);
      return f.isReviewDue ? { mNum: m.number, daysSince: f.daysSince } : null;
    })
    .filter((x): x is { mNum: number; daysSince: number } => x !== null);

  if (dueBars.length === 0) return null;
  dueBars.sort((a, b) => b.daysSince - a.daysSince || a.mNum - b.mNum);
  const anchor = dueBars[0];
  const firstNum = measures[0]?.number ?? 1;
  const lastNum = measures[measures.length - 1]?.number ?? anchor.mNum;
  const startMeasure = Math.max(firstNum, anchor.mNum > firstNum ? anchor.mNum - 1 : anchor.mNum);
  const endMeasure = Math.min(lastNum, startMeasure + windowBars - 1);
  return {
    startMeasure,
    endMeasure,
    oldestDays: Math.floor(anchor.daysSince),
    count: dueBars.length,
  };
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

export interface WeakestPhraseRecommendation {
  startMeasure: number;
  endMeasure: number;
  weakStartMeasure: number;
  weakEndMeasure: number;
  avgMastery: number;
  reason: string;
}

/**
 * Selects the highest-leverage 2–4 bar trouble spot from saved per-measure mastery data,
 * automatically adding a 1-bar lead-in (when available) so transitions into the hard bar stick.
 * Prefers already-attempted low-scoring bars (< 85%) over untouched bars; falls back to the
 * first unpracticed phrase when all attempted bars are solid.
 */
export function selectWeakestPhrase(
  measures: MeasureInfo[],
  progress: ScoreProgress,
  windowBars = 3,
): WeakestPhraseRecommendation | null {
  if (measures.length === 0) return null;
  const nums = measures.map((m) => m.number);
  const firstNum = nums[0];
  const lastNum = nums[nums.length - 1];
  const win = Math.max(1, Math.min(windowBars, nums.length));

  const masteryOf = (mNum: number) => computeMeasureMasteryPercent(progress.measures[mNum]);
  const attemptsOf = (mNum: number) => progress.measures[mNum]?.attempts ?? 0;

  const hasWeakAttempted = nums.some((m) => attemptsOf(m) > 0 && masteryOf(m) < 85);

  let bestStartIdx = 0;
  let bestScore = Infinity;

  for (let i = 0; i <= nums.length - win; i++) {
    let sum = 0;
    let attemptedCount = 0;
    for (let j = 0; j < win; j++) {
      const mNum = nums[i + j];
      sum += masteryOf(mNum);
      if (attemptsOf(mNum) > 0) attemptedCount++;
    }
    const avg = sum / win;
    // When weak attempted spots exist, prioritize windows containing attempted weak bars
    const rankScore = hasWeakAttempted && attemptedCount === 0 ? avg + 200 : avg;
    if (rankScore < bestScore) {
      bestScore = rankScore;
      bestStartIdx = i;
    }
  }

  const weakStartMeasure = nums[bestStartIdx];
  const weakEndMeasure = nums[Math.min(nums.length - 1, bestStartIdx + win - 1)];
  let sumM = 0;
  for (let m = weakStartMeasure; m <= weakEndMeasure; m++) {
    sumM += masteryOf(m);
  }
  const avgMastery = Math.round(sumM / Math.max(1, weakEndMeasure - weakStartMeasure + 1));

  // Include a 1-bar lead-in when possible so entry transitions into the trouble spot are practiced
  const startMeasure = Math.max(firstNum, weakStartMeasure > firstNum ? weakStartMeasure - 1 : weakStartMeasure);
  const endMeasure = Math.min(lastNum, weakEndMeasure);

  const reason = hasWeakAttempted
    ? `Lowest mastery (${avgMastery}%) at mm.${weakStartMeasure}–${weakEndMeasure}${startMeasure < weakStartMeasure ? ` (+m.${startMeasure} lead-in)` : ''}`
    : avgMastery === 0
      ? `Next unplayed phrase: mm.${weakStartMeasure}–${weakEndMeasure}`
      : `Polish phrase (${avgMastery}%): mm.${weakStartMeasure}–${weakEndMeasure}`;

  return {
    startMeasure,
    endMeasure,
    weakStartMeasure,
    weakEndMeasure,
    avgMastery,
    reason,
  };
}

export interface PhraseLadderStatus {
  currentStage: MasteryLadderStage;
  waitBest: number;
  rhythmBest: number;
  bestTempoPercent: number;
  steps: Array<{
    id: MasteryLadderStage;
    label: string;
    done: boolean;
    active: boolean;
    hint: string;
  }>;
}

/**
 * Evaluates where the currently selected loop sits on the structured practice ladder:
 * Wait Familiar (>=85%) -> Rhythm Slow (>=80%) -> Target Tempo (>=90% @ >=85% tempo).
 */
export function computePhraseLadderState(
  measures: MeasureInfo[],
  progress: ScoreProgress,
  startMeasure: number,
  endMeasure: number,
): PhraseLadderStatus {
  const inRange = measures.filter((m) => m.number >= startMeasure && m.number <= endMeasure);
  if (inRange.length === 0) {
    return {
      currentStage: 'lh',
      waitBest: 0,
      rhythmBest: 0,
      bestTempoPercent: 0,
      steps: [],
    };
  }

  let minWait = 100;
  let minRhythm = 100;
  let minTempo = 100;
  for (const m of inRange) {
    const st = progress.measures[m.number];
    minWait = Math.min(minWait, st?.bestWaitScore ?? 0);
    minRhythm = Math.min(minRhythm, st?.bestRhythmScore ?? 0);
    minTempo = Math.min(minTempo, st?.bestTempoPercent ?? 0);
  }

  const waitDone = minWait >= 85 || minRhythm >= 80;
  const rhythmSlowDone = minRhythm >= 80 && minTempo >= 50;
  const rhythmTargetDone = minRhythm >= 90 && minTempo >= 85;

  let currentStage: MasteryLadderStage = 'wait_both';
  if (rhythmTargetDone) currentStage = 'mastered';
  else if (rhythmSlowDone) currentStage = 'rhythm_target';
  else if (waitDone) currentStage = 'rhythm_slow';
  else currentStage = 'wait_both';

  const steps: PhraseLadderStatus['steps'] = [
    {
      id: 'lh',
      label: 'LH',
      done: waitDone,
      active: false,
      hint: 'Isolate Left Hand in Wait Mode to lock bass/accompaniment patterns',
    },
    {
      id: 'rh',
      label: 'RH',
      done: waitDone,
      active: false,
      hint: 'Isolate Right Hand in Wait Mode to lock melody & fingering',
    },
    {
      id: 'wait_both',
      label: 'Wait Both',
      done: waitDone,
      active: currentStage === 'wait_both',
      hint: 'Pass Both Hands in Wait Mode (≥85%)',
    },
    {
      id: 'rhythm_slow',
      label: 'Rhythm 60%',
      done: rhythmSlowDone,
      active: currentStage === 'rhythm_slow',
      hint: 'Pass Rhythm Mode at 50–70% tempo (≥80%)',
    },
    {
      id: 'rhythm_target',
      label: 'Full 90%+',
      done: rhythmTargetDone,
      active: currentStage === 'rhythm_target',
      hint: 'Pass Rhythm Mode at ≥85% tempo with ≥90% score',
    },
  ];

  return {
    currentStage,
    waitBest: minWait,
    rhythmBest: minRhythm,
    bestTempoPercent: minTempo,
    steps,
  };
}
