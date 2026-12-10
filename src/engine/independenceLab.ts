import { buildHolidayGrandStaffXml, MeasureVoiceSpec } from '../scores/holidayScores';
import { GeneratedExercise } from './exerciseGenerator';

// ---- 1. Voicing / Dynamics Balance Evaluator ----

export type VoicingTargetMode = 'rh_louder' | 'lh_louder';

export interface VoicingBalanceSnapshot {
  lhAvgMidiVel: number; // 0..127
  rhAvgMidiVel: number; // 0..127
  delta: number; // positive = favored hand is louder
  passed: boolean;
  label: string;
}

/**
 * Evaluates RH vs. LH MIDI velocity separation (0..1 normalized velocities) for melody voicing.
 * Target: favored hand must be at least +16 MIDI velocity units louder (e.g. RH f vs LH p).
 */
export function evaluateVoicingBalance(
  lhVelocities: number[],
  rhVelocities: number[],
  target: VoicingTargetMode,
  minDeltaMidi = 16,
): VoicingBalanceSnapshot {
  const avg = (arr: number[]) =>
    arr.length === 0 ? 0 : Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 127);

  const lhAvgMidiVel = avg(lhVelocities);
  const rhAvgMidiVel = avg(rhVelocities);
  const delta = target === 'rh_louder' ? rhAvgMidiVel - lhAvgMidiVel : lhAvgMidiVel - rhAvgMidiVel;
  const bothPlayed = lhVelocities.length > 0 && rhVelocities.length > 0;
  const passed = bothPlayed && delta >= minDeltaMidi;

  let label = 'Play both hands together to measure LH vs. RH voicing balance';
  if (bothPlayed) {
    if (passed) {
      label =
        target === 'rh_louder'
          ? `Great melody projection! RH +${delta} louder than LH`
          : `Great bass voicing! LH +${delta} louder than RH`;
    } else if (delta > 0) {
      label = `Almost there (+${delta} delta — widen contrast to ≥ +${minDeltaMidi})`;
    } else {
      label =
        target === 'rh_louder'
          ? `LH is overpowering RH (${delta}) — lighten your left hand!`
          : `RH is overpowering LH (${delta}) — bring out the left hand!`;
    }
  }

  return { lhAvgMidiVel, rhAvgMidiVel, delta, passed, label };
}

// ---- 2. Articulation Contrast Evaluator (Legato vs. Staccato) ----

export type ArticulationSide = 'rh_legato_lh_staccato' | 'lh_legato_rh_staccato';

export interface ArticulationSample {
  hand: 'LH' | 'RH';
  holdRatio: number; // actualHeldMs / expectedBeatMs
}

export interface ArticulationContrastEval {
  legatoAvgPct: number;
  staccatoAvgPct: number;
  legatoPassed: boolean;
  staccatoPassed: boolean;
  overallPassed: boolean;
  tip: string;
}

/**
 * Evaluates opposite-hand articulation contrast:
 * - Legato hand must average >= 78% hold ratio
 * - Staccato hand must average <= 50% hold ratio
 */
export function evaluateArticulationContrast(
  samples: ArticulationSample[],
  mode: ArticulationSide,
): ArticulationContrastEval {
  const legatoHand = mode === 'rh_legato_lh_staccato' ? 'RH' : 'LH';
  const staccatoHand = legatoHand === 'RH' ? 'LH' : 'RH';
  const legArr = samples.filter((s) => s.hand === legatoHand).map((s) => s.holdRatio);
  const stacArr = samples.filter((s) => s.hand === staccatoHand).map((s) => s.holdRatio);

  const avgPct = (arr: number[]) =>
    arr.length === 0 ? 0 : Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100);

  const legatoAvgPct = avgPct(legArr);
  const staccatoAvgPct = avgPct(stacArr);
  const legatoPassed = legArr.length >= 2 && legatoAvgPct >= 78;
  const staccatoPassed = stacArr.length >= 2 && staccatoAvgPct <= 50;
  const overallPassed = legatoPassed && staccatoPassed;

  let tip = `Hold ${legatoHand} smoothly legato (≥78%) while bouncing ${staccatoHand} crisp staccato (≤50%).`;
  if (legArr.length >= 2 && stacArr.length >= 2) {
    if (overallPassed) {
      tip = `Crisp hand independence! ${legatoHand} Legato ${legatoAvgPct}% vs. ${staccatoHand} Staccato ${staccatoAvgPct}%`;
    } else if (!legatoPassed && !staccatoPassed) {
      tip = `Hold ${legatoHand} longer (${legatoAvgPct}%) and lift ${staccatoHand} sharper (${staccatoAvgPct}%).`;
    } else if (!legatoPassed) {
      tip = `${staccatoHand} staccato is crisp — connect ${legatoHand} smoothly (${legatoAvgPct}% → ≥78%).`;
    } else {
      tip = `${legatoHand} legato is smooth — make ${staccatoHand} crisper (${staccatoAvgPct}% → ≤50%).`;
    }
  }

  return {
    legatoAvgPct,
    staccatoAvgPct,
    legatoPassed,
    staccatoPassed,
    overallPassed,
    tip,
  };
}

/** Generate a playable 4-bar 5-finger grand-staff study specifically for Legato-vs-Staccato or Voicing drill */
export function generateIndependenceStudyXml(
  kind: 'voicing' | 'articulation',
): GeneratedExercise {
  const rhBars = [
    ['C4', 'D4', 'E4', 'F4'],
    ['G4', 'F4', 'E4', 'D4'],
    ['E4', 'F4', 'G4', 'E4'],
    ['F4', 'D4', 'C4', 'C4'],
  ];
  const lhBars = [
    ['C3', 'G3', 'E3', 'G3'],
    ['D3', 'G3', 'B2', 'G3'],
    ['C3', 'G3', 'E3', 'G3'],
    ['F2', 'G2', 'C3', 'C3'],
  ];

  const measures: MeasureVoiceSpec[][] = rhBars.map((rh, i) => [
    {
      voice: 1,
      staff: 1,
      notes: rh.map((pitch, idx) => ({
        pitch,
        dur: i === 3 && idx === 2 ? 8 : 4,
        type: (i === 3 && idx === 2 ? 'half' : 'quarter') as 'half' | 'quarter',
      })).slice(0, i === 3 ? 3 : 4),
    },
    {
      voice: 2,
      staff: 2,
      notes: lhBars[i].map((pitch, idx) => ({
        pitch,
        dur: i === 3 && idx === 2 ? 8 : 4,
        type: (i === 3 && idx === 2 ? 'half' : 'quarter') as 'half' | 'quarter',
      })).slice(0, i === 3 ? 3 : 4),
    },
  ]);

  const title =
    kind === 'voicing'
      ? 'Independence Study: Melody Voicing Balance'
      : 'Independence Study: Legato vs. Staccato';

  const xml = buildHolidayGrandStaffXml({
    title,
    composer: 'ClavierLab Technique Lab',
    fifths: 0,
    beats: 4,
    beatType: 4,
    divisions: 4,
    tempoBpm: 76,
    measures,
  });

  return {
    id: `indep_${kind}_study`,
    xml,
    title,
    subtitle: kind === 'voicing' ? 'Play RH louder (mf–f) than LH (pp–p)' : 'One hand Legato, opposite hand Staccato',
    keyLabel: 'C Major',
    bpm: 76,
  };
}

// ---- 3. Polyrhythm Tap Trainer (2:3 and 3:4 LCM Beat Grid) ----

export type PolyrhythmRatio = '2:3' | '3:2' | '3:4' | '4:3';

export interface PolyrhythmSpec {
  ratio: PolyrhythmRatio;
  lhPulses: number;
  rhPulses: number;
  lcmTicks: number; // 6 for 2:3 / 3:2; 12 for 3:4 / 4:3
  lhTicks: number[]; // tick indices in [0..lcmTicks-1]
  rhTicks: number[];
  mnemonic: string;
}

export function getPolyrhythmSpec(ratio: PolyrhythmRatio): PolyrhythmSpec {
  switch (ratio) {
    case '2:3':
      return {
        ratio,
        lhPulses: 2,
        rhPulses: 3,
        lcmTicks: 6,
        lhTicks: [0, 3],
        rhTicks: [0, 2, 4],
        mnemonic: '"Nice cup of tea" (Both · R · L · R)',
      };
    case '3:2':
      return {
        ratio,
        lhPulses: 3,
        rhPulses: 2,
        lcmTicks: 6,
        lhTicks: [0, 2, 4],
        rhTicks: [0, 3],
        mnemonic: '"Nice cup of tea" (Both · L · R · L)',
      };
    case '3:4':
      return {
        ratio,
        lhPulses: 3,
        rhPulses: 4,
        lcmTicks: 12,
        lhTicks: [0, 4, 8],
        rhTicks: [0, 3, 6, 9],
        mnemonic: '"Pass the god-damn but-ter" (Both · R · L · R · L · R)',
      };
    case '4:3':
      return {
        ratio,
        lhPulses: 4,
        rhPulses: 3,
        lcmTicks: 12,
        lhTicks: [0, 3, 6, 9],
        rhTicks: [0, 4, 8],
        mnemonic: '"Pass the god-damn but-ter" (Both · L · R · L · R · L)',
      };
  }
}

export interface PolyrhythmTapEval {
  hand: 'LH' | 'RH';
  offsetMs: number;
  onBeat: boolean;
  nearestTick: number;
}

/**
 * Evaluates a live LH or RH tap against the repeating polyrhythm cycle of length `cycleDurationMs`.
 * Returns signed timing offset in ms relative to that hand's nearest target pulse.
 */
export function evaluatePolyrhythmTap(
  spec: PolyrhythmSpec,
  hand: 'LH' | 'RH',
  elapsedMs: number,
  cycleDurationMs: number,
  toleranceMs = 95,
): PolyrhythmTapEval {
  const phase = ((elapsedMs % cycleDurationMs) + cycleDurationMs) % cycleDurationMs;
  const targets = hand === 'LH' ? spec.lhTicks : spec.rhTicks;
  const tickMs = cycleDurationMs / spec.lcmTicks;

  let bestOffset = Infinity;
  let bestTick = targets[0];

  for (const tick of targets) {
    const targetMs = tick * tickMs;
    // Shortest circular signed distance on [0, cycleDurationMs)
    let diff = phase - targetMs;
    if (diff > cycleDurationMs / 2) diff -= cycleDurationMs;
    if (diff < -cycleDurationMs / 2) diff += cycleDurationMs;
    if (Math.abs(diff) < Math.abs(bestOffset)) {
      bestOffset = diff;
      bestTick = tick;
    }
  }

  return {
    hand,
    offsetMs: Math.round(bestOffset),
    onBeat: Math.abs(bestOffset) <= toleranceMs,
    nearestTick: bestTick,
  };
}
