import { clampFifths } from './exerciseGenerator';
import { spellPitchClass } from './chordAnalyzer';

export type ProgressionId = 'pop_1564' | 'classical_1451' | 'jazz_251' | 'minor_1451' | 'baroque_circle';

export interface ProgressionChordStep {
  index: number;
  roman: string;
  symbol: string;
  rootPc: number;
  requiredPcs: number[];
  allPcs: number[];
  /** Suggested close-position upper-hand MIDI voicing around C4..G5 for audio preview & hints */
  referenceMidis: number[];
  bassMidi: number;
}

export interface ProgressionPlan {
  id: ProgressionId;
  name: string;
  description: string;
  keyFifths: number;
  isMinor: boolean;
  steps: ProgressionChordStep[];
}

export interface VoiceLeadingEval {
  correct: boolean;
  smoothness: 'first' | 'smooth' | 'good' | 'jumpy';
  avgSemitoneMove: number;
  score: number; // 0..100
  message: string;
  hint?: string;
  upperVoicingMidis: number[];
}

interface ChordSpec {
  roman: string;
  degreeSemi: number; // semitones above key tonic
  intervals: number[];
  suffix: string;
}

const PROGRESSIONS: Record<
  ProgressionId,
  { name: string; description: string; isMinor: boolean; chords: ChordSpec[] }
> = {
  classical_1451: {
    name: 'Classical Cadence (I – IV – V7 – I)',
    description: 'Essential Baroque/Classical cadence — keep common tones stationary!',
    isMinor: false,
    chords: [
      { roman: 'I', degreeSemi: 0, intervals: [0, 4, 7], suffix: '' },
      { roman: 'IV', degreeSemi: 5, intervals: [0, 4, 7], suffix: '' },
      { roman: 'V7', degreeSemi: 7, intervals: [0, 4, 7, 10], suffix: '7' },
      { roman: 'I', degreeSemi: 0, intervals: [0, 4, 7], suffix: '' },
    ],
  },
  pop_1564: {
    name: 'Modern Axis (I – V – vi – IV)',
    description: 'Ubiquitous 4-chord progression — practice smooth inversions with minimal hand jumps.',
    isMinor: false,
    chords: [
      { roman: 'I', degreeSemi: 0, intervals: [0, 4, 7], suffix: '' },
      { roman: 'V', degreeSemi: 7, intervals: [0, 4, 7], suffix: '' },
      { roman: 'vi', degreeSemi: 9, intervals: [0, 3, 7], suffix: 'm' },
      { roman: 'IV', degreeSemi: 5, intervals: [0, 4, 7], suffix: '' },
    ],
  },
  jazz_251: {
    name: 'Turnaround (ii7 – V7 – Imaj7 – I)',
    description: 'Classic 7th-chord guide-tone voice leading (3rds & 7ths move by half/whole step).',
    isMinor: false,
    chords: [
      { roman: 'ii7', degreeSemi: 2, intervals: [0, 3, 7, 10], suffix: 'm7' },
      { roman: 'V7', degreeSemi: 7, intervals: [0, 4, 7, 10], suffix: '7' },
      { roman: 'Imaj7', degreeSemi: 0, intervals: [0, 4, 7, 11], suffix: 'maj7' },
      { roman: 'I', degreeSemi: 0, intervals: [0, 4, 7], suffix: '' },
    ],
  },
  minor_1451: {
    name: 'Harmonic Minor (i – iv – V7 – i)',
    description: 'Minor-key cadence with raised leading tone on V7.',
    isMinor: true,
    chords: [
      { roman: 'i', degreeSemi: 0, intervals: [0, 3, 7], suffix: 'm' },
      { roman: 'iv', degreeSemi: 5, intervals: [0, 3, 7], suffix: 'm' },
      { roman: 'V7', degreeSemi: 7, intervals: [0, 4, 7, 10], suffix: '7' },
      { roman: 'i', degreeSemi: 0, intervals: [0, 3, 7], suffix: 'm' },
    ],
  },
  baroque_circle: {
    name: 'Baroque Circle (I – vi – ii – V7)',
    description: 'Bach-style descending-fifths sequence.',
    isMinor: false,
    chords: [
      { roman: 'I', degreeSemi: 0, intervals: [0, 4, 7], suffix: '' },
      { roman: 'vi', degreeSemi: 9, intervals: [0, 3, 7], suffix: 'm' },
      { roman: 'ii', degreeSemi: 2, intervals: [0, 3, 7], suffix: 'm' },
      { roman: 'V7', degreeSemi: 7, intervals: [0, 4, 7, 10], suffix: '7' },
    ],
  },
};

export const PROGRESSION_OPTIONS: Array<{ id: ProgressionId; label: string }> = [
  { id: 'classical_1451', label: 'I – IV – V7 – I' },
  { id: 'pop_1564', label: 'I – V – vi – IV' },
  { id: 'jazz_251', label: 'ii7 – V7 – Imaj7' },
  { id: 'minor_1451', label: 'i – iv – V7 – i' },
  { id: 'baroque_circle', label: 'I – vi – ii – V7' },
];

/** Build closest inversion of `pcs` around `prevMidis` (or centered near E4=64 if first chord) */
export function buildClosestVoicing(pcs: number[], prevMidis: number[] | null): number[] {
  const center =
    prevMidis && prevMidis.length > 0
      ? prevMidis.reduce((a, b) => a + b, 0) / prevMidis.length
      : 64;

  // Try all close-position inversions starting in octaves 3 and 4, pick smallest avg distance to prevMidis
  let bestVoicing: number[] = [];
  let bestCost = Infinity;

  for (let startOct = 3; startOct <= 4; startOct++) {
    for (let inv = 0; inv < pcs.length; inv++) {
      const rotated = [...pcs.slice(inv), ...pcs.slice(0, inv)];
      const voicing: number[] = [];
      let prev = startOct * 12 + 12 + rotated[0];
      voicing.push(prev);
      for (let i = 1; i < rotated.length; i++) {
        let m = Math.floor(prev / 12) * 12 + rotated[i];
        while (m <= prev) m += 12;
        voicing.push(m);
        prev = m;
      }
      const mean = voicing.reduce((a, b) => a + b, 0) / voicing.length;
      if (mean < 56 || mean > 74) continue;

      const cost =
        prevMidis && prevMidis.length > 0
          ? computeVoicingDistance(prevMidis, voicing)
          : Math.abs(mean - center);
      if (cost < bestCost) {
        bestCost = cost;
        bestVoicing = voicing;
      }
    }
  }

  return bestVoicing.length > 0 ? bestVoicing : pcs.map((pc) => 60 + pc);
}

/** Average semitone movement between two sorted upper-hand chord voicings (1-to-1 voice pairing) */
export function computeVoicingDistance(prevMidis: number[], nextMidis: number[]): number {
  if (prevMidis.length === 0 || nextMidis.length === 0) return 0;
  const a = prevMidis.slice().sort((x, y) => x - y);
  const b = nextMidis.slice().sort((x, y) => x - y);

  // Pair voices by sorted register position (bass/tenor/alto/soprano) so parallel hand jumps
  // like C4-E4-G4 -> F4-A4-C5 measure the true 5-semitone shift instead of collapsing onto G4.
  const n = Math.max(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const idxA = Math.min(a.length - 1, Math.round((i / Math.max(1, n - 1)) * (a.length - 1)));
    const idxB = Math.min(b.length - 1, Math.round((i / Math.max(1, n - 1)) * (b.length - 1)));
    sum += Math.abs(b[idxB] - a[idxA]);
  }
  return +(sum / n).toFixed(2);
}

export function buildProgressionPlan(
  id: ProgressionId,
  keyFifths: number,
): ProgressionPlan {
  const f = clampFifths(keyFifths);
  const def = PROGRESSIONS[id];
  const majorTonicPc = (((f * 7) % 12) + 12) % 12;
  const tonicPc = def.isMinor ? (majorTonicPc + 9) % 12 : majorTonicPc;

  let prevRef: number[] | null = null;
  const steps: ProgressionChordStep[] = def.chords.map((c, index) => {
    const rootPc = (tonicPc + c.degreeSemi) % 12;
    const allPcs = c.intervals.map((iv) => (rootPc + iv) % 12);
    // Allow omitting the 5th on 4-note 7th chords (standard jazz/classical voicing practice!)
    const requiredPcs =
      c.intervals.length === 4
        ? [allPcs[0], allPcs[1], allPcs[3]] // root, 3rd, 7th
        : allPcs;
    const rootName = spellPitchClass(rootPc, f, def.isMinor && c.degreeSemi === 7);
    const referenceMidis = buildClosestVoicing(allPcs, prevRef);
    prevRef = referenceMidis;

    // Bass root comfortably in C3..B3 (48..59)
    const bassMidi = 48 + rootPc;

    return {
      index,
      roman: c.roman,
      symbol: `${rootName}${c.suffix}`,
      rootPc,
      requiredPcs,
      allPcs,
      referenceMidis,
      bassMidi,
    };
  });

  return {
    id,
    name: def.name,
    description: def.description,
    keyFifths: f,
    isMinor: def.isMinor,
    steps,
  };
}

/**
 * Evaluate a chord played live on the QX61 against the current progression step.
 * Returns `null` if fewer than `requiredPcs.length` unique pitch classes are currently collected.
 */
export function evaluateVoiceLedChord(
  step: ProgressionChordStep,
  playedMidis: number[],
  prevUpperVoicing: number[] | null,
  keyFifths: number,
): VoiceLeadingEval | null {
  const uniqueMidis = Array.from(new Set(playedMidis)).sort((a, b) => a - b);
  const playedPcs = new Set(uniqueMidis.map((m) => ((m % 12) + 12) % 12));
  if (playedPcs.size < step.requiredPcs.length) return null;

  const allowedPcs = new Set(step.allPcs);
  const missingReq = step.requiredPcs.filter((pc) => !playedPcs.has(pc));
  const extraWrong = Array.from(playedPcs).filter((pc) => !allowedPcs.has(pc));

  // Separate upper-hand voicing (drop lowest isolated bass note if >3 notes and gap >= 5 semitones)
  const upperVoicingMidis =
    uniqueMidis.length >= 4 && uniqueMidis[1] - uniqueMidis[0] >= 5
      ? uniqueMidis.slice(1)
      : uniqueMidis;

  if (missingReq.length > 0 || extraWrong.length > 0) {
    const missingNames = missingReq.map((p) => spellPitchClass(p, keyFifths)).join(', ');
    const wrongNames = extraWrong.map((p) => spellPitchClass(p, keyFifths)).join(', ');
    const msg =
      extraWrong.length > 0
        ? `Wrong tone${extraWrong.length > 1 ? 's' : ''}: ${wrongNames} (need ${step.symbol})`
        : `Missing ${missingNames} for ${step.symbol}`;
    return {
      correct: false,
      smoothness: 'jumpy',
      avgSemitoneMove: 0,
      score: 0,
      message: msg,
      hint: `Chord tones: ${step.allPcs.map((p) => spellPitchClass(p, keyFifths)).join(' – ')}`,
      upperVoicingMidis,
    };
  }

  if (!prevUpperVoicing || prevUpperVoicing.length === 0) {
    return {
      correct: true,
      smoothness: 'first',
      avgSemitoneMove: 0,
      score: 100,
      message: `${step.symbol} locked in!`,
      upperVoicingMidis,
    };
  }

  const dist = computeVoicingDistance(prevUpperVoicing, upperVoicingMidis);
  const optimal = buildClosestVoicing(step.allPcs, prevUpperVoicing);
  const optNames = optimal.map((m) => spellPitchClass(m % 12, keyFifths)).join('–');

  if (dist <= 2.5) {
    return {
      correct: true,
      smoothness: 'smooth',
      avgSemitoneMove: dist,
      score: 100,
      message: `Smooth voice leading! (avg ${dist} st move)`,
      upperVoicingMidis,
    };
  }
  if (dist <= 4.0) {
    return {
      correct: true,
      smoothness: 'good',
      avgSemitoneMove: dist,
      score: 85,
      message: `Good voicing (avg ${dist} st move)`,
      hint: `Even closer inversion: ${optNames}`,
      upperVoicingMidis,
    };
  }
  return {
    correct: true,
    smoothness: 'jumpy',
    avgSemitoneMove: dist,
    score: 68,
    message: `Correct ${step.symbol}, but jumpy (avg ${dist} st)`,
    hint: `Try inversion ${optNames} to stay close to the previous hand position!`,
    upperVoicingMidis,
  };
}
