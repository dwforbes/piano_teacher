import { KEY_FIFTHS_CHOICES, KeyMode, clampFifths } from './exerciseGenerator';

export type FlashDrillKind = 'key_sig' | 'scale_degree' | 'interval_ear' | 'chord_ear';
export type FlashDrillDifficulty = 'basic' | 'full';

export interface FlashChoice {
  id: string;
  label: string;
  sublabel?: string;
}

export interface FlashDrillQuestion {
  id: string;
  kind: FlashDrillKind;
  prompt: string;
  subprompt: string;
  /** For key_sig: number of fifths (-6..+6) to render on SVG staff */
  staffKeyFifths?: number;
  /** Reference audio MIDI notes to play sequentially (melodic) or together (harmonic) */
  audioMidis: number[];
  audioStyle: 'none' | 'single' | 'melodic' | 'chord';
  /** Expected pitch class(es) for MIDI answers */
  expectedPitchClasses?: number[];
  /** Exact target MIDI note (for interval_ear keyboard answer) */
  expectedExactMidi?: number;
  /** Correct choice ID for button clicks */
  correctChoiceId: string;
  /** Multiple choice options */
  choices: FlashChoice[];
  /** Pedagogical explanation shown after answering */
  explanation: string;
}

export interface FlashEvalResult {
  correct: boolean;
  message: string;
  explanation: string;
}

const PC_NAMES_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const PC_NAMES_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

function pcName(pc: number, preferFlats = false): string {
  const n = ((pc % 12) + 12) % 12;
  return preferFlats ? PC_NAMES_FLAT[n] : PC_NAMES_SHARP[n];
}

function majorTonicPc(fifths: number): number {
  return (((fifths * 7) % 12) + 12) % 12;
}

function minorTonicPc(fifths: number): number {
  return (majorTonicPc(fifths) + 9) % 12;
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickRng<T>(items: readonly T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)];
}

// ---- 1. Key Signature ID ----

const SHARP_NAMES = ['F♯', 'C♯', 'G♯', 'D♯', 'A♯', 'E♯', 'B♯'];
const FLAT_NAMES = ['B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'C♭', 'F♭'];

function describeAccidentals(fifths: number): string {
  if (fifths === 0) return 'No sharps or flats';
  if (fifths > 0) return `${fifths}♯ (${SHARP_NAMES.slice(0, fifths).join(', ')})`;
  return `${-fifths}♭ (${FLAT_NAMES.slice(0, -fifths).join(', ')})`;
}

function buildKeySigQuestion(
  difficulty: FlashDrillDifficulty,
  rng: () => number,
): FlashDrillQuestion {
  const pool =
    difficulty === 'basic'
      ? KEY_FIFTHS_CHOICES.filter((k) => Math.abs(k.fifths) <= 3)
      : KEY_FIFTHS_CHOICES;
  const target = pickRng(pool, rng);
  const mode: KeyMode = difficulty === 'basic' && rng() < 0.7 ? 'major' : rng() < 0.55 ? 'major' : 'minor';
  const tonicPc = mode === 'minor' ? minorTonicPc(target.fifths) : majorTonicPc(target.fifths);

  const distractors = shuffleWithRng(
    pool.filter((k) => k.fifths !== target.fifths),
    rng,
  ).slice(0, 3);

  const choices: FlashChoice[] = shuffleWithRng(
    [target, ...distractors].map((k) => ({
      id: `${k.fifths}_${mode}`,
      label: mode === 'minor' ? k.minor : k.major,
    })),
    rng,
  );

  return {
    id: `keysig_${target.fifths}_${mode}_${Math.floor(rng() * 1e6)}`,
    kind: 'key_sig',
    prompt: `Identify this ${mode === 'minor' ? 'Minor' : 'Major'} key signature`,
    subprompt: 'Play the tonic note (any octave) on your keyboard, or click a key below.',
    staffKeyFifths: clampFifths(target.fifths),
    audioMidis: [60 + tonicPc],
    audioStyle: 'none',
    expectedPitchClasses: [tonicPc],
    correctChoiceId: `${target.fifths}_${mode}`,
    choices,
    explanation: `${describeAccidentals(target.fifths)} = ${target.major} / ${target.minor}.`,
  };
}

// ---- 2. Scale Degree Finder ----

const DEGREE_META: Array<{
  deg: number; // 1..7
  majorSemi: number;
  minorSemi: number;
  name: string;
}> = [
  { deg: 1, majorSemi: 0, minorSemi: 0, name: 'Tonic (1st)' },
  { deg: 2, majorSemi: 2, minorSemi: 2, name: 'Supertonic (2nd)' },
  { deg: 3, majorSemi: 4, minorSemi: 3, name: 'Mediant (3rd)' },
  { deg: 4, majorSemi: 5, minorSemi: 5, name: 'Subdominant (4th)' },
  { deg: 5, majorSemi: 7, minorSemi: 7, name: 'Dominant (5th)' },
  { deg: 6, majorSemi: 9, minorSemi: 8, name: 'Submediant (6th)' },
  { deg: 7, majorSemi: 11, minorSemi: 11, name: 'Leading Tone (7th)' },
];

function buildScaleDegreeQuestion(
  difficulty: FlashDrillDifficulty,
  rng: () => number,
): FlashDrillQuestion {
  const keyPool =
    difficulty === 'basic'
      ? KEY_FIFTHS_CHOICES.filter((k) => Math.abs(k.fifths) <= 2)
      : KEY_FIFTHS_CHOICES.filter((k) => Math.abs(k.fifths) <= 5);
  const keyEntry = pickRng(keyPool, rng);
  const mode: KeyMode = difficulty === 'basic' ? 'major' : rng() < 0.65 ? 'major' : 'minor';
  const keyLabel = mode === 'minor' ? keyEntry.minor : keyEntry.major;
  const tonicPc = mode === 'minor' ? minorTonicPc(keyEntry.fifths) : majorTonicPc(keyEntry.fifths);

  // Skip degree 1 so it actually tests scale-degree thinking
  const degInfo = pickRng(DEGREE_META.slice(1), rng);
  const semitones = mode === 'minor' ? degInfo.minorSemi : degInfo.majorSemi;
  const targetPc = (tonicPc + semitones) % 12;
  const preferFlats = keyEntry.fifths < 0;
  const targetName = pcName(targetPc, preferFlats);

  const distractorPcs = shuffleWithRng(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter((pc) => pc !== targetPc),
    rng,
  ).slice(0, 3);

  const choices: FlashChoice[] = shuffleWithRng(
    [targetPc, ...distractorPcs].map((pc) => ({
      id: `pc_${pc}`,
      label: pcName(pc, preferFlats),
    })),
    rng,
  );

  // Reference tonic triad so player's ear hears the key center
  const thirdSemi = mode === 'minor' ? 3 : 4;
  const tonicMidi = 60 + tonicPc;

  return {
    id: `deg_${keyEntry.fifths}_${mode}_${degInfo.deg}_${Math.floor(rng() * 1e6)}`,
    kind: 'scale_degree',
    prompt: `In ${keyLabel}, play the ${degInfo.name}`,
    subprompt: 'Press the target key (any octave) on your keyboard, or click below.',
    audioMidis: [tonicMidi, tonicMidi + thirdSemi, tonicMidi + 7],
    audioStyle: 'chord',
    expectedPitchClasses: [targetPc],
    correctChoiceId: `pc_${targetPc}`,
    choices,
    explanation: `In ${keyLabel}, the ${degInfo.name} is ${targetName} (${semitones} semitones above ${pcName(tonicPc, preferFlats)}).`,
  };
}

// ---- 3. Interval Ear & Keyboard Trainer ----

interface IntervalDef {
  id: string;
  semitones: number;
  label: string;
  short: string;
  basic: boolean;
}

const INTERVAL_DEFS: IntervalDef[] = [
  { id: 'm2', semitones: 1, label: 'Minor 2nd', short: 'm2', basic: false },
  { id: 'M2', semitones: 2, label: 'Major 2nd', short: 'M2', basic: true },
  { id: 'm3', semitones: 3, label: 'Minor 3rd', short: 'm3', basic: true },
  { id: 'M3', semitones: 4, label: 'Major 3rd', short: 'M3', basic: true },
  { id: 'P4', semitones: 5, label: 'Perfect 4th', short: 'P4', basic: true },
  { id: 'TT', semitones: 6, label: 'Tritone', short: 'TT', basic: false },
  { id: 'P5', semitones: 7, label: 'Perfect 5th', short: 'P5', basic: true },
  { id: 'm6', semitones: 8, label: 'Minor 6th', short: 'm6', basic: false },
  { id: 'M6', semitones: 9, label: 'Major 6th', short: 'M6', basic: true },
  { id: 'm7', semitones: 10, label: 'Minor 7th', short: 'm7', basic: false },
  { id: 'M7', semitones: 11, label: 'Major 7th', short: 'M7', basic: false },
  { id: 'P8', semitones: 12, label: 'Octave', short: 'P8', basic: true },
];

function midiLabel(midi: number): string {
  const oct = Math.floor(midi / 12) - 1;
  return `${PC_NAMES_SHARP[((midi % 12) + 12) % 12]}${oct}`;
}

function buildIntervalEarQuestion(
  difficulty: FlashDrillDifficulty,
  rng: () => number,
): FlashDrillQuestion {
  const pool = difficulty === 'basic' ? INTERVAL_DEFS.filter((i) => i.basic) : INTERVAL_DEFS;
  const target = pickRng(pool, rng);
  const descending = difficulty === 'full' && rng() < 0.35;
  const anchorMidi = descending
    ? 64 + Math.floor(rng() * 10) // E4..C#5 so descending stays comfortable
    : 55 + Math.floor(rng() * 12); // G3..F#4
  const secondMidi = descending ? anchorMidi - target.semitones : anchorMidi + target.semitones;

  const distractors = shuffleWithRng(
    pool.filter((i) => i.id !== target.id),
    rng,
  ).slice(0, 3);

  const choices: FlashChoice[] = shuffleWithRng(
    [target, ...distractors].map((i) => ({
      id: i.id,
      label: i.label,
      sublabel: `${i.semitones} st`,
    })),
    rng,
  );

  const dirText = descending ? 'Descending' : 'Ascending';
  return {
    id: `iv_${target.id}_${anchorMidi}_${descending ? 'd' : 'u'}_${Math.floor(rng() * 1e6)}`,
    kind: 'interval_ear',
    prompt: `Hear the ${dirText.toLowerCase()} interval from ${midiLabel(anchorMidi)}`,
    subprompt: `Play the 2nd note on your keyboard (${midiLabel(anchorMidi)} is the anchor), or click the interval name.`,
    audioMidis: [anchorMidi, secondMidi],
    audioStyle: 'melodic',
    expectedExactMidi: secondMidi,
    expectedPitchClasses: [((secondMidi % 12) + 12) % 12],
    correctChoiceId: target.id,
    choices,
    explanation: `${dirText} ${target.label} (${target.semitones} semitones): ${midiLabel(anchorMidi)} → ${midiLabel(secondMidi)}.`,
  };
}

// ---- 4. Chord Quality & Inversion Ear Trainer ----

interface ChordDrillDef {
  id: string;
  label: string;
  intervals: number[];
  basic: boolean;
}

const CHORD_DRILL_DEFS: ChordDrillDef[] = [
  { id: 'maj', label: 'Major Triad', intervals: [0, 4, 7], basic: true },
  { id: 'min', label: 'Minor Triad', intervals: [0, 3, 7], basic: true },
  { id: 'dim', label: 'Diminished Triad', intervals: [0, 3, 6], basic: true },
  { id: 'aug', label: 'Augmented Triad', intervals: [0, 4, 8], basic: true },
  { id: 'dom7', label: 'Dominant 7th', intervals: [0, 4, 7, 10], basic: false },
  { id: 'maj7', label: 'Major 7th', intervals: [0, 4, 7, 11], basic: false },
  { id: 'min7', label: 'Minor 7th', intervals: [0, 3, 7, 10], basic: false },
];

function buildChordEarQuestion(
  difficulty: FlashDrillDifficulty,
  rng: () => number,
): FlashDrillQuestion {
  const pool = difficulty === 'basic' ? CHORD_DRILL_DEFS.filter((c) => c.basic) : CHORD_DRILL_DEFS;
  const target = pickRng(pool, rng);
  const rootMidi = 57 + Math.floor(rng() * 10); // A3..F#4
  const rootPc = rootMidi % 12;

  // Apply inversion on full difficulty
  let midis = target.intervals.map((iv) => rootMidi + iv);
  let invLabel = 'Root position';
  if (difficulty === 'full' && rng() < 0.45) {
    const inv = rng() < 0.55 ? 1 : 2;
    invLabel = inv === 1 ? '1st inversion' : '2nd inversion';
    midis = midis.map((m, idx) => (idx < inv ? m + 12 : m)).sort((a, b) => a - b);
  }

  const expectedPcs = target.intervals.map((iv) => (rootPc + iv) % 12);
  const distractors = shuffleWithRng(
    pool.filter((c) => c.id !== target.id),
    rng,
  ).slice(0, 3);

  const choices: FlashChoice[] = shuffleWithRng(
    [target, ...distractors].map((c) => ({
      id: c.id,
      label: c.label,
    })),
    rng,
  );

  return {
    id: `ch_${target.id}_${rootMidi}_${Math.floor(rng() * 1e6)}`,
    kind: 'chord_ear',
    prompt: `Identify this chord quality (Root: ${pcName(rootPc)})`,
    subprompt: `Play the chord tones on your keyboard, or click its quality below.`,
    audioMidis: midis,
    audioStyle: 'chord',
    expectedPitchClasses: expectedPcs,
    correctChoiceId: target.id,
    choices,
    explanation: `${pcName(rootPc)} ${target.label} (${invLabel}): ${expectedPcs.map((p) => pcName(p)).join(' – ')}.`,
  };
}

/** Generate a fresh Flash Drill question for the chosen category & difficulty */
export function generateFlashQuestion(
  kind: FlashDrillKind,
  difficulty: FlashDrillDifficulty = 'basic',
  rng: () => number = Math.random,
): FlashDrillQuestion {
  switch (kind) {
    case 'key_sig':
      return buildKeySigQuestion(difficulty, rng);
    case 'scale_degree':
      return buildScaleDegreeQuestion(difficulty, rng);
    case 'interval_ear':
      return buildIntervalEarQuestion(difficulty, rng);
    case 'chord_ear':
      return buildChordEarQuestion(difficulty, rng);
  }
}

/** Evaluate a multiple-choice button click */
export function evaluateChoiceAnswer(
  question: FlashDrillQuestion,
  choiceId: string,
): FlashEvalResult {
  const correct = choiceId === question.correctChoiceId;
  return {
    correct,
    message: correct ? 'Correct!' : 'Not quite — try again or inspect below',
    explanation: question.explanation,
  };
}

/**
 * Evaluate a single MIDI note press for `key_sig`, `scale_degree`, or `interval_ear`.
 * For `chord_ear`, use `evaluateMidiChordBuffer` once enough pitch classes are pressed.
 */
export function evaluateMidiNoteAnswer(
  question: FlashDrillQuestion,
  midi: number,
): FlashEvalResult | null {
  const playedPc = ((midi % 12) + 12) % 12;

  if (question.kind === 'interval_ear') {
    if (question.expectedExactMidi !== undefined) {
      // Allow exact target MIDI OR matching pitch class in the correct direction
      const anchor = question.audioMidis[0];
      const expectedDir = Math.sign(question.expectedExactMidi - anchor);
      const playedDir = Math.sign(midi - anchor);
      const correct =
        midi === question.expectedExactMidi ||
        (playedPc === ((question.expectedExactMidi % 12) + 12) % 12 &&
          (playedDir === expectedDir || midi === question.expectedExactMidi));
      return {
        correct,
        message: correct
          ? `Spot on! (${midiLabel(midi)})`
          : `Played ${midiLabel(midi)} — listen again!`,
        explanation: question.explanation,
      };
    }
  }

  if (question.kind === 'key_sig' || question.kind === 'scale_degree') {
    const targetPc = question.expectedPitchClasses?.[0];
    if (targetPc === undefined) return null;
    const correct = playedPc === targetPc;
    return {
      correct,
      message: correct
        ? `Correct! (${pcName(playedPc)})`
        : `Played ${pcName(playedPc)} — try again!`,
      explanation: question.explanation,
    };
  }

  return null;
}

/**
 * Evaluate a set of simultaneously/recently pressed MIDI pitch classes for `chord_ear`.
 * Returns `null` if the user hasn't pressed enough unique pitch classes yet to judge.
 */
export function evaluateMidiChordBuffer(
  question: FlashDrillQuestion,
  pressedMidis: number[],
): FlashEvalResult | null {
  if (question.kind !== 'chord_ear' || !question.expectedPitchClasses) return null;
  const expected = new Set(question.expectedPitchClasses);
  const played = new Set(pressedMidis.map((m) => ((m % 12) + 12) % 12));
  if (played.size < expected.size) return null;

  let allMatched = true;
  for (const pc of expected) {
    if (!played.has(pc)) {
      allMatched = false;
      break;
    }
  }
  const exactSize = played.size === expected.size;
  const correct = allMatched && exactSize;
  return {
    correct,
    message: correct
      ? 'Chord nailed on the keyboard!'
      : `Played ${Array.from(played).map((p) => pcName(p)).join('–')} — listen again`,
    explanation: question.explanation,
  };
}

// ---- Phase 3B Helper: Intervallic Sight-Reading Leap Callout Formatter ----

/**
 * Format a melodic interval (in signed semitones) as a compact, musician-friendly
 * sight-reading leap callout (e.g. `+3`, `-5`, `+8ve`, `-6`).
 * Returns `null` for unisons and small steps (`|semitones| < 3`) so the score stays uncluttered.
 */
export function formatIntervalLeapLabel(semitones: number): string | null {
  const abs = Math.abs(semitones);
  if (abs < 3 || abs > 19) return null;
  const sign = semitones > 0 ? '+' : '-';

  // Map chromatic semitones to compact generic interval numbers
  const map: Record<number, string> = {
    3: '3',
    4: '3',
    5: '4',
    6: 'TT',
    7: '5',
    8: '6',
    9: '6',
    10: '7',
    11: '7',
    12: '8ve',
    13: '9',
    14: '9',
    15: '10',
    16: '10',
    17: '11',
    19: '12',
  };
  const deg = map[abs];
  return deg ? `${sign}${deg}` : null;
}
