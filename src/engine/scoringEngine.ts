import {
  Hand,
  HandFilter,
  LoopAttemptSummary,
  NoteEvent,
  NoteHitFeedback,
  PracticeMode,
  TimingBiasPoint,
} from '../types/music';

export interface ExpectedTimedNote {
  note: NoteEvent;
  expectedTimeMs: number; // relative to loop audio start (0 = beat 0 of startMeasure)
  expectedDurationMs: number; // written sounding duration (including ties) in ms
  matched: boolean;
  hitTimeMs?: number;
  hitVelocity?: number; // 0..1 normalized MIDI velocity
  releaseTimeMs?: number;
  overheldReported?: boolean;
  offsetMs?: number;
  status?: 'hit' | 'early' | 'late' | 'missed';
}

export interface VelocitySample {
  actualVel: number; // 0..1
  targetVel: number; // 0..1 (from score dynamics, default 0.68 mf)
  hand: Hand;
}

export interface TouchEvaluation {
  touchScore: number; // 0..100
  touchMode: 'dynamics' | 'evenness';
  avgDynamic: 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff';
  touchHint: string;
}

/** Maps normalized MIDI velocity (0..1) to standard musical dynamic marking. */
export function velocityToDynamicLabel(vel: number): 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' {
  if (vel < 0.34) return 'pp';
  if (vel < 0.48) return 'p';
  if (vel < 0.6) return 'mp';
  if (vel < 0.74) return 'mf';
  if (vel < 0.87) return 'f';
  return 'ff';
}

/**
 * Evaluates velocity-based Touch / Dynamics accuracy (0..100) fairly for MIDI controllers:
 * - If the passage contains written dynamic contrast (e.g. p -> f -> ff), evaluates wide
 *   musical dynamic bands (+/- 0.20) + contrast direction.
 * - Otherwise evaluates touch evenness per hand (catching accidental loud spikes) and
 *   RH/LH voicing balance when both hands play.
 */
export function computeTouchScore(samples: VelocitySample[]): TouchEvaluation | null {
  if (samples.length < 2) return null;

  let sumActual = 0;
  let minTarget = 1;
  let maxTarget = 0;
  for (const s of samples) {
    sumActual += s.actualVel;
    if (s.targetVel < minTarget) minTarget = s.targetVel;
    if (s.targetVel > maxTarget) maxTarget = s.targetVel;
  }
  const avgDynamic = velocityToDynamicLabel(sumActual / samples.length);
  const hasWrittenDynamics = maxTarget - minTarget >= 0.14;

  if (hasWrittenDynamics) {
    let scoreSum = 0;
    let softSum = 0;
    let softCount = 0;
    let loudSum = 0;
    let loudCount = 0;

    for (const s of samples) {
      const err = Math.abs(s.actualVel - s.targetVel);
      // Generous +/- 0.20 band accounts for semi-weighted controller curves
      let noteScore = 100;
      if (err > 0.2) {
        noteScore = Math.max(20, 100 - ((err - 0.2) / 0.35) * 80);
      }
      scoreSum += noteScore;

      if (s.targetVel <= 0.5) {
        softSum += s.actualVel;
        softCount += 1;
      } else if (s.targetVel >= 0.75) {
        loudSum += s.actualVel;
        loudCount += 1;
      }
    }

    let score = Math.round(scoreSum / samples.length);
    let touchHint = 'Expressive dynamic control';
    if (softCount >= 2 && loudCount >= 2) {
      const softAvg = softSum / softCount;
      const loudAvg = loudSum / loudCount;
      if (loudAvg - softAvg < 0.06) {
        score = Math.max(25, score - 12);
        touchHint = 'Widen contrast between soft (p) and loud (f) passages';
      } else if (score >= 88) {
        touchHint = 'Great dynamic contrast';
      } else {
        touchHint = 'Follow score p / f markings closely';
      }
    }

    return {
      touchScore: Math.max(0, Math.min(100, score)),
      touchMode: 'dynamics',
      avgDynamic,
      touchHint,
    };
  }

  // Uniform-dynamic passage: evaluate touch evenness per hand + RH/LH voicing balance
  const rhVels = samples.filter((s) => s.hand === 'RH').map((s) => s.actualVel);
  const lhVels = samples.filter((s) => s.hand === 'LH').map((s) => s.actualVel);

  const stdDev = (arr: number[]): number => {
    if (arr.length < 2) return 0;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = arr.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / arr.length;
    return Math.sqrt(variance);
  };

  const handStds: number[] = [];
  if (rhVels.length >= 2) handStds.push(stdDev(rhVels));
  if (lhVels.length >= 2) handStds.push(stdDev(lhVels));
  const avgStd =
    handStds.length > 0
      ? handStds.reduce((a, b) => a + b, 0) / handStds.length
      : stdDev(samples.map((s) => s.actualVel));

  // Natural expressive playing has std <= 0.11 (~14 MIDI velocity units) => 100%
  let score =
    avgStd <= 0.11
      ? 100
      : Math.max(25, Math.round(100 - ((avgStd - 0.11) / 0.2) * 75));
  let touchHint = score >= 90 ? 'Even, controlled touch' : 'Watch uneven loud/soft spikes';

  // If both hands play, gently check voicing (avoid LH pounding louder than RH melody)
  if (rhVels.length >= 2 && lhVels.length >= 2) {
    const meanRh = rhVels.reduce((a, b) => a + b, 0) / rhVels.length;
    const meanLh = lhVels.reduce((a, b) => a + b, 0) / lhVels.length;
    const lhExcess = meanLh - meanRh;
    if (lhExcess > 0.08) {
      const penalty = Math.min(20, Math.round(((lhExcess - 0.08) / 0.25) * 20));
      score = Math.max(20, score - penalty);
      touchHint = 'Soften LH slightly to let RH sing';
    }
  }

  return {
    touchScore: Math.max(0, Math.min(100, score)),
    touchMode: 'evenness',
    avgDynamic,
    touchHint,
  };
}

export interface NoteHoldFeedback {
  noteId: string;
  midi: number;
  kind: 'clean' | 'early' | 'overheld';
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
 * Computes BPM-aware timing windows:
 * - `perfectMs`: crisp window for 100% timing credit (~52–95ms depending on tempo)
 * - `maxWindowMs`: generous pitch-match window (up to ~44% of a beat, capped at 480ms)
 *   so playing the RIGHT pitch slightly early/late lowers Timing Score (amber)
 *   instead of falsely tanking Pitch Accuracy or drawing a duplicate wrong-note phantom!
 */
export function getTimingWindow(tempoPercent: number, bpm = 90): TimingWindowConfig {
  const clampedPct = Math.max(25, Math.min(130, tempoPercent));
  const safeBpm = Math.max(20, Math.min(240, bpm));
  const msPerBeat = 60000 / safeBpm;
  const scale = 1 + Math.max(0, 100 - clampedPct) / 110;

  const perfectMs = Math.round(
    Math.min(95, Math.max(52, 48 * scale, msPerBeat * 0.08)),
  );
  const maxWindowMs = Math.round(
    Math.min(480, Math.max(220 * scale, msPerBeat * 0.44)),
  );

  return {
    perfectMs,
    maxWindowMs,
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
  private rhythmTapOnly: boolean;
  private handFilter: HandFilter;
  private splitMidi: number;

  constructor(params: {
    notes: NoteEvent[];
    loopStartBeat: number;
    bpm: number;
    tempoPercent: number;
    startMeasure: number;
    endMeasure: number;
    /** Optional beat -> seconds converter for pieces with mid-piece tempo changes */
    beatToSeconds?: (beat: number) => number;
    /** Pitch-free Rhythm-Tap Mode: any LH/RH key matches expected hand onsets */
    rhythmTapOnly?: boolean;
    handFilter?: HandFilter;
    splitMidi?: number;
  }) {
    const msPerBeat = 60000 / params.bpm;
    this.window = getTimingWindow(params.tempoPercent, params.bpm);
    this.startMeasure = params.startMeasure;
    this.endMeasure = params.endMeasure;
    this.tempoPercent = params.tempoPercent;
    this.bpm = params.bpm;
    this.rhythmTapOnly = Boolean(params.rhythmTapOnly);
    this.handFilter = params.handFilter ?? 'both';
    this.splitMidi = params.splitMidi ?? 60;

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

  public getWindow(): TimingWindowConfig {
    return this.window;
  }

  private closeOpenMatchedNote(midi: number, elapsedMs: number): NoteHoldFeedback | null {
    // Close the most recently matched still-sounding note of this pitch
    for (let i = this.expected.length - 1; i >= 0; i--) {
      const item = this.expected[i];
      if (item.matched && item.note.midi === midi && item.releaseTimeMs === undefined) {
        item.releaseTimeMs = elapsedMs;
        if (item.hitTimeMs !== undefined) {
          const actualHoldMs = Math.max(0, elapsedMs - item.hitTimeMs);
          const evalRes = scoreNoteHoldDuration(actualHoldMs, item.expectedDurationMs);
          return { noteId: item.note.id, midi, kind: evalRes.kind };
        }
        return null;
      }
    }
    return null;
  }

  /**
   * Evaluates an incoming NoteOn event at `elapsedMs` since loop beat 0.
   * Returns feedback if matched, or null if treated as an extra/wrong note.
   */
  public recordNoteOn(midi: number, elapsedMs: number, velocity?: number): NoteHitFeedback | null {
    // Re-striking a pitch naturally ends any previous sounding hold on that pitch
    this.closeOpenMatchedNote(midi, elapsedMs);
    this.pedalSustainedMidis.delete(midi);

    // Expose active timing window for count-in / end-of-loop grace alignment
    // Find the closest unmatched expected note with the same pitch within maxWindowMs.
    // Ignore notes played way before the loop begins (warm-up taps during early count-in).
    if (elapsedMs < -this.window.maxWindowMs) {
      return null;
    }

    let bestCandidate: ExpectedTimedNote | null = null;
    let bestAbsDiff = Infinity;

    const tappedHand: Hand | null = this.rhythmTapOnly
      ? this.handFilter !== 'both'
        ? this.handFilter
        : midi < this.splitMidi
          ? 'LH'
          : 'RH'
      : null;

    for (const item of this.expected) {
      if (item.matched) continue;
      if (this.rhythmTapOnly) {
        if (tappedHand && item.note.hand !== tappedHand) continue;
      } else if (item.note.midi !== midi) {
        continue;
      }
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
    if (typeof velocity === 'number' && Number.isFinite(velocity)) {
      bestCandidate.hitVelocity = Math.max(0.05, Math.min(1, velocity));
    }
    bestCandidate.offsetMs = offsetMs;
    bestCandidate.status = status;

    // In pitch-free Rhythm-Tap Mode, one tap satisfies all simultaneous chord notes in the same hand
    if (this.rhythmTapOnly) {
      for (const item of this.expected) {
        if (
          !item.matched &&
          item.note.hand === bestCandidate.note.hand &&
          Math.abs(item.expectedTimeMs - bestCandidate.expectedTimeMs) <= 25
        ) {
          item.matched = true;
          item.hitTimeMs = elapsedMs;
          item.offsetMs = offsetMs;
          item.status = status;
          if (bestCandidate.hitVelocity !== undefined) {
            item.hitVelocity = bestCandidate.hitVelocity;
          }
        }
      }
    }

    return {
      noteId: bestCandidate.note.id,
      midi: bestCandidate.note.midi,
      status,
      offsetMs,
    };
  }

  /**
   * Records key release so Rhythm Mode can score how cleanly note durations were held.
   * Respects sustain pedal (CC64): if the damper pedal is down, the note keeps sustaining until pedal up.
   * Returns hold feedback ('clean' | 'early' | 'overheld') when a matched note closes.
   */
  public recordNoteOff(midi: number, elapsedMs: number): NoteHoldFeedback | null {
    if (this.sustainDown) {
      this.pedalSustainedMidis.add(midi);
      return null;
    }
    return this.closeOpenMatchedNote(midi, elapsedMs);
  }

  /**
   * Records sustain pedal (CC64) state changes so pedal-held notes count toward Hold accuracy.
   * Returns hold feedback for any pedal-sustained notes that closed when the pedal lifted.
   */
  public recordSustain(down: boolean, elapsedMs: number): NoteHoldFeedback[] {
    this.sustainDown = down;
    const closed: NoteHoldFeedback[] = [];
    if (!down && this.pedalSustainedMidis.size > 0) {
      for (const midi of this.pedalSustainedMidis) {
        const fb = this.closeOpenMatchedNote(midi, elapsedMs);
        if (fb) closed.push(fb);
      }
      this.pedalSustainedMidis.clear();
    }
    return closed;
  }

  /**
   * Live check for matched notes that are STILL held past their overhold threshold,
   * so the score can draw a 'long' tail immediately while the note is being overheld.
   */
  public collectNewlyOverheld(elapsedMs: number): NoteHoldFeedback[] {
    const overheld: NoteHoldFeedback[] = [];
    for (const item of this.expected) {
      if (
        item.matched &&
        item.hitTimeMs !== undefined &&
        item.releaseTimeMs === undefined &&
        !item.overheldReported
      ) {
        const currentHoldMs = elapsedMs - item.hitTimeMs;
        const evalRes = scoreNoteHoldDuration(currentHoldMs, item.expectedDurationMs);
        if (evalRes.kind === 'overheld') {
          item.overheldReported = true;
          overheld.push({ noteId: item.note.id, midi: item.note.midi, kind: 'overheld' });
        }
      }
    }
    return overheld;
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
    const velocitySamples: VelocitySample[] = [];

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

        // Smooth timing score per hit note: 100 within perfectMs, smoothly decaying to 25 at maxWindowMs
        let noteTiming = 100;
        if (absOff > this.window.perfectMs) {
          const frac = Math.min(
            1,
            (absOff - this.window.perfectMs) /
              Math.max(1, this.window.maxWindowMs - this.window.perfectMs),
          );
          noteTiming = Math.max(25, 100 - frac * 75);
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

        if (item.hitVelocity !== undefined) {
          velocitySamples.push({
            actualVel: item.hitVelocity,
            targetVel: item.note.dynamicVelocity ?? 0.68,
            hand: item.note.hand,
          });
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

    const touchEval = computeTouchScore(velocitySamples);

    const timingPoints: TimingBiasPoint[] = this.expected
      .slice()
      .sort((a, b) => a.expectedTimeMs - b.expectedTimeMs)
      .map((item) => ({
        measureNumber: item.note.measureNumber,
        beatInMeasure: item.note.beatInMeasure,
        offsetMs: item.matched && item.offsetMs !== undefined ? Math.round(item.offsetMs) : 0,
        hand: item.note.hand,
        status: item.status ?? (item.matched ? 'hit' : 'missed'),
      }));

    return {
      timestamp: Date.now(),
      mode: 'rhythm',
      rhythmTapOnly: this.rhythmTapOnly || undefined,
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
      touchScore: touchEval?.touchScore,
      touchMode: touchEval?.touchMode,
      touchHint: touchEval?.touchHint,
      overallScore,
      avgOffsetMs,
      meanAbsOffsetMs,
      passed: overallScore >= passThreshold,
      measureScores,
      timingPoints,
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
  velocitySamples?: VelocitySample[];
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

  const touchEval = params.velocitySamples ? computeTouchScore(params.velocitySamples) : null;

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
    touchScore: touchEval?.touchScore,
    touchMode: touchEval?.touchMode,
    touchHint: touchEval?.touchHint,
    overallScore: pitchAccuracy,
    avgOffsetMs: 0,
    meanAbsOffsetMs: 0,
    passed: pitchAccuracy >= passThreshold,
    measureScores,
  };
}
