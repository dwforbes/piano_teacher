import { KeySignatureInfo, NoteEvent } from '../types/music';
import { FingeringAnalysis, assignAutoFingerings } from './fingeringSolver';

export type DifficultyGrade =
  | 'Novice'
  | 'Beginner'
  | 'Early Intermediate'
  | 'Intermediate'
  | 'Advanced'
  | 'Virtuoso';

export interface DifficultySubscores {
  /** Motor velocity: mean & 90th-percentile attack rate (notes/sec) */
  speed: number;
  /** Biomechanical Viterbi fingering strain, thumb crossings, chord stretches & leaps */
  fingering: number;
  /** Simultaneous sounding polyphony & inter-hand rhythmic independence (Jaccard asynchrony) */
  polyphony: number;
  /** Shannon entropy of inter-onset intervals (IOIs) + off-beat syncopation */
  rhythm: number;
  /** Key signature accidentals, out-of-key chromaticism & keyboard span */
  reading: number;
  /** Logarithmic scale/memory endurance based on total note count */
  endurance: number;
}

export interface DifficultyTelemetry {
  attacksPerSecMean: number;
  attacksPerSecPeak: number;
  avgPolyphony: number;
  peakPolyphony: number;
  handAsynchronyPct: number;
  ioiEntropyBits: number;
  chromaticRatePct: number;
  avgFingeringStrain: number;
  crossingRatePct: number;
  totalPlayableNotes: number;
}

export interface DifficultyReport {
  /** Overall difficulty score from 1 to 100 */
  overall: number;
  grade: DifficultyGrade;
  subscores: DifficultySubscores;
  telemetry: DifficultyTelemetry;
}

/** Smooth saturating Hill curve mapping x >= 0 into [0, 100], reaching 50 at x = halfPoint */
function hillScore(x: number, halfPoint: number, exponent = 1.35): number {
  if (x <= 0) return 0;
  const xe = Math.pow(x, exponent);
  const he = Math.pow(halfPoint, exponent);
  return Math.min(100, (100 * xe) / (xe + he));
}

function clamp100(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

/** Major diatonic pitch classes for a given key signature fifths (-7..+7) */
function diatonicPitchClasses(fifths: number): Set<number> {
  // Tonic of major scale = (fifths * 7) mod 12
  const tonic = (((fifths * 7) % 12) + 12) % 12;
  const majorIntervals = [0, 2, 4, 5, 7, 9, 11];
  return new Set(majorIntervals.map((iv) => (tonic + iv) % 12));
}

export function gradeForScore(score: number): DifficultyGrade {
  if (score < 22) return 'Novice';
  if (score < 38) return 'Beginner';
  if (score < 54) return 'Early Intermediate';
  if (score < 70) return 'Intermediate';
  if (score < 84) return 'Advanced';
  return 'Virtuoso';
}

/**
 * Computes a mathematically grounded 0–100 piano difficulty score for a set of notes
 * at a given BPM, combining:
 *  1. Speed (mean & p90 windowed attacks/sec)
 *  2. Fingering Ergonomics (Viterbi biomechanical strain, crossings, stretches, leaps)
 *  3. Polyphony & Inter-Hand Independence (effective voices + onset Jaccard asynchrony)
 *  4. Rhythmic Complexity (Shannon entropy of quantized IOIs + off-beat syncopation)
 *  5. Reading & Chromaticism (key signature depth + out-of-key accidental rate + pitch range)
 *  6. Endurance (log-scaled note count)
 */
export function analyzeDifficulty(params: {
  notes: NoteEvent[];
  bpm: number;
  keySignature: KeySignatureInfo;
  precomputedFingering?: FingeringAnalysis;
}): DifficultyReport {
  const playable = params.notes.filter((n) => !n.isTiedContinuation);
  if (playable.length === 0) {
    return {
      overall: 1,
      grade: 'Novice',
      subscores: { speed: 0, fingering: 0, polyphony: 0, rhythm: 0, reading: 0, endurance: 0 },
      telemetry: {
        attacksPerSecMean: 0,
        attacksPerSecPeak: 0,
        avgPolyphony: 0,
        peakPolyphony: 0,
        handAsynchronyPct: 0,
        ioiEntropyBits: 0,
        chromaticRatePct: 0,
        avgFingeringStrain: 0,
        crossingRatePct: 0,
        totalPlayableNotes: 0,
      },
    };
  }

  const secPerBeat = 60 / Math.max(20, params.bpm);
  const fingering = params.precomputedFingering ?? assignAutoFingerings(playable);

  // ---- 1. SPEED / MOTOR VELOCITY ----
  const startTimesSec = playable
    .map((n) => n.startBeat * secPerBeat)
    .sort((a, b) => a - b);
  const minT = startTimesSec[0];
  const maxEndSec = Math.max(
    ...playable.map((n) => (n.startBeat + n.soundingDurationBeats) * secPerBeat),
  );
  const activeSpanSec = Math.max(1.5, maxEndSec - minT);

  // Group simultaneous attacks (chord strikes count as 1 + 0.35*(k-1) motor effort)
  const attackBuckets: Array<{ t: number; weight: number }> = [];
  for (const t of startTimesSec) {
    const last = attackBuckets[attackBuckets.length - 1];
    if (last && Math.abs(t - last.t) < 0.015) {
      last.weight += 0.35;
    } else {
      attackBuckets.push({ t, weight: 1.0 });
    }
  }

  const totalMotorAttacks = attackBuckets.reduce((s, b) => s + b.weight, 0);
  const attacksPerSecMean = totalMotorAttacks / activeSpanSec;

  // 90th-percentile rolling 2-second burst rate (captures fast scale runs / cadenzas)
  const windowSec = 2.0;
  const burstRates: number[] = [];
  let right = 0;
  let winWeight = 0;
  for (let left = 0; left < attackBuckets.length; left++) {
    while (
      right < attackBuckets.length &&
      attackBuckets[right].t - attackBuckets[left].t <= windowSec
    ) {
      winWeight += attackBuckets[right].weight;
      right++;
    }
    burstRates.push(winWeight / windowSec);
    winWeight -= attackBuckets[left].weight;
  }
  const attacksPerSecPeak = percentile(burstRates, 0.9);
  const effectiveSpeed = 0.4 * attacksPerSecMean + 0.6 * attacksPerSecPeak;
  const speedScore = clamp100(hillScore(effectiveSpeed, 4.2, 1.55));

  // ---- 2. FINGERING ERGONOMICS & FITTS'S LAW MOTOR STRAIN ----
  const totalSlices = Math.max(1, fingering.rh.sliceCount + fingering.lh.sliceCount);
  const wRh = fingering.rh.sliceCount / totalSlices;
  const wLh = fingering.lh.sliceCount / totalSlices;

  const avgStrain = fingering.rh.avgCost * wRh + fingering.lh.avgCost * wLh;
  const crossingRate = fingering.rh.crossingRate * wRh + fingering.lh.crossingRate * wLh;
  const stretchRate = fingering.rh.stretchRate * wRh + fingering.lh.stretchRate * wLh;
  const heldOverlapAvg =
    fingering.rh.heldOverlapRate * wRh + fingering.lh.heldOverlapRate * wLh;

  // Convert Fitts's Law index from bits/beat -> bits/sec at actual playback BPM!
  const beatsPerSec = params.bpm / 60;
  const fittsBitsPerSecMean =
    (fingering.rh.fittsIndexPerBeat * wRh + fingering.lh.fittsIndexPerBeat * wLh) * beatsPerSec;
  const fittsBitsPerSecPeak =
    Math.max(fingering.rh.fittsP90PerBeat, fingering.lh.fittsP90PerBeat) * beatsPerSec;
  const fittsCombined = 0.55 * fittsBitsPerSecMean + 0.45 * fittsBitsPerSecPeak * 0.55;

  // Combine Fitts's Law throughput, biomechanical strain, crossings, stretches & intra-hand holds
  const fingerRaw =
    fittsCombined * 0.78 +
    avgStrain * 0.52 +
    crossingRate * 9.5 +
    stretchRate * 5.2 +
    heldOverlapAvg * 7.0;
  const fingeringScore = clamp100(hillScore(fingerRaw, 6.2, 1.55));

  // ---- 3. POLYPHONY & CONTRAPUNTAL INDEPENDENCE ----
  // Count distinct active VOICES (not homophonic block chord notes in the same voice!)
  const voiceIntervals: Array<{ beat: number; delta: number; voiceKey: string }> = [];
  const seenVoiceStart = new Set<string>();
  for (const n of playable) {
    const vStartKey = `${n.voiceKey}:${Math.round(n.startBeat * 24)}`;
    if (seenVoiceStart.has(vStartKey)) continue;
    seenVoiceStart.add(vStartKey);
    voiceIntervals.push({ beat: n.startBeat, delta: +1, voiceKey: n.voiceKey });
    voiceIntervals.push({
      beat: n.startBeat + n.soundingDurationBeats,
      delta: -1,
      voiceKey: n.voiceKey,
    });
  }
  voiceIntervals.sort((a, b) => a.beat - b.beat || a.delta - b.delta);

  let curActive = 0;
  let weightedPoly = 0;
  let soundingBeats = 0;
  const activeSamples: number[] = [];
  for (let i = 0; i < voiceIntervals.length; i++) {
    curActive += voiceIntervals[i].delta;
    if (i + 1 < voiceIntervals.length) {
      const dt = voiceIntervals[i + 1].beat - voiceIntervals[i].beat;
      if (dt > 1e-4 && curActive > 0) {
        weightedPoly += curActive * dt;
        soundingBeats += dt;
        activeSamples.push(curActive);
      }
    }
  }
  const avgPolyphony = soundingBeats > 0 ? weightedPoly / soundingBeats : 1;
  const peakPolyphony = activeSamples.length > 0 ? percentile(activeSamples, 0.9) : 1;
  const distinctVoices = new Set(playable.map((n) => n.voiceKey)).size;

  // Inter-hand onset Jaccard asynchrony: 1 - |RH ∩ LH| / |RH ∪ LH|
  const quantKey = (b: number) => Math.round(b * 24);
  const rhOnsets = new Set<number>();
  const lhOnsets = new Set<number>();
  for (const n of playable) {
    const k = quantKey(n.startBeat);
    if (n.hand === 'RH') rhOnsets.add(k);
    else lhOnsets.add(k);
  }
  const unionSize = new Set([...rhOnsets, ...lhOnsets]).size;
  let interSize = 0;
  for (const k of rhOnsets) {
    if (lhOnsets.has(k)) interSize++;
  }
  const bothHandsPresent = rhOnsets.size > 0 && lhOnsets.size > 0;
  const handAsynchrony = bothHandsPresent && unionSize > 0 ? 1 - interSize / unionSize : 0;

  // True contrapuntal difficulty scales super-linearly with independent active voices (3..6 voices!)
  // and intra-hand voice independence across BOTH hands
  const extraVoices = Math.max(0, distinctVoices - 2);
  const polyRaw =
    Math.max(0, avgPolyphony - 1) * 2.1 +
    Math.max(0, peakPolyphony - 1) * 0.9 +
    Math.pow(extraVoices, 1.45) * 1.85 +
    handAsynchrony * 2.1 +
    heldOverlapAvg * 7.0;
  const polyphonyScore = clamp100(hillScore(polyRaw, 5.8, 1.5));

  // ---- 4. RHYTHMIC COMPLEXITY (SHANNON ENTROPY OF IOIs + SYNCOPATION) ----
  const uniqueOnsetBeats = Array.from(new Set(playable.map((n) => quantKey(n.startBeat))))
    .sort((a, b) => a - b)
    .map((k) => k / 24);

  const ioiCounts = new Map<number, number>();
  let totalIois = 0;
  for (let i = 1; i < uniqueOnsetBeats.length; i++) {
    const ioi = uniqueOnsetBeats[i] - uniqueOnsetBeats[i - 1];
    if (ioi <= 4.0) {
      const bin = Math.max(1, Math.round(ioi * 12));
      ioiCounts.set(bin, (ioiCounts.get(bin) ?? 0) + 1);
      totalIois++;
    }
  }

  let ioiEntropyBits = 0;
  if (totalIois > 0) {
    for (const c of ioiCounts.values()) {
      const p = c / totalIois;
      ioiEntropyBits -= p * Math.log2(p);
    }
  }

  let offbeatCount = 0;
  for (const n of playable) {
    const frac = n.beatInMeasure - Math.floor(n.beatInMeasure);
    const isOffQuarter = Math.abs(frac) > 0.04 && Math.abs(frac - 0.5) > 0.04;
    const crossesBeat =
      Math.floor(n.beatInMeasure + 0.01) !==
        Math.floor(n.beatInMeasure + n.soundingDurationBeats - 0.01) &&
      frac > 0.04;
    if (isOffQuarter || crossesBeat) offbeatCount++;
  }
  const syncopationRate = offbeatCount / playable.length;
  const rhythmRaw = ioiEntropyBits * 1.45 + syncopationRate * 4.2;
  const rhythmScore = clamp100(hillScore(rhythmRaw, 2.3, 1.5));

  // ---- 5. READING & CHROMATIC DENSITY ----
  const diatonic = diatonicPitchClasses(params.keySignature.fifths);
  let chromaticCount = 0;
  let minMidi = 127;
  let maxMidi = 0;
  for (const n of playable) {
    if (!diatonic.has(((n.midi % 12) + 12) % 12)) chromaticCount++;
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
  }
  const chromaticRate = chromaticCount / playable.length;
  const keyDepth = Math.abs(params.keySignature.fifths) / 7;
  const spanNorm = Math.min(1, Math.max(0, (maxMidi - minMidi - 18) / 42));

  const readingRaw = keyDepth * 4.5 + chromaticRate * 11.0 + spanNorm * 2.0;
  const readingScore = clamp100(hillScore(readingRaw, 2.6, 1.4));

  // ---- 6. ENDURANCE / PIECE SCALE (LOG-SCALED) ----
  const enduranceScore = clamp100(
    (100 * Math.log(1 + playable.length / 65)) / Math.log(1 + 2700 / 65),
  );

  // ---- COMPOSITE OVERALL SCORE (1–100) ----
  // Blend linear mean with peak-bottleneck dominance (the hardest 2 dimensions pull up difficulty,
  // matching how pianists experience a bottleneck like 6-voice polyphony or virtuosic speed!)
  const linear =
    fingeringScore * 0.25 +
    polyphonyScore * 0.25 +
    speedScore * 0.22 +
    rhythmScore * 0.11 +
    readingScore * 0.09 +
    enduranceScore * 0.08;

  const coreDims = [fingeringScore, polyphonyScore, speedScore, rhythmScore].sort((a, b) => b - a);
  const bottleneck = (coreDims[0] + coreDims[1]) * 0.5;
  const combined = linear * 0.72 + bottleneck * 0.28;

  // Gentle affine stretch to map musical repertoire cleanly across [10..96]
  const overall = Math.max(1, Math.min(100, Math.round((combined - 12) * 1.24)));

  return {
    overall,
    grade: gradeForScore(overall),
    subscores: {
      speed: speedScore,
      fingering: fingeringScore,
      polyphony: polyphonyScore,
      rhythm: rhythmScore,
      reading: readingScore,
      endurance: enduranceScore,
    },
    telemetry: {
      attacksPerSecMean: Number(attacksPerSecMean.toFixed(2)),
      attacksPerSecPeak: Number(attacksPerSecPeak.toFixed(2)),
      avgPolyphony: Number(avgPolyphony.toFixed(2)),
      peakPolyphony: Number(peakPolyphony.toFixed(1)),
      handAsynchronyPct: Math.round(handAsynchrony * 100),
      ioiEntropyBits: Number(ioiEntropyBits.toFixed(2)),
      chromaticRatePct: Math.round(chromaticRate * 100),
      avgFingeringStrain: Number(avgStrain.toFixed(2)),
      crossingRatePct: Math.round(crossingRate * 100),
      totalPlayableNotes: playable.length,
    },
  };
}
