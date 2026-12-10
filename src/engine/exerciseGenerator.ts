import { HandFilter } from '../types/music';
import { buildHolidayGrandStaffXml, MeasureVoiceSpec, SimpleNote } from '../scores/holidayScores';

export type WarmupKind = 'scale' | 'arpeggio' | 'cadence' | 'full';
export type KeyMode = 'major' | 'minor';
export type SightReadingLevel = 1 | 2 | 3 | 4;
export type SightReadingTimeSig = '4/4' | '3/4' | '6/8';

export interface GeneratedExercise {
  id: string;
  xml: string;
  title: string;
  subtitle: string;
  keyLabel: string;
  bpm: number;
  seed?: number;
}

export interface KeyWarmupOptions {
  keyFifths: number;
  mode: KeyMode;
  kind: WarmupKind;
  octaves: 1 | 2;
  hands: HandFilter;
}

export interface SightReadingOptions {
  keyFifths: number;
  mode: KeyMode;
  level: SightReadingLevel;
  bars: 4 | 8;
  timeSig: SightReadingTimeSig;
  hands: HandFilter;
  seed?: number;
}

// ---- Diatonic Key & Pitch Spelling Utilities ----

const LETTER_ORDER = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const LETTER_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

const MAJOR_KEY_BY_FIFTHS: Record<number, { step: string; alter: number; label: string }> = {
  [-6]: { step: 'G', alter: -1, label: 'G♭ Major' },
  [-5]: { step: 'D', alter: -1, label: 'D♭ Major' },
  [-4]: { step: 'A', alter: -1, label: 'A♭ Major' },
  [-3]: { step: 'E', alter: -1, label: 'E♭ Major' },
  [-2]: { step: 'B', alter: -1, label: 'B♭ Major' },
  [-1]: { step: 'F', alter: 0, label: 'F Major' },
  [0]: { step: 'C', alter: 0, label: 'C Major' },
  [1]: { step: 'G', alter: 0, label: 'G Major' },
  [2]: { step: 'D', alter: 0, label: 'D Major' },
  [3]: { step: 'A', alter: 0, label: 'A Major' },
  [4]: { step: 'E', alter: 0, label: 'E Major' },
  [5]: { step: 'B', alter: 0, label: 'B Major' },
  [6]: { step: 'F', alter: 1, label: 'F♯ Major' },
};

const MINOR_KEY_BY_FIFTHS: Record<number, { step: string; alter: number; label: string }> = {
  [-6]: { step: 'E', alter: -1, label: 'E♭ Minor' },
  [-5]: { step: 'B', alter: -1, label: 'B♭ Minor' },
  [-4]: { step: 'F', alter: 0, label: 'F Minor' },
  [-3]: { step: 'C', alter: 0, label: 'C Minor' },
  [-2]: { step: 'G', alter: 0, label: 'G Minor' },
  [-1]: { step: 'D', alter: 0, label: 'D Minor' },
  [0]: { step: 'A', alter: 0, label: 'A Minor' },
  [1]: { step: 'E', alter: 0, label: 'E Minor' },
  [2]: { step: 'B', alter: 0, label: 'B Minor' },
  [3]: { step: 'F', alter: 1, label: 'F♯ Minor' },
  [4]: { step: 'C', alter: 1, label: 'C♯ Minor' },
  [5]: { step: 'G', alter: 1, label: 'G♯ Minor' },
  [6]: { step: 'D', alter: 1, label: 'D♯ Minor' },
};

export const KEY_FIFTHS_CHOICES: Array<{ fifths: number; major: string; minor: string }> = [
  { fifths: 0, major: 'C Major', minor: 'A Minor' },
  { fifths: 1, major: 'G Major', minor: 'E Minor' },
  { fifths: -1, major: 'F Major', minor: 'D Minor' },
  { fifths: 2, major: 'D Major', minor: 'B Minor' },
  { fifths: -2, major: 'B♭ Major', minor: 'G Minor' },
  { fifths: 3, major: 'A Major', minor: 'F♯ Minor' },
  { fifths: -3, major: 'E♭ Major', minor: 'C Minor' },
  { fifths: 4, major: 'E Major', minor: 'C♯ Minor' },
  { fifths: -4, major: 'A♭ Major', minor: 'F Minor' },
  { fifths: 5, major: 'B Major', minor: 'G♯ Minor' },
  { fifths: -5, major: 'D♭ Major', minor: 'B♭ Minor' },
  { fifths: 6, major: 'F♯ Major', minor: 'D♯ Minor' },
  { fifths: -6, major: 'G♭ Major', minor: 'E♭ Minor' },
];

export function clampFifths(fifths: number): number {
  return Math.max(-6, Math.min(6, Math.round(fifths)));
}

export function getKeyDisplayLabel(fifths: number, mode: KeyMode): string {
  const f = clampFifths(fifths);
  return mode === 'minor' ? MINOR_KEY_BY_FIFTHS[f].label : MAJOR_KEY_BY_FIFTHS[f].label;
}

interface SpelledNote {
  step: string;
  alter: number;
  octave: number;
  midi: number;
  token: string;
}

function getKeyAlterMap(fifths: number): Record<string, number> {
  const map: Record<string, number> = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (fifths > 0) {
    for (let i = 0; i < Math.min(7, fifths); i++) map[SHARP_ORDER[i]] = 1;
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(7, -fifths); i++) map[FLAT_ORDER[i]] = -1;
  }
  return map;
}

function formatPitchToken(step: string, alter: number, octave: number): string {
  // Handle rare double-sharp/flat gracefully by respelling to an equivalent single-accidental pitch
  if (alter >= 2 || alter <= -2) {
    const midi = (octave + 1) * 12 + LETTER_SEMITONE[step] + alter;
    const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    const pc = ((midi % 12) + 12) % 12;
    const oct = Math.floor(midi / 12) - 1;
    return `${names[pc]}${oct}`;
  }
  const acc = alter === 1 ? '#' : alter === -1 ? 'b' : '';
  return `${step}${acc}${octave}`;
}

/**
 * Build a diatonic scale starting from a comfortable keyboard anchor octave.
 * `degreeOffset` 0 = tonic, 1 = supertonic, ..., 7 = octave above tonic, -1 = leading tone below.
 * When `harmonicMinor` is true in minor mode, raises the 7th degree by 1 semitone.
 */
function buildScaleDegreeNote(
  fifths: number,
  mode: KeyMode,
  baseOctave: number,
  degreeOffset: number,
  harmonicMinor = false,
): SpelledNote {
  const f = clampFifths(fifths);
  const tonicInfo = mode === 'minor' ? MINOR_KEY_BY_FIFTHS[f] : MAJOR_KEY_BY_FIFTHS[f];
  const tonicLetterIdx = LETTER_ORDER.indexOf(tonicInfo.step as (typeof LETTER_ORDER)[number]);
  const alterMap = getKeyAlterMap(f);

  const absLetterIdx = tonicLetterIdx + degreeOffset;
  const octShift = Math.floor(absLetterIdx / 7);
  const letterIdx = ((absLetterIdx % 7) + 7) % 7;
  const step = LETTER_ORDER[letterIdx];
  let alter = alterMap[step];

  // Raise 7th scale degree in harmonic minor (degreeOffset mod 7 === 6)
  const scaleDeg = ((degreeOffset % 7) + 7) % 7;
  if (mode === 'minor' && harmonicMinor && scaleDeg === 6) {
    alter += 1;
  }

  const octave = baseOctave + octShift;
  const midi = (octave + 1) * 12 + LETTER_SEMITONE[step] + alter;
  return {
    step,
    alter,
    octave,
    midi,
    token: formatPitchToken(step, alter, octave),
  };
}

/** Pick comfortable RH and LH starting octaves so scales stay squarely inside a 61-key QX61 (C2..C7) */
function chooseAnchorOctaves(fifths: number, mode: KeyMode, octaves: 1 | 2): { rhOct: number; lhOct: number } {
  const tonicC4Test = buildScaleDegreeNote(fifths, mode, 4, 0);
  // If tonic in octave 4 is A4/Bb4/B4 and we do 2 octaves, start RH at octave 3 or keep within C4..C6
  const rhOct = tonicC4Test.midi >= 69 && octaves === 2 ? 3 : 4;
  const lhOct = tonicC4Test.midi >= 69 ? 2 : 3;
  // Ensure LH stays above C2 (36) and below C4 (60)
  const lhMidi = buildScaleDegreeNote(fifths, mode, lhOct, 0).midi;
  const adjLhOct = lhMidi < 38 ? lhOct + 1 : lhMidi >= 57 && octaves === 2 ? lhOct - 1 : lhOct;
  return { rhOct, lhOct: adjLhOct };
}

// ---- Canonical Piano Scale Fingerings (ABRSM / RCM Standard) ----

interface ScaleFingeringPattern {
  rh1: number[];
  rh2: number[];
  lh1: number[];
  lh2: number[];
}

const STANDARD_SCALE_FINGERING: ScaleFingeringPattern = {
  rh1: [1, 2, 3, 1, 2, 3, 4, 5],
  rh2: [1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5],
  lh1: [5, 4, 3, 2, 1, 3, 2, 1],
  lh2: [5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1],
};

function getCanonicalScaleFingerings(fifths: number, mode: KeyMode): ScaleFingeringPattern {
  const f = clampFifths(fifths);

  if (mode === 'major') {
    if (f === -1) {
      // F major: RH avoids thumb on Bb -> 1234 1234
      return {
        rh1: [1, 2, 3, 4, 1, 2, 3, 4],
        rh2: [1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 4],
        lh1: [5, 4, 3, 2, 1, 3, 2, 1],
        lh2: [5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1],
      };
    }
    if (f === 5) {
      // B major: LH starts on 4
      return {
        rh1: [1, 2, 3, 1, 2, 3, 4, 5],
        rh2: [1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5],
        lh1: [4, 3, 2, 1, 4, 3, 2, 1],
        lh2: [4, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1],
      };
    }
    if (f === -2) {
      // Bb major
      return {
        rh1: [2, 1, 2, 3, 1, 2, 3, 4],
        rh2: [2, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4],
        lh1: [3, 2, 1, 4, 3, 2, 1, 3],
        lh2: [3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3],
      };
    }
    if (f === -3 || f === -4) {
      // Eb major / Ab major
      return {
        rh1: [3, 1, 2, 3, 4, 1, 2, 3],
        rh2: [3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3],
        lh1: [3, 2, 1, 4, 3, 2, 1, 3],
        lh2: [3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3],
      };
    }
    if (f === -5) {
      // Db major
      return {
        rh1: [2, 3, 1, 2, 3, 4, 1, 2],
        rh2: [2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 1, 2],
        lh1: [3, 2, 1, 4, 3, 2, 1, 3],
        lh2: [3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3],
      };
    }
    if (f === 6 || f === -6) {
      // F# / Gb major
      return {
        rh1: [2, 3, 4, 1, 2, 3, 1, 2],
        rh2: [2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2],
        lh1: [4, 3, 2, 1, 3, 2, 1, 4],
        lh2: [4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4],
      };
    }
    return STANDARD_SCALE_FINGERING;
  }

  // Minor keys
  if (f === -4) {
    // F minor: RH avoids thumb on Bb/Ab
    return {
      rh1: [1, 2, 3, 4, 1, 2, 3, 4],
      rh2: [1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 4],
      lh1: [5, 4, 3, 2, 1, 3, 2, 1],
      lh2: [5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1],
    };
  }
  if (f === 2) {
    // B minor: LH starts on 4
    return {
      rh1: [1, 2, 3, 1, 2, 3, 4, 5],
      rh2: [1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5],
      lh1: [4, 3, 2, 1, 4, 3, 2, 1],
      lh2: [4, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1],
    };
  }
  if (f === 3 || f === 4 || f === 5) {
    // F# / C# / G# minor
    return {
      rh1: [2, 3, 1, 2, 3, 1, 2, 3],
      rh2: [2, 3, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3],
      lh1: [3, 2, 1, 4, 3, 2, 1, 3],
      lh2: [3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3],
    };
  }
  if (f === -5 || f === -6 || f === 6) {
    // Bb / Eb / D# minor
    return {
      rh1: [2, 1, 2, 3, 1, 2, 3, 4],
      rh2: [2, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4],
      lh1: [2, 1, 3, 2, 1, 4, 3, 2],
      lh2: [2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2],
    };
  }
  return STANDARD_SCALE_FINGERING;
}

// ---- Warm-Up Building Blocks (Divisions = 4 -> Quarter = 4, Eighth = 2, Half = 8, Whole = 16) ----

function chunkIntoFourFourMeasures(
  rhSeq: Array<{ token: string; finger: number }>,
  lhSeq: Array<{ token: string; finger: number }>,
  noteDur: 2 | 4,
  hands: HandFilter,
): MeasureVoiceSpec[][] {
  const noteType: SimpleNote['type'] = noteDur === 2 ? 'eighth' : 'quarter';
  const notesPerBar = 16 / noteDur;
  const totalLen = Math.max(rhSeq.length, lhSeq.length);
  const numBars = Math.ceil(totalLen / notesPerBar);
  const measures: MeasureVoiceSpec[][] = [];

  for (let b = 0; b < numBars; b++) {
    const start = b * notesPerBar;
    const makeNotes = (seq: Array<{ token: string; finger: number }>): SimpleNote[] => {
      const out: SimpleNote[] = [];
      let usedDivs = 0;
      for (let i = 0; i < notesPerBar; i++) {
        const item = seq[start + i];
        if (!item) break;
        const isLastOverall = start + i === seq.length - 1;
        // Stretch final tonic to fill remainder of final bar cleanly
        const rem = 16 - usedDivs;
        if (isLastOverall && rem > noteDur && (rem === 4 || rem === 8 || rem === 12 || rem === 16)) {
          out.push({
            pitch: item.token,
            dur: rem,
            type: rem === 16 ? 'whole' : rem >= 8 ? 'half' : 'quarter',
            dot: rem === 12,
            fingering: String(item.finger),
          });
          usedDivs += rem;
          break;
        }
        const beamGroupPos = noteDur === 2 ? i % 4 : -1;
        const hasNextInGroup =
          noteDur === 2 &&
          beamGroupPos < 3 &&
          start + i + 1 < seq.length &&
          !(start + i + 1 === seq.length - 1 && 16 - (usedDivs + noteDur) > noteDur);
        const beam: SimpleNote['beam'] =
          noteDur === 2
            ? beamGroupPos === 0 && hasNextInGroup
              ? 'begin'
              : beamGroupPos > 0 && hasNextInGroup
                ? 'continue'
                : beamGroupPos > 0
                  ? 'end'
                  : undefined
            : undefined;
        out.push({
          pitch: item.token,
          dur: noteDur,
          type: noteType,
          fingering: String(item.finger),
          beam,
        });
        usedDivs += noteDur;
      }
      if (usedDivs < 16) {
        const rem = 16 - usedDivs;
        out.push({
          dur: rem,
          type: rem === 16 ? 'whole' : rem >= 8 ? 'half' : rem >= 4 ? 'quarter' : 'eighth',
          dot: rem === 12 || rem === 6,
        });
      }
      return out;
    };

    const barVoices: MeasureVoiceSpec[] = [];
    if (hands !== 'LH') {
      barVoices.push({ voice: 1, staff: 1, notes: makeNotes(rhSeq) });
    } else {
      barVoices.push({ voice: 1, staff: 1, notes: [{ dur: 16, type: 'whole' }] });
    }
    if (hands !== 'RH') {
      barVoices.push({ voice: 2, staff: 2, notes: makeNotes(lhSeq) });
    } else {
      barVoices.push({ voice: 2, staff: 2, notes: [{ dur: 16, type: 'whole' }] });
    }
    measures.push(barVoices);
  }

  return measures;
}

function buildScaleMeasures(
  fifths: number,
  mode: KeyMode,
  octaves: 1 | 2,
  hands: HandFilter,
): MeasureVoiceSpec[][] {
  const { rhOct, lhOct } = chooseAnchorOctaves(fifths, mode, octaves);
  const fings = getCanonicalScaleFingerings(fifths, mode);
  const rhUpFing = octaves === 1 ? fings.rh1 : fings.rh2;
  const lhUpFing = octaves === 1 ? fings.lh1 : fings.lh2;
  const steps = octaves * 7; // 7 or 14

  const harmonic = mode === 'minor';
  const rhSeq: Array<{ token: string; finger: number }> = [];
  const lhSeq: Array<{ token: string; finger: number }> = [];

  // Ascending: degrees 0..steps
  for (let d = 0; d <= steps; d++) {
    rhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, rhOct, d, harmonic).token,
      finger: rhUpFing[d],
    });
    lhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, lhOct, d, harmonic).token,
      finger: lhUpFing[d],
    });
  }
  // Descending: degrees (steps-1)..0
  for (let d = steps - 1; d >= 0; d--) {
    rhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, rhOct, d, harmonic).token,
      finger: rhUpFing[d],
    });
    lhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, lhOct, d, harmonic).token,
      finger: lhUpFing[d],
    });
  }

  // 1 octave = 15 notes (fits neatly in 4 bars of quarters with half-note landing);
  // 2 octaves = 29 notes (fits cleanly in 4 bars of eighths with half-note landing!)
  const noteDur: 2 | 4 = octaves === 2 ? 2 : 4;
  return chunkIntoFourFourMeasures(rhSeq, lhSeq, noteDur, hands);
}

function buildArpeggioMeasures(
  fifths: number,
  mode: KeyMode,
  octaves: 1 | 2,
  hands: HandFilter,
): MeasureVoiceSpec[][] {
  const { rhOct, lhOct } = chooseAnchorOctaves(fifths, mode, octaves);
  const upDegrees = octaves === 1 ? [0, 2, 4, 7] : [0, 2, 4, 7, 9, 11, 14];
  const rhUpFing = octaves === 1 ? [1, 2, 3, 5] : [1, 2, 3, 1, 2, 3, 5];
  const lhUpFing = octaves === 1 ? [5, 3, 2, 1] : [5, 3, 2, 1, 3, 2, 1];

  const rhSeq: Array<{ token: string; finger: number }> = [];
  const lhSeq: Array<{ token: string; finger: number }> = [];

  for (let i = 0; i < upDegrees.length; i++) {
    rhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, rhOct, upDegrees[i], false).token,
      finger: rhUpFing[i],
    });
    lhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, lhOct, upDegrees[i], false).token,
      finger: lhUpFing[i],
    });
  }
  for (let i = upDegrees.length - 2; i >= 0; i--) {
    rhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, rhOct, upDegrees[i], false).token,
      finger: rhUpFing[i],
    });
    lhSeq.push({
      token: buildScaleDegreeNote(fifths, mode, lhOct, upDegrees[i], false).token,
      finger: lhUpFing[i],
    });
  }

  // 1 oct = 7 notes -> 2 bars of quarter notes (final half note); 2 oct = 13 notes -> 4 bars of quarter notes
  return chunkIntoFourFourMeasures(rhSeq, lhSeq, 4, hands);
}

function makeBlockChord(
  pitches: string[],
  fingers: number[],
  dur: number,
  type: SimpleNote['type'],
): SimpleNote[] {
  return pitches.map((pitch, idx) => ({
    pitch,
    dur,
    type,
    chord: idx > 0,
    fingering: fingers[idx] ? String(fingers[idx]) : undefined,
  }));
}

function buildCadenceMeasures(
  fifths: number,
  mode: KeyMode,
  hands: HandFilter,
): MeasureVoiceSpec[][] {
  const { rhOct, lhOct } = chooseAnchorOctaves(fifths, mode, 1);
  const n = (oct: number, deg: number, harmonic = false) =>
    buildScaleDegreeNote(fifths, mode, oct, deg, harmonic).token;

  // Voice-led I -> IV (2nd inv) -> I -> V65 (1st inv) -> I, plus root/1st/2nd inversions of Tonic!
  const bar1Rh: SimpleNote[] = [
    // I (root: 1-3-5)
    ...makeBlockChord([n(rhOct, 0), n(rhOct, 2), n(rhOct, 4)], [1, 3, 5], 8, 'half'),
    // IV (2nd inv: 1-4-6) -> smooth voice leading!
    ...makeBlockChord([n(rhOct, 0), n(rhOct, 3), n(rhOct, 5)], [1, 3, 5], 8, 'half'),
  ];
  const bar1Lh: SimpleNote[] = [
    { pitch: n(lhOct, 0), dur: 8, type: 'half', fingering: '5' },
    { pitch: n(lhOct, 3), dur: 8, type: 'half', fingering: '2' },
  ];

  const bar2Rh: SimpleNote[] = [
    // V65 (leading tone - 4 - 5: degrees -1, 3, 4 with raised 7th in minor!)
    ...makeBlockChord([n(rhOct, -1, true), n(rhOct, 3), n(rhOct, 4)], [1, 4, 5], 8, 'half'),
    // I resolution (1-3-5)
    ...makeBlockChord([n(rhOct, 0), n(rhOct, 2), n(rhOct, 4)], [1, 3, 5], 8, 'half'),
  ];
  const bar2Lh: SimpleNote[] = [
    { pitch: n(lhOct, 4), dur: 8, type: 'half', fingering: '1' },
    { pitch: n(lhOct, 0), dur: 8, type: 'half', fingering: '5' },
  ];

  // Bars 3-4: Tonic Triad Inversions (Root -> 1st Inv -> 2nd Inv -> Root Oct)
  const bar3Rh: SimpleNote[] = [
    ...makeBlockChord([n(rhOct, 0), n(rhOct, 2), n(rhOct, 4)], [1, 3, 5], 8, 'half'),
    ...makeBlockChord([n(rhOct, 2), n(rhOct, 4), n(rhOct, 7)], [1, 2, 5], 8, 'half'),
  ];
  const bar3Lh: SimpleNote[] = [
    ...makeBlockChord([n(lhOct, 0), n(lhOct, 2), n(lhOct, 4)], [5, 3, 1], 8, 'half'),
    ...makeBlockChord([n(lhOct, 2), n(lhOct, 4), n(lhOct, 7)], [5, 3, 1], 8, 'half'),
  ];

  const bar4Rh: SimpleNote[] = [
    ...makeBlockChord([n(rhOct, 4), n(rhOct, 7), n(rhOct, 9)], [1, 3, 5], 8, 'half'),
    ...makeBlockChord([n(rhOct, 7), n(rhOct, 9), n(rhOct, 11)], [1, 3, 5], 8, 'half'),
  ];
  const bar4Lh: SimpleNote[] = [
    ...makeBlockChord([n(lhOct, 4), n(lhOct, 7), n(lhOct, 9)], [5, 2, 1], 8, 'half'),
    ...makeBlockChord([n(lhOct, 7), n(lhOct, 9), n(lhOct, 11)], [5, 3, 1], 8, 'half'),
  ];

  const pairs = [
    [bar1Rh, bar1Lh],
    [bar2Rh, bar2Lh],
    [bar3Rh, bar3Lh],
    [bar4Rh, bar4Lh],
  ];

  return pairs.map(([rh, lh]) => [
    { voice: 1, staff: 1, notes: hands === 'LH' ? [{ dur: 16, type: 'whole' }] : rh },
    { voice: 2, staff: 2, notes: hands === 'RH' ? [{ dur: 16, type: 'whole' }] : lh },
  ]);
}

/**
 * Generate a playable, canonically fingered Key Warm-Up MusicXML score
 * (Scale, Arpeggio, I-IV-V7-I Cadence & Inversions, or Full Key Routine).
 */
export function generateKeyWarmupXml(opts: KeyWarmupOptions): GeneratedExercise {
  const f = clampFifths(opts.keyFifths);
  const keyLabel = getKeyDisplayLabel(f, opts.mode);
  const measures: MeasureVoiceSpec[][] = [];

  if (opts.kind === 'scale' || opts.kind === 'full') {
    measures.push(...buildScaleMeasures(f, opts.mode, opts.octaves, opts.hands));
  }
  if (opts.kind === 'arpeggio' || opts.kind === 'full') {
    measures.push(...buildArpeggioMeasures(f, opts.mode, opts.octaves, opts.hands));
  }
  if (opts.kind === 'cadence' || opts.kind === 'full') {
    measures.push(...buildCadenceMeasures(f, opts.mode, opts.hands));
  }

  const kindNames: Record<WarmupKind, string> = {
    scale: `${opts.octaves}-Octave Scale`,
    arpeggio: `${opts.octaves}-Octave Arpeggio`,
    cadence: 'I–IV–V7–I Cadence & Inversions',
    full: 'Full Key Routine (Scale + Arpeggio + Cadence)',
  };

  const title = `Warm-Up: ${keyLabel} ${kindNames[opts.kind]}`;
  const bpm = opts.kind === 'cadence' ? 76 : opts.octaves === 2 ? 84 : 96;
  const xml = buildHolidayGrandStaffXml({
    title,
    composer: 'ClavierLab Key Gym',
    fifths: f,
    beats: 4,
    beatType: 4,
    divisions: 4,
    tempoBpm: bpm,
    measures,
  });

  return {
    id: `warmup_${f}_${opts.mode}_${opts.kind}_${opts.octaves}_${opts.hands}`,
    xml,
    title,
    subtitle: `${keyLabel} · ${kindNames[opts.kind]}`,
    keyLabel,
    bpm,
  };
}

// ---- Procedural Unseen Sight-Reading Generator ----

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

/** Harmonic progression templates by bar count (scale degrees 0=I, 3=IV, 4=V, 5=vi, 1=ii) */
function buildHarmonyPlan(bars: 4 | 8, rng: () => number): number[] {
  if (bars === 4) {
    const templates = [
      [0, 3, 4, 0],
      [0, 4, 4, 0],
      [0, 5, 4, 0],
      [0, 1, 4, 0],
    ];
    return pick(rng, templates);
  }
  const templates = [
    [0, 3, 4, 0, 5, 1, 4, 0],
    [0, 4, 5, 3, 0, 1, 4, 0],
    [0, 0, 3, 4, 0, 3, 4, 0],
  ];
  return pick(rng, templates);
}

/** Allowed chord tones (scale degrees mod 7) for a harmonic root degree */
function chordDegreesForRoot(rootDeg: number): number[] {
  return [rootDeg % 7, (rootDeg + 2) % 7, (rootDeg + 4) % 7];
}

function closestDegreeInSet(current: number, allowedMod7: number[], minDeg: number, maxDeg: number): number {
  let best = current;
  let bestDist = Infinity;
  for (let d = minDeg; d <= maxDeg; d++) {
    const mod = ((d % 7) + 7) % 7;
    if (!allowedMod7.includes(mod)) continue;
    const dist = Math.abs(d - current);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

interface RhythmCell {
  durs: number[]; // in divisions (quarter = 4, eighth = 2, half = 8, dotted quarter = 6, dotted half = 12, whole = 16)
}

function getRhythmCells(timeSig: SightReadingTimeSig, level: SightReadingLevel, isFinalBar: boolean): RhythmCell[] {
  if (timeSig === '4/4') {
    if (isFinalBar) {
      return level === 1 ? [{ durs: [8, 8] }, { durs: [4, 4, 8] }] : [{ durs: [4, 4, 8] }, { durs: [2, 2, 4, 8] }];
    }
    if (level === 1) {
      return [{ durs: [4, 4, 4, 4] }, { durs: [8, 4, 4] }, { durs: [4, 4, 8] }];
    }
    if (level === 2) {
      return [
        { durs: [4, 4, 2, 2, 4] },
        { durs: [2, 2, 4, 4, 4] },
        { durs: [4, 2, 2, 4, 4] },
        { durs: [8, 2, 2, 4] },
      ];
    }
    if (level === 3) {
      return [
        { durs: [6, 2, 4, 4] },
        { durs: [4, 2, 2, 6, 2] },
        { durs: [2, 2, 4, 2, 2, 4] },
        { durs: [6, 2, 2, 2, 4] },
      ];
    }
    // Level 4
    return [
      { durs: [2, 2, 2, 2, 4, 2, 2] },
      { durs: [4, 1, 1, 2, 4, 2, 2] },
      { durs: [6, 2, 2, 2, 2, 2] },
      { durs: [2, 2, 1, 1, 2, 4, 4] },
    ];
  }

  if (timeSig === '3/4') {
    if (isFinalBar) {
      return [{ durs: [4, 8] }, { durs: [12] }];
    }
    if (level === 1) {
      return [{ durs: [4, 4, 4] }, { durs: [8, 4] }, { durs: [4, 8] }];
    }
    if (level === 2) {
      return [{ durs: [4, 2, 2, 4] }, { durs: [2, 2, 4, 4] }, { durs: [8, 2, 2] }];
    }
    return [{ durs: [6, 2, 4] }, { durs: [2, 2, 2, 2, 4] }, { durs: [4, 2, 2, 2, 2] }];
  }

  // 6/8 (measure = 12 divs: two dotted-quarter beats of 6 divs each)
  if (isFinalBar) {
    return [{ durs: [6, 6] }, { durs: [12] }];
  }
  if (level === 1) {
    return [{ durs: [6, 6] }, { durs: [4, 2, 6] }, { durs: [6, 4, 2] }];
  }
  if (level === 2) {
    return [{ durs: [2, 2, 2, 6] }, { durs: [6, 2, 2, 2] }, { durs: [4, 2, 2, 2, 2] }];
  }
  return [{ durs: [2, 2, 2, 2, 2, 2] }, { durs: [4, 2, 2, 2, 2] }, { durs: [2, 2, 2, 4, 2] }];
}

function durToSimpleType(dur: number): { type: SimpleNote['type']; dot?: boolean } {
  switch (dur) {
    case 16:
      return { type: 'whole' };
    case 12:
      return { type: 'half', dot: true };
    case 8:
      return { type: 'half' };
    case 6:
      return { type: 'quarter', dot: true };
    case 4:
      return { type: 'quarter' };
    case 3:
      return { type: 'eighth', dot: true };
    case 2:
      return { type: 'eighth' };
    default:
      return { type: '16th' };
  }
}

function applySimpleBeaming(notes: SimpleNote[], timeSig: SightReadingTimeSig): SimpleNote[] {
  const groupUnit = timeSig === '6/8' ? 6 : 4;
  let pos = 0;
  const starts: number[] = [];
  for (const n of notes) {
    starts.push(pos);
    pos += n.dur;
  }

  return notes.map((n, idx) => {
    const isBeamable = Boolean(n.pitch) && (n.type === 'eighth' || n.type === '16th');
    if (!isBeamable) return n;
    const grp = Math.floor(starts[idx] / groupUnit);
    const prevSame =
      idx > 0 &&
      Boolean(notes[idx - 1].pitch) &&
      (notes[idx - 1].type === 'eighth' || notes[idx - 1].type === '16th') &&
      Math.floor(starts[idx - 1] / groupUnit) === grp;
    const nextSame =
      idx + 1 < notes.length &&
      Boolean(notes[idx + 1].pitch) &&
      (notes[idx + 1].type === 'eighth' || notes[idx + 1].type === '16th') &&
      Math.floor(starts[idx + 1] / groupUnit) === grp;

    let beam: SimpleNote['beam'];
    if (!prevSame && nextSame) beam = 'begin';
    else if (prevSame && nextSame) beam = 'continue';
    else if (prevSame && !nextSame) beam = 'end';
    return beam ? { ...n, beam } : n;
  });
}

/**
 * Generate a fresh, musically coherent unseen Sight-Reading piece at Level 1–4.
 * Guarantees exact measure durations, harmonic progression coherence, and authentic tonic closure.
 */
export function generateSightReadingXml(opts: SightReadingOptions): GeneratedExercise {
  const f = clampFifths(opts.keyFifths);
  const seed = opts.seed ?? Math.floor(Math.random() * 1_000_000_000);
  const rng = mulberry32(seed);
  const keyLabel = getKeyDisplayLabel(f, opts.mode);
  const { rhOct, lhOct } = chooseAnchorOctaves(f, opts.mode, 1);

  const [beats, beatType] =
    opts.timeSig === '3/4' ? [3, 4] : opts.timeSig === '6/8' ? [6, 8] : [4, 4];
  const measureDivs = Math.round(4 * beats * (4 / beatType));
  const harmony = buildHarmonyPlan(opts.bars, rng);

  // Melody pitch range by level (in scale degrees relative to rhOct tonic)
  const minRhDeg = opts.level === 1 ? 0 : opts.level === 2 ? -1 : -2;
  const maxRhDeg = opts.level === 1 ? 4 : opts.level === 2 ? 7 : 9;
  const maxLeap = opts.level === 1 ? 2 : opts.level === 2 ? 4 : opts.level === 3 ? 5 : 6;

  let curRhDeg = pick(rng, [0, 2, 4]);
  const measures: MeasureVoiceSpec[][] = [];

  for (let b = 0; b < opts.bars; b++) {
    const isFinalBar = b === opts.bars - 1;
    const rootDeg = harmony[b];
    const chordDegs = chordDegreesForRoot(rootDeg);
    const useHarmonicMinor = opts.mode === 'minor' && rootDeg === 4;

    // ---- Right Hand Melody ----
    const rhCell = pick(rng, getRhythmCells(opts.timeSig, opts.level, isFinalBar));
    const rhRaw: SimpleNote[] = [];

    rhCell.durs.forEach((dur, idx) => {
      const isLastNoteOfPiece = isFinalBar && idx === rhCell.durs.length - 1;
      const isStrongBeat = idx === 0;
      let nextDeg = curRhDeg;

      if (isLastNoteOfPiece) {
        // Resolve cleanly to tonic (0 or 7, whichever is closer)
        nextDeg = opts.level === 1 ? 0 : Math.abs(curRhDeg - 7) < Math.abs(curRhDeg) ? 7 : 0;
      } else if (isStrongBeat) {
        // Land on a chord tone near current register
        const target = closestDegreeInSet(curRhDeg, chordDegs, minRhDeg, maxRhDeg);
        nextDeg = target;
      } else {
        // Smooth melodic motion with occasional controlled leaps
        const stepChoice = rng();
        let delta = 0;
        if (stepChoice < 0.36) delta = 1;
        else if (stepChoice < 0.72) delta = -1;
        else if (stepChoice < 0.86) delta = 2;
        else if (stepChoice < 0.96) delta = -2;
        else delta = rng() < 0.5 ? Math.min(maxLeap, 3) : -Math.min(maxLeap, 3);
        nextDeg = Math.max(minRhDeg, Math.min(maxRhDeg, curRhDeg + delta));
        // On penultimate note of final bar, gravitate toward leading tone (-1/6) or supertonic (1)
        if (isFinalBar && idx === rhCell.durs.length - 2) {
          nextDeg = curRhDeg >= 5 ? 6 : curRhDeg <= 0 ? -1 : 1;
        }
      }

      curRhDeg = nextDeg;
      const note = buildScaleDegreeNote(f, opts.mode, rhOct, nextDeg, useHarmonicMinor || isFinalBar);
      const { type, dot } = durToSimpleType(dur);
      rhRaw.push({ pitch: note.token, dur, type, dot });
    });

    const rhNotes = applySimpleBeaming(rhRaw, opts.timeSig);

    // ---- Left Hand Accompaniment / Counterpoint ----
    const lhRaw: SimpleNote[] = [];
    const lhNote = (deg: number, harmonic = useHarmonicMinor) =>
      buildScaleDegreeNote(f, opts.mode, lhOct, deg, harmonic).token;

    if (opts.level === 1) {
      // Simple sustained root note (or root + fifth) per bar
      const { type, dot } = durToSimpleType(measureDivs);
      const rootForBass = rootDeg >= 5 ? rootDeg - 7 : rootDeg;
      lhRaw.push({ pitch: lhNote(rootForBass), dur: measureDivs, type, dot });
    } else if (opts.level === 2) {
      // Half-note bass / simple broken root-fifth-third accompaniment
      const bassRoot = rootDeg >= 5 ? rootDeg - 7 : rootDeg;
      if (isFinalBar) {
        const { type, dot } = durToSimpleType(measureDivs);
        lhRaw.push({ pitch: lhNote(0), dur: measureDivs, type, dot });
      } else if (opts.timeSig === '4/4') {
        lhRaw.push({ pitch: lhNote(bassRoot), dur: 8, type: 'half' });
        lhRaw.push({ pitch: lhNote(bassRoot + 4), dur: 8, type: 'half' });
      } else if (opts.timeSig === '3/4') {
        lhRaw.push({ pitch: lhNote(bassRoot), dur: 4, type: 'quarter' });
        lhRaw.push({ pitch: lhNote(bassRoot + 2), dur: 4, type: 'quarter' });
        lhRaw.push({ pitch: lhNote(bassRoot + 4), dur: 4, type: 'quarter' });
      } else {
        // 6/8
        lhRaw.push({ pitch: lhNote(bassRoot), dur: 6, type: 'quarter', dot: true });
        lhRaw.push({ pitch: lhNote(bassRoot + 4), dur: 6, type: 'quarter', dot: true });
      }
    } else if (opts.level === 3) {
      // Flowing Alberti / waltz / chord-inversion patterns
      const bassRoot = rootDeg >= 5 ? rootDeg - 7 : rootDeg;
      if (isFinalBar) {
        const { type, dot } = durToSimpleType(measureDivs);
        lhRaw.push({ pitch: lhNote(0), dur: measureDivs, type, dot });
        lhRaw.push({ pitch: lhNote(4), dur: measureDivs, type, dot, chord: true });
      } else if (opts.timeSig === '4/4') {
        const pat = [bassRoot, bassRoot + 4, bassRoot + 2, bassRoot + 4];
        for (const deg of pat) {
          lhRaw.push({ pitch: lhNote(deg), dur: 4, type: 'quarter' });
        }
      } else if (opts.timeSig === '3/4') {
        lhRaw.push({ pitch: lhNote(bassRoot), dur: 4, type: 'quarter' });
        lhRaw.push({ pitch: lhNote(bassRoot + 2), dur: 4, type: 'quarter' });
        lhRaw.push({ pitch: lhNote(bassRoot + 4), dur: 4, type: 'quarter', chord: true });
        lhRaw.push({ pitch: lhNote(bassRoot + 2), dur: 4, type: 'quarter' });
        lhRaw.push({ pitch: lhNote(bassRoot + 4), dur: 4, type: 'quarter', chord: true });
      } else {
        // 6/8 broken arpeggio
        const pat = [bassRoot, bassRoot + 2, bassRoot + 4, bassRoot + 2, bassRoot + 4, bassRoot + 2];
        for (const deg of pat) {
          lhRaw.push({ pitch: lhNote(deg), dur: 2, type: 'eighth' });
        }
      }
    } else {
      // Level 4: Independent Baroque-style moving bass line
      const bassRoot = rootDeg >= 5 ? rootDeg - 7 : rootDeg;
      if (isFinalBar) {
        const { type, dot } = durToSimpleType(measureDivs);
        lhRaw.push({ pitch: lhNote(0), dur: measureDivs, type, dot });
      } else if (opts.timeSig === '4/4') {
        const line = [
          { d: bassRoot, dur: 4 },
          { d: bassRoot + 2, dur: 2 },
          { d: bassRoot + 3, dur: 2 },
          { d: bassRoot + 4, dur: 4 },
          { d: bassRoot + 2, dur: 4 },
        ];
        for (const step of line) {
          const { type, dot } = durToSimpleType(step.dur);
          lhRaw.push({ pitch: lhNote(step.d), dur: step.dur, type, dot });
        }
      } else if (opts.timeSig === '3/4') {
        const line = [
          { d: bassRoot, dur: 4 },
          { d: bassRoot + 1, dur: 2 },
          { d: bassRoot + 2, dur: 2 },
          { d: bassRoot + 4, dur: 4 },
        ];
        for (const step of line) {
          const { type, dot } = durToSimpleType(step.dur);
          lhRaw.push({ pitch: lhNote(step.d), dur: step.dur, type, dot });
        }
      } else {
        const pat = [bassRoot, bassRoot + 2, bassRoot + 4, bassRoot + 3, bassRoot + 2, bassRoot + 1];
        for (const deg of pat) {
          lhRaw.push({ pitch: lhNote(deg), dur: 2, type: 'eighth' });
        }
      }
    }

    const lhNotes = applySimpleBeaming(lhRaw, opts.timeSig);

    const restBar: SimpleNote[] = [
      { dur: measureDivs, ...durToSimpleType(measureDivs) },
    ];
    measures.push([
      { voice: 1, staff: 1, notes: opts.hands === 'LH' ? restBar : rhNotes },
      { voice: 2, staff: 2, notes: opts.hands === 'RH' ? restBar : lhNotes },
    ]);
  }

  const levelNames: Record<SightReadingLevel, string> = {
    1: 'L1 · 5-Finger',
    2: 'L2 · Flowing 8ths',
    3: 'L3 · Dotted & Inversions',
    4: 'L4 · Counterpoint',
  };
  const bpm = opts.level === 1 ? 82 : opts.level === 2 ? 88 : opts.level === 3 ? 92 : 96;
  const title = `Sight-Reading ${levelNames[opts.level]} (${keyLabel} · ${opts.timeSig})`;

  const xml = buildHolidayGrandStaffXml({
    title,
    composer: `ClavierLab Generator #${seed % 10000}`,
    fifths: f,
    beats,
    beatType,
    divisions: 4,
    tempoBpm: bpm,
    measures,
  });

  return {
    id: `sightread_${f}_${opts.mode}_L${opts.level}_${opts.bars}_${opts.timeSig}_${seed}`,
    xml,
    title,
    subtitle: `${levelNames[opts.level]} · ${keyLabel} · ${opts.timeSig} (${opts.bars} bars)`,
    keyLabel,
    bpm,
    seed,
  };
}
