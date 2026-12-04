import {
  LoopAttemptSummary,
  NoteEvent,
  NoteHitFeedback,
  PracticeMode,
} from '../types/music';

export interface ExpectedTimedNote {
  note: NoteEvent;
  expectedTimeMs: number; // relative to loop audio start (0 = beat 0 of startMeasure)
  matched: boolean;
  offsetMs?: number;
  status?: 'hit' | 'early' | 'late' | 'missed';
}

export interface TimingWindowConfig {
  /** Perfect window in ms (+/-) */
  perfectMs: number;
  /** Maximum acceptable hit window in ms (+/-) */
  maxWindowMs: number;
}

/**
 * Computes forgiving-but-strict timing windows that scale gently with tempo:
 * slower practice tempos get slightly wider windows, fast tempos tighten up.
 */
export function getTimingWindow(tempoPercent: number): TimingWindowConfig {
  const clamped = Math.max(25, Math.min(130, tempoPercent));
  // At 50% tempo: perfect ~75ms, max ~240ms
  // At 100% tempo: perfect ~48ms, max ~160ms
  const scale = 1 + Math.max(0, 100 - clamped) / 110;
  return {
    perfectMs: Math.round(48 * scale),
    maxWindowMs: Math.round(160 * scale),
  };
}

/**
 * Pure, testable rhythmic matching & scoring engine for a single loop pass.
 */
export class RhythmScoringSession {
  private expected: ExpectedTimedNote[];
  private wrongNotes: Array<{ midi: number; timeMs: number }> = [];
  private window: TimingWindowConfig;
  private startMeasure: number;
  private endMeasure: number;
  private tempoPercent: number;
  private bpm: number;

  constructor(params: {
    notes: NoteEvent[];
    loopStartBeat: number;
    bpm: number;
    tempoPercent: number;
    startMeasure: number;
    endMeasure: number;
    /** Optional beat -> seconds converter for pieces with mid-piece tempo changes */
    beatToSeconds?: (beat: number) => number;
  }) {
    const msPerBeat = 60000 / params.bpm;
    this.window = getTimingWindow(params.tempoPercent);
    this.startMeasure = params.startMeasure;
    this.endMeasure = params.endMeasure;
    this.tempoPercent = params.tempoPercent;
    this.bpm = params.bpm;

    this.expected = params.notes
      .filter((n) => !n.isTiedContinuation)
      .map((note) => ({
        note,
        expectedTimeMs: params.beatToSeconds
          ? params.beatToSeconds(note.startBeat) * 1000
          : (note.startBeat - params.loopStartBeat) * msPerBeat,
        matched: false,
      }));
  }

  /**
   * Evaluates an incoming NoteOn event at `elapsedMs` since loop beat 0.
   * Returns feedback if matched, or null if treated as an extra/wrong note.
   */
  public recordNoteOn(midi: number, elapsedMs: number): NoteHitFeedback | null {
    // Find the closest unmatched expected note with the same pitch within maxWindowMs
    let bestCandidate: ExpectedTimedNote | null = null;
    let bestAbsDiff = Infinity;

    for (const item of this.expected) {
      if (item.matched) continue;
      if (item.note.midi !== midi) continue;
      const diff = elapsedMs - item.expectedTimeMs;
      const absDiff = Math.abs(diff);
      if (absDiff <= this.window.maxWindowMs && absDiff < bestAbsDiff) {
        bestAbsDiff = absDiff;
        bestCandidate = item;
      }
    }

    if (!bestCandidate) {
      this.wrongNotes.push({ midi, timeMs: elapsedMs });
      return null;
    }

    const offsetMs = elapsedMs - bestCandidate.expectedTimeMs;
    let status: 'hit' | 'early' | 'late' = 'hit';
    if (Math.abs(offsetMs) > this.window.perfectMs) {
      status = offsetMs < 0 ? 'early' : 'late';
    }

    bestCandidate.matched = true;
    bestCandidate.offsetMs = offsetMs;
    bestCandidate.status = status;

    return {
      noteId: bestCandidate.note.id,
      midi,
      status,
      offsetMs,
    };
  }

  /**
   * Returns any notes whose timing window has completely passed without being played.
   */
  public collectNewlyMissed(elapsedMs: number): NoteHitFeedback[] {
    const missed: NoteHitFeedback[] = [];
    for (const item of this.expected) {
      if (!item.matched && item.status !== 'missed') {
        if (elapsedMs - item.expectedTimeMs > this.window.maxWindowMs) {
          item.status = 'missed';
          missed.push({
            noteId: item.note.id,
            midi: item.note.midi,
            status: 'missed',
            offsetMs: this.window.maxWindowMs,
          });
        }
      }
    }
    return missed;
  }

  /**
   * Computes the final summary at the end of a loop iteration.
   */
  public finalize(passThreshold = 90): LoopAttemptSummary {
    const expectedCount = this.expected.length;
    let hitCount = 0;
    let sumOffset = 0;
    let sumAbsOffset = 0;
    let timingScoreSum = 0;

    // Track per-measure accuracy
    const measureStats = new Map<number, { total: number; scoreSum: number }>();

    for (const item of this.expected) {
      const mNum = item.note.measureNumber;
      const mStat = measureStats.get(mNum) ?? { total: 0, scoreSum: 0 };
      mStat.total += 1;

      if (item.matched && item.offsetMs !== undefined) {
        hitCount += 1;
        sumOffset += item.offsetMs;
        const absOff = Math.abs(item.offsetMs);
        sumAbsOffset += absOff;

        // Smooth timing score per hit note: 100 within perfectMs, linearly decaying to 55 at maxWindowMs
        let noteTiming = 100;
        if (absOff > this.window.perfectMs) {
          const frac =
            (absOff - this.window.perfectMs) /
            Math.max(1, this.window.maxWindowMs - this.window.perfectMs);
          noteTiming = Math.max(55, 100 - frac * 45);
        }
        timingScoreSum += noteTiming;
        mStat.scoreSum += 0.65 * 100 + 0.35 * noteTiming;
      } else {
        item.status = 'missed';
      }

      measureStats.set(mNum, mStat);
    }

    const missedCount = expectedCount - hitCount;
    const wrongNoteCount = this.wrongNotes.length;

    // Penalize extra wrong notes smoothly
    const pitchDenominator = Math.max(1, expectedCount + wrongNoteCount * 0.5);
    const pitchAccuracy =
      expectedCount === 0 ? 100 : Math.round((hitCount / pitchDenominator) * 100);

    const timingScore =
      hitCount === 0 ? 0 : Math.round(timingScoreSum / hitCount);

    const overallScore =
      expectedCount === 0
        ? 100
        : Math.round(pitchAccuracy * 0.68 + timingScore * 0.32);

    const avgOffsetMs = hitCount === 0 ? 0 : Math.round(sumOffset / hitCount);
    const meanAbsOffsetMs = hitCount === 0 ? 0 : Math.round(sumAbsOffset / hitCount);

    const measureScores: Record<number, number> = {};
    measureStats.forEach((st, mNum) => {
      measureScores[mNum] = Math.round(st.scoreSum / Math.max(1, st.total));
    });

    return {
      timestamp: Date.now(),
      mode: 'rhythm',
      startMeasure: this.startMeasure,
      endMeasure: this.endMeasure,
      tempoPercent: this.tempoPercent,
      bpm: this.bpm,
      expectedCount,
      hitCount,
      missedCount,
      wrongNoteCount,
      pitchAccuracy,
      timingScore,
      overallScore,
      avgOffsetMs,
      meanAbsOffsetMs,
      passed: overallScore >= passThreshold,
      measureScores,
    };
  }
}

/**
 * Helper to construct a LoopAttemptSummary for Wait Mode (pitch accuracy & mistake tracking).
 */
export function buildWaitModeSummary(params: {
  startMeasure: number;
  endMeasure: number;
  tempoPercent: number;
  bpm: number;
  expectedCount: number;
  wrongNoteCount: number;
  measureExpectedCounts: Record<number, number>;
  measureWrongCounts: Record<number, number>;
  passThreshold?: number;
}): LoopAttemptSummary {
  const passThreshold = params.passThreshold ?? 90;
  const denom = Math.max(1, params.expectedCount + params.wrongNoteCount);
  const pitchAccuracy =
    params.expectedCount === 0
      ? 100
      : Math.round((params.expectedCount / denom) * 100);

  const measureScores: Record<number, number> = {};
  for (const [mStr, exp] of Object.entries(params.measureExpectedCounts)) {
    const mNum = Number(mStr);
    const wrong = params.measureWrongCounts[mNum] ?? 0;
    measureScores[mNum] = exp === 0 ? 100 : Math.round((exp / (exp + wrong)) * 100);
  }

  return {
    timestamp: Date.now(),
    mode: 'wait' as PracticeMode,
    startMeasure: params.startMeasure,
    endMeasure: params.endMeasure,
    tempoPercent: params.tempoPercent,
    bpm: params.bpm,
    expectedCount: params.expectedCount,
    hitCount: params.expectedCount,
    missedCount: 0,
    wrongNoteCount: params.wrongNoteCount,
    pitchAccuracy,
    timingScore: 100,
    overallScore: pitchAccuracy,
    avgOffsetMs: 0,
    meanAbsOffsetMs: 0,
    passed: pitchAccuracy >= passThreshold,
    measureScores,
  };
}
