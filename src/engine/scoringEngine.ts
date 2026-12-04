import {
  LoopAttemptSummary,
  NoteEvent,
  NoteHitFeedback,
  PracticeMode,
} from '../types/music';

export interface ExpectedTimedNote {
  note: NoteEvent;
  expectedTimeMs: number; // relative to loop audio start (0 = beat 0 of startMeasure)
  expectedDurationMs: number; // written sounding duration (including ties) in ms
  matched: boolean;
  hitTimeMs?: number;
  releaseTimeMs?: number;
  offsetMs?: number;
  status?: 'hit' | 'early' | 'late' | 'missed';
}

/**
 * Scores how faithfully a single note was held relative to its written duration.
 * Allows natural musical legato overlap (+180ms / 125%) and crisp release (-120ms / 65%)
 * without penalizing realistic piano playing.
 */
function scoreNoteHoldDuration(
  actualHoldMs: number,
  expectedDurationMs: number,
): { score: number; kind: 'clean' | 'early' | 'overheld' } {
  const minClean = expectedDurationMs * 0.65;
  if (actualHoldMs < minClean && expectedDurationMs - actualHoldMs > 120) {
    const score = Math.max(10, Math.round((actualHoldMs / Math.max(1, minClean)) * 100));
    return { score, kind: 'early' };
  }

  const maxClean = expectedDurationMs * 1.25;
  if (actualHoldMs > maxClean && actualHoldMs - expectedDurationMs > 180) {
    const excess = actualHoldMs - expectedDurationMs - 180;
    const score = Math.max(
      15,
      Math.round(100 - (excess / Math.max(300, expectedDurationMs)) * 85),
    );
    return { score, kind: 'overheld' };
  }

  return { score: 100, kind: 'clean' };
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
  private sustainDown = false;
  private pedalSustainedMidis = new Set<number>();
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
      .map((note) => {
        const expectedTimeMs = params.beatToSeconds
          ? params.beatToSeconds(note.startBeat) * 1000
          : (note.startBeat - params.loopStartBeat) * msPerBeat;
        const expectedEndMs = params.beatToSeconds
          ? params.beatToSeconds(note.startBeat + note.soundingDurationBeats) * 1000
          : (note.startBeat + note.soundingDurationBeats - params.loopStartBeat) * msPerBeat;
        return {
          note,
          expectedTimeMs,
          expectedDurationMs: Math.max(80, expectedEndMs - expectedTimeMs),
          matched: false,
        };
      });
  }

  private closeOpenMatchedNote(midi: number, elapsedMs: number): void {
    // Close the most recently matched still-sounding note of this pitch
    for (let i = this.expected.length - 1; i >= 0; i--) {
      const item = this.expected[i];
      if (item.matched && item.note.midi === midi && item.releaseTimeMs === undefined) {
        item.releaseTimeMs = elapsedMs;
        return;
      }
    }
  }

  /**
   * Evaluates an incoming NoteOn event at `elapsedMs` since loop beat 0.
   * Returns feedback if matched, or null if treated as an extra/wrong note.
   */
  public recordNoteOn(midi: number, elapsedMs: number): NoteHitFeedback | null {
    // Re-striking a pitch naturally ends any previous sounding hold on that pitch
    this.closeOpenMatchedNote(midi, elapsedMs);
    this.pedalSustainedMidis.delete(midi);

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
    bestCandidate.hitTimeMs = elapsedMs;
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
   * Records key release so Rhythm Mode can score how cleanly note durations were held.
   * Respects sustain pedal (CC64): if the damper pedal is down, the note keeps sustaining until pedal up.
   */
  public recordNoteOff(midi: number, elapsedMs: number): void {
    if (this.sustainDown) {
      this.pedalSustainedMidis.add(midi);
      return;
    }
    this.closeOpenMatchedNote(midi, elapsedMs);
  }

  /**
   * Records sustain pedal (CC64) state changes so pedal-held notes count toward Hold accuracy.
   */
  public recordSustain(down: boolean, elapsedMs: number): void {
    this.sustainDown = down;
    if (!down && this.pedalSustainedMidis.size > 0) {
      for (const midi of this.pedalSustainedMidis) {
        this.closeOpenMatchedNote(midi, elapsedMs);
      }
      this.pedalSustainedMidis.clear();
    }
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
  public finalize(passThreshold = 90, loopEndMs?: number): LoopAttemptSummary {
    const expectedCount = this.expected.length;
    let hitCount = 0;
    let sumOffset = 0;
    let sumAbsOffset = 0;
    let timingScoreSum = 0;
    let holdScoreSum = 0;
    let holdMeasuredCount = 0;
    let earlyReleaseCount = 0;
    let overheldCount = 0;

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

        // Score note hold/articulation duration when release timing is available
        let noteHold = 100;
        if (item.hitTimeMs !== undefined) {
          const endTime = item.releaseTimeMs ?? loopEndMs;
          if (endTime !== undefined) {
            const actualHoldMs = Math.max(0, endTime - item.hitTimeMs);
            const holdEval = scoreNoteHoldDuration(actualHoldMs, item.expectedDurationMs);
            noteHold = holdEval.score;
            if (holdEval.kind === 'early') earlyReleaseCount += 1;
            else if (holdEval.kind === 'overheld') overheldCount += 1;
            holdScoreSum += noteHold;
            holdMeasuredCount += 1;
          }
        }

        mStat.scoreSum += 0.6 * 100 + 0.3 * noteTiming + 0.1 * noteHold;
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

    const holdScore =
      hitCount === 0
        ? 0
        : holdMeasuredCount === 0
          ? 100
          : Math.round(holdScoreSum / holdMeasuredCount);

    const overallScore =
      expectedCount === 0
        ? 100
        : Math.round(pitchAccuracy * 0.62 + timingScore * 0.28 + holdScore * 0.1);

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
      holdScore,
      earlyReleaseCount,
      overheldCount,
      overallScore,
      avgOffsetMs,
      meanAbsOffsetMs,
      passed: overallScore >= passThreshold,
      measureScores,
    };
  }
}

/**
 * Helper to construct a LoopAttemptSummary for Wait Mode (pitch & hold accuracy tracking).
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
  sustainedChecks?: number;
  earlyReleaseCount?: number;
  overheldCount?: number;
  passThreshold?: number;
}): LoopAttemptSummary {
  const passThreshold = params.passThreshold ?? 90;
  const denom = Math.max(1, params.expectedCount + params.wrongNoteCount);
  const pitchAccuracy =
    params.expectedCount === 0
      ? 100
      : Math.round((params.expectedCount / denom) * 100);

  const earlyReleaseCount = params.earlyReleaseCount ?? 0;
  const overheldCount = params.overheldCount ?? 0;
  const holdDenom = Math.max(1, params.expectedCount, params.sustainedChecks ?? 0);
  const holdPenalties = earlyReleaseCount * 1.0 + overheldCount * 0.65;
  const holdScore =
    params.expectedCount === 0
      ? 100
      : Math.max(0, Math.min(100, Math.round(100 * (1 - holdPenalties / holdDenom))));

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
    holdScore,
    earlyReleaseCount,
    overheldCount,
    overallScore: pitchAccuracy,
    avgOffsetMs: 0,
    meanAbsOffsetMs: 0,
    passed: pitchAccuracy >= passThreshold,
    measureScores,
  };
}
