import { MeasureInfo, NoteEvent, ParsedScore } from '../types/music';

export type ChordQuality =
  | 'maj'
  | 'min'
  | 'dom7'
  | 'maj7'
  | 'min7'
  | 'dim'
  | 'dim7'
  | 'm7b5'
  | 'aug'
  | 'sus4'
  | '7sus4';

export interface ChordSpan {
  measureNumber: number;
  /** Beat offset inside the measure (quarter-note beats), e.g., 0 or 2 */
  startBeatInMeasure: number;
  /** End beat offset inside the measure (quarter-note beats), e.g., 4 or 2 */
  endBeatInMeasure: number;
  /** Spelled-out readable chord hint, e.g. "C maj", "D min7/C", "G7/B", "F♯ dim7/G" */
  label: string;
  /** Functional Roman numeral relative to the piece's key, e.g. "I", "ii⁴₂", "V⁶₅", "V⁷/V" */
  romanLabel?: string;
  rootPc: number;
  bassPc: number;
  quality: ChordQuality;
  /** 0..1 confidence score */
  confidence: number;
  /** True if the span contains sequential broken-chord / arpeggiated motion */
  isArpeggiated: boolean;
}

interface ChordTemplate {
  quality: ChordQuality;
  intervals: readonly number[];
  /** Intervals that MUST be present for a valid identification (relative to root) */
  required: readonly number[];
  /** Optional interval (e.g. omitted 5th in 7th chords) that incurs only a tiny penalty if absent */
  omittable?: number;
  /** Slight musical prior favoring common triads & 7ths over rare chords on ties */
  prior: number;
  format: (rootName: string) => string;
}

const CHORD_TEMPLATES: readonly ChordTemplate[] = [
  {
    quality: 'maj',
    intervals: [0, 4, 7],
    required: [0, 4, 7],
    prior: 0.035,
    format: (r) => `${r} maj`,
  },
  {
    quality: 'min',
    intervals: [0, 3, 7],
    required: [0, 3, 7],
    prior: 0.032,
    format: (r) => `${r} min`,
  },
  {
    quality: 'dom7',
    intervals: [0, 4, 7, 10],
    required: [0, 4, 10],
    omittable: 7,
    prior: 0.03,
    format: (r) => `${r}7`,
  },
  {
    quality: 'min7',
    intervals: [0, 3, 7, 10],
    required: [0, 3, 10],
    omittable: 7,
    prior: 0.025,
    format: (r) => `${r} min7`,
  },
  {
    quality: 'maj7',
    intervals: [0, 4, 7, 11],
    required: [0, 4, 11],
    omittable: 7,
    prior: 0.022,
    format: (r) => `${r} maj7`,
  },
  {
    quality: 'dim7',
    intervals: [0, 3, 6, 9],
    required: [0, 3, 6, 9],
    prior: 0.02,
    format: (r) => `${r} dim7`,
  },
  {
    quality: 'm7b5',
    intervals: [0, 3, 6, 10],
    required: [0, 3, 6, 10],
    prior: 0.018,
    format: (r) => `${r} min7♭5`,
  },
  {
    quality: 'dim',
    intervals: [0, 3, 6],
    required: [0, 3, 6],
    prior: 0.014,
    format: (r) => `${r} dim`,
  },
  {
    quality: '7sus4',
    intervals: [0, 5, 7, 10],
    required: [0, 5, 10],
    omittable: 7,
    prior: 0.012,
    format: (r) => `${r} 7sus4`,
  },
  {
    quality: 'sus4',
    intervals: [0, 5, 7],
    required: [0, 5, 7],
    prior: 0.008,
    format: (r) => `${r} sus4`,
  },
  {
    quality: 'aug',
    intervals: [0, 4, 8],
    required: [0, 4, 8],
    prior: 0.004,
    format: (r) => `${r} aug`,
  },
];

/**
 * Enharmonic candidates on the line of fifths (fifths value -> note spelling)
 * so each pitch class picks the spelling closest to the current key signature.
 */
const PC_SPELLINGS: Record<number, Array<{ name: string; fifthsPos: number }>> = {
  0: [
    { name: 'C', fifthsPos: 0 },
    { name: 'B♯', fifthsPos: 12 },
  ],
  1: [
    { name: 'D♭', fifthsPos: -5 },
    { name: 'C♯', fifthsPos: 7 },
  ],
  2: [{ name: 'D', fifthsPos: 2 }],
  3: [
    { name: 'E♭', fifthsPos: -3 },
    { name: 'D♯', fifthsPos: 9 },
  ],
  4: [
    { name: 'E', fifthsPos: 4 },
    { name: 'F♭', fifthsPos: -8 },
  ],
  5: [
    { name: 'F', fifthsPos: -1 },
    { name: 'E♯', fifthsPos: 11 },
  ],
  6: [
    { name: 'G♭', fifthsPos: -6 },
    { name: 'F♯', fifthsPos: 6 },
  ],
  7: [{ name: 'G', fifthsPos: 1 }],
  8: [
    { name: 'A♭', fifthsPos: -4 },
    { name: 'G♯', fifthsPos: 8 },
  ],
  9: [{ name: 'A', fifthsPos: 3 }],
  10: [
    { name: 'B♭', fifthsPos: -2 },
    { name: 'A♯', fifthsPos: 10 },
  ],
  11: [
    { name: 'B', fifthsPos: 5 },
    { name: 'C♭', fifthsPos: -7 },
  ],
};

/**
 * Spell a pitch class musically for the given key signature (`fifths` in -7..+7).
 * Leading-tone diminished chords in neutral/sharp keys prefer sharp spellings (C♯, F♯, G♯).
 */
export function spellPitchClass(
  pc: number,
  keyFifths: number,
  preferSharpLeadingTone = false,
): string {
  const norm = ((pc % 12) + 12) % 12;
  const options = PC_SPELLINGS[norm];
  if (!options || options.length === 1) return options?.[0]?.name ?? 'C';

  // For diminished chords in neutral/sharp keys (e.g. C♯ dim7, F♯ dim7, G♯ dim7 in C major),
  // prefer the raised leading-tone spelling unless clearly in a flat key.
  if (preferSharpLeadingTone && keyFifths >= 0 && (norm === 1 || norm === 6 || norm === 8)) {
    return options[1].name;
  }

  // Pick the spelling closest on the circle of fifths to the key center.
  // Shift slightly toward +1 so C major (fifths=0) favors F♯ over G♭ while keeping B♭/E♭/A♭ natural.
  const center = keyFifths + 0.25;
  let best = options[0];
  let bestDist = Math.abs(options[0].fifthsPos - center);
  for (let i = 1; i < options.length; i++) {
    const d = Math.abs(options[i].fifthsPos - center);
    if (d < bestDist) {
      bestDist = d;
      best = options[i];
    }
  }
  return best.name;
}

/** Diatonic major scale pitch classes for a given key signature (fifths) */
function getDiatonicPitchClasses(keyFifths: number): Set<number> {
  const tonicPc = (((keyFifths * 7) % 12) + 12) % 12;
  const majorIntervals = [0, 2, 4, 5, 7, 9, 11];
  const set = new Set<number>();
  for (const iv of majorIntervals) {
    set.add((tonicPc + iv) % 12);
  }
  return set;
}

interface CandidateMatch {
  rootPc: number;
  bassPc: number;
  quality: ChordQuality;
  label: string;
  confidence: number;
  score: number;
  isArpeggiated: boolean;
}

/**
 * Evaluate a single beat window `[winStartBeat, winEndBeat)` against all chord templates.
 * Returns null if the window does not contain a high-confidence chord (e.g. monophonic lines,
 * 2-note intervals, or scalar runs with heavy non-chord tones).
 */
function analyzeWindow(
  notes: NoteEvent[],
  winStartBeat: number,
  winEndBeat: number,
  measureStartBeat: number,
  keyFifths: number,
  minConfidence = 0.81,
): CandidateMatch | null {
  const EPS = 1e-4;
  const pcWeights = new Float64Array(12);
  let totalWeight = 0;

  let lowestMidi = Infinity;
  let lowestOnsetDist = Infinity;
  let lowestStructuralMidi = Infinity;
  let lowestStructuralWeight = 0;

  // Track distinct onset times & pitches for arpeggio detection
  const onsetBuckets = new Set<number>();
  const pitchClassesPresent = new Set<number>();
  const minMidiByPc = new Map<number, number>();
  let activeCount = 0;

  for (const n of notes) {
    const nStart = n.startBeat;
    const nEnd = n.startBeat + Math.max(n.soundingDurationBeats, n.durationBeats);
    if (nEnd <= winStartBeat + EPS || nStart >= winEndBeat - EPS) continue;

    const overlap = Math.min(nEnd, winEndBeat) - Math.max(nStart, winStartBeat);
    if (overlap <= EPS) continue;

    activeCount++;
    const pc = ((n.midi % 12) + 12) % 12;
    pitchClassesPresent.add(pc);

    const prevMin = minMidiByPc.get(pc);
    if (prevMin === undefined || n.midi < prevMin) {
      minMidiByPc.set(pc, n.midi);
    }

    // Track onset buckets (1/12th beat resolution) for notes starting inside this window
    if (nStart >= winStartBeat - EPS && nStart < winEndBeat - EPS) {
      onsetBuckets.add(Math.round((nStart - winStartBeat) * 12));
    }

    // Weight by sounding overlap, with slight boost for LH/bass anchors & strong beats
    const beatInMeasure = nStart - measureStartBeat;
    const nearStrongBeat = Math.abs(beatInMeasure - Math.round(beatInMeasure)) < 0.06;
    const handBonus = n.hand === 'LH' ? 1.22 : 1.0;
    const beatBonus = nearStrongBeat ? 1.12 : 1.0;
    const w = overlap * handBonus * beatBonus;

    pcWeights[pc] += w;
    totalWeight += w;

    // Identify structural bass note (lowest pitch sounding significantly or starting early in window)
    if (n.midi < lowestMidi) {
      lowestMidi = n.midi;
    }
    const relStart = Math.max(0, nStart - winStartBeat);
    const winLen = Math.max(0.25, winEndBeat - winStartBeat);
    const isStructuralBassCandidate =
      relStart <= winLen * 0.55 || overlap >= winLen * 0.35;
    if (isStructuralBassCandidate) {
      if (
        n.midi < lowestStructuralMidi ||
        (n.midi === lowestStructuralMidi && overlap > lowestStructuralWeight) ||
        (n.midi === lowestStructuralMidi && relStart < lowestOnsetDist)
      ) {
        lowestStructuralMidi = n.midi;
        lowestStructuralWeight = overlap;
        lowestOnsetDist = relStart;
      }
    }
  }

  // Require at least 3 distinct pitch classes so 1- or 2-note melodies never hallucinate chords
  if (pitchClassesPresent.size < 3 || totalWeight <= EPS) return null;

  const bassMidi = Number.isFinite(lowestStructuralMidi) ? lowestStructuralMidi : lowestMidi;
  const bassPc = ((bassMidi % 12) + 12) % 12;
  const isArpeggiated = onsetBuckets.size >= 3 && activeCount >= 3;

  // Reject dense chromatic/scalar windows (more than 5 pitch classes with significant spread)
  if (pitchClassesPresent.size >= 6) {
    // Only allow if top 4 pitch classes carry >= 84% of total weight (e.g. chord + quick ornaments)
    const sortedWeights = Array.from(pcWeights).sort((a, b) => b - a);
    const top4Ratio =
      (sortedWeights[0] + sortedWeights[1] + sortedWeights[2] + sortedWeights[3]) / totalWeight;
    if (top4Ratio < 0.84) return null;
  }

  const diatonic = getDiatonicPitchClasses(keyFifths);
  let best: CandidateMatch | null = null;

  for (let root = 0; root < 12; root++) {
    for (const tpl of CHORD_TEMPLATES) {
      // Check all required intervals are present with non-trivial weight
      let allRequiredPresent = true;
      for (const iv of tpl.required) {
        const pc = (root + iv) % 12;
        if (pcWeights[pc] <= totalWeight * 0.02) {
          allRequiredPresent = false;
          break;
        }
      }
      if (!allRequiredPresent) continue;

      const templatePcSet = new Set<number>();
      let presentCount = 0;
      for (const iv of tpl.intervals) {
        const pc = (root + iv) % 12;
        templatePcSet.add(pc);
        if (pcWeights[pc] > 0) {
          presentCount++;
        }
      }

      let unexplainedPcs = 0;
      let pedalBassOutsideChord = false;

      const allowPedalBass =
        tpl.quality === 'maj' ||
        tpl.quality === 'min' ||
        tpl.quality === 'dom7' ||
        tpl.quality === 'maj7' ||
        tpl.quality === 'min7' ||
        tpl.quality === 'dim7' ||
        tpl.quality === 'dim';

      for (const pc of pitchClassesPresent) {
        if (!templatePcSet.has(pc)) {
          // Check if this unexplained tone is the structural bass pedal (e.g. G7/C or F#dim7/G)
          if (allowPedalBass && pc === bassPc && tpl.intervals.length >= 3 && presentCount >= 3) {
            pedalBassOutsideChord = true;
          } else {
            unexplainedPcs++;
          }
        }
      }

      // Strict 100% applicability: EVERY sounding note inside a labeled span must belong
      // to the chord (or be the explicitly named slash-bass pedal). Zero hidden non-chord notes!
      if (unexplainedPcs > 0) continue;

      // For pedal-bass chords (bass outside chord), require a complete chord (no omitted 5th)
      // so we never invent a spurious pedal reading on an incomplete 3-note fragment.
      const missingOmittable =
        tpl.omittable !== undefined && pcWeights[(root + tpl.omittable) % 12] <= totalWeight * 0.02;
      if (pedalBassOutsideChord && missingOmittable) continue;

      const pedalPenalty = pedalBassOutsideChord ? 0.045 : 0;
      const omitPenalty = missingOmittable ? 0.05 : 0;

      // Base confidence measures how cleanly the chord explains the window (100% pitch purity)
      const confidence = Math.max(0, Math.min(1, 1 - omitPenalty - pedalPenalty));

      if (confidence < minConfidence) continue;

      // Tie-breaking score combines confidence + musical priors (root position, diatonic root, template completeness)
      let score = confidence + tpl.prior;

      // Reward root in bass (root position) strongly; reward chord tone in bass moderately
      if (bassPc === root) {
        score += 0.048;
      } else if (templatePcSet.has(bassPc)) {
        score += 0.018;
      }

      // Reward chords whose tones fit the piece's key signature
      let diatonicHits = 0;
      for (const pc of templatePcSet) {
        if (diatonic.has(pc)) diatonicHits++;
      }
      score += (diatonicHits / templatePcSet.size) * 0.022;
      if (diatonic.has(root)) {
        score += 0.012;
      }

      // Reward explaining MORE distinct pitch classes completely (so Dm7/C beats F maj or Dm when all 4 tones sound!)
      if (!missingOmittable && tpl.intervals.length === 4) {
        score += 0.036;
      }

      // Symmetrical dim7 tie-breaker:
      // 1. If bass is in the dim7 chord, prefer root === bass (clean "F♯ dim7" without redundant slash)
      // 2. If bass is a pedal outside the dim7 chord (e.g. F♯ dim7/G), prefer the lowest chord tone above the pedal!
      if (tpl.quality === 'dim7') {
        if (bassPc === root) {
          score += 0.04;
        } else if (pedalBassOutsideChord) {
          let lowestChordTonePc = root;
          let lowestChordMidi = Infinity;
          for (const pc of templatePcSet) {
            const m = minMidiByPc.get(pc);
            if (m !== undefined && m < lowestChordMidi) {
              lowestChordMidi = m;
              lowestChordTonePc = pc;
            }
          }
          if (root === lowestChordTonePc) {
            score += 0.035;
          }
        }
      }

      // Symmetrical augmented triad tie-breaker: prefer root === bass
      if (tpl.quality === 'aug' && bassPc === root) {
        score += 0.04;
      }

      if (!best || score > best.score) {
        const isLeadingDim = tpl.quality === 'dim' || tpl.quality === 'dim7';
        const rootName = spellPitchClass(root, keyFifths, isLeadingDim);
        const bassName = spellPitchClass(bassPc, keyFifths, false);
        const baseLabel = tpl.format(rootName);
        const label = bassPc !== root ? `${baseLabel}/${bassName}` : baseLabel;

        best = {
          rootPc: root,
          bassPc,
          quality: tpl.quality,
          label,
          confidence,
          score,
          isArpeggiated,
        };
      }
    }
  }

  return best;
}

/**
 * Determine natural candidate split points (in quarter-note beats within a measure)
 * for detecting mid-measure harmonic changes (e.g. beats 1–2 vs 3–4 in 4/4, or 2+1 in 3/4).
 */
function getCandidateSplits(m: MeasureInfo): Array<[number, number]> {
  const d = m.durationBeats;
  if (d < 1.9) return [];

  // 4/4, 2/2, 2/4, 6/8, 12/8: split evenly in half
  if (
    Math.abs(d - 4) < 0.05 ||
    Math.abs(d - 2) < 0.05 ||
    Math.abs(d - 6) < 0.05 ||
    (m.timeSigBeats === 6 && m.timeSigBeatType === 8)
  ) {
    return [[0, d / 2], [d / 2, d]];
  }

  // 3/4: common harmonic rhythm is 2+1 (or 1+2); check 2+1 first
  if (Math.abs(d - 3) < 0.05 && m.timeSigBeats === 3) {
    return [[0, 2], [2, 3]];
  }

  return [];
}

/**
 * Determine natural beat-level windows inside a sub-range `[start, end)` when coarser
 * full-bar / half-bar windows fail strict 100% purity (e.g. Moonlight Sonata m.4 where
 * each quarter-note triplet beat changes harmony over a G# pedal).
 */
function getBeatSubdivisions(m: MeasureInfo, rangeStart: number, rangeEnd: number): Array<[number, number]> {
  const beatUnit = m.timeSigBeatType === 8 && m.timeSigBeats % 3 === 0 ? 1.5 : 4 / m.timeSigBeatType;
  const span = rangeEnd - rangeStart;
  if (beatUnit <= 0.25 || span < beatUnit * 1.9) return [];

  const slices: Array<[number, number]> = [];
  for (let t = rangeStart; t < rangeEnd - 0.05; t += beatUnit) {
    const next = Math.min(rangeEnd, t + beatUnit);
    if (next - t >= beatUnit * 0.8) {
      slices.push([t, next]);
    }
  }
  return slices.length >= 2 ? slices : [];
}

/** Merge immediately adjacent spans in the same measure that represent the exact same chord */
function mergeAdjacentSpans(spans: ChordSpan[]): ChordSpan[] {
  if (spans.length <= 1) return spans;
  const merged: ChordSpan[] = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = spans[i];
    const contiguous =
      prev.measureNumber === cur.measureNumber &&
      Math.abs(prev.endBeatInMeasure - cur.startBeatInMeasure) < 0.05;
    const sameChord =
      prev.rootPc === cur.rootPc &&
      prev.quality === cur.quality &&
      prev.bassPc === cur.bassPc;
    if (contiguous && sameChord) {
      prev.endBeatInMeasure = cur.endBeatInMeasure;
      prev.confidence = Math.min(prev.confidence, cur.confidence);
      prev.isArpeggiated = prev.isArpeggiated || cur.isArpeggiated;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export interface ChordToneInfo {
  pc: number;
  name: string;
  degree: string;
  isRoot: boolean;
  isBass: boolean;
}

export interface ChordBreakdown {
  label: string;
  romanLabel?: string;
  fullName: string;
  tones: ChordToneInfo[];
  bassNote: { pc: number; name: string; isPedal: boolean; inversionLabel: string } | null;
  /** Canonical close-position MIDI notes (around C4) for optional audio preview */
  previewMidis: number[];
}

/** Major tonic pitch class (0..11) for a key signature in -7..+7 fifths */
export function majorTonicPcFromFifths(fifths: number): number {
  return (((fifths * 7) % 12) + 12) % 12;
}

/**
 * Heuristically determines whether a score is in the relative minor key of its key signature
 * by checking its title, final/opening bass notes, and raised harmonic-minor leading-tone frequency.
 */
export function detectIsMinorKey(score: ParsedScore): boolean {
  const titleAndKey = `${score.title} ${score.keySignature.label}`.toLowerCase();
  if (/\bminor\b|\bmin\b/.test(titleAndKey) && !/\bmajor\b/.test(score.title.toLowerCase())) {
    return true;
  }
  if (/\bmajor\b/.test(score.title.toLowerCase())) {
    return false;
  }

  const majorTonic = majorTonicPcFromFifths(score.keySignature.fifths);
  const minorTonic = (majorTonic + 9) % 12;
  const minorLeading = (minorTonic + 11) % 12;

  const playable = score.notes.filter((n) => !n.isTiedContinuation);
  if (playable.length === 0) return false;

  // Check lowest sounding bass note in final bar and first bar
  const lastM = score.measures[score.measures.length - 1]?.number ?? 1;
  const finalBass = playable
    .filter((n) => n.measureNumber === lastM)
    .sort((a, b) => a.midi - b.midi)[0];
  const firstBass = playable
    .filter((n) => n.measureNumber === (score.measures[0]?.number ?? 1))
    .sort((a, b) => a.midi - b.midi)[0];

  let minorScore = 0;
  let majorScore = 0;
  if (finalBass) {
    const pc = ((finalBass.midi % 12) + 12) % 12;
    if (pc === minorTonic) minorScore += 3;
    else if (pc === majorTonic) majorScore += 3;
  }
  if (firstBass) {
    const pc = ((firstBass.midi % 12) + 12) % 12;
    if (pc === minorTonic) minorScore += 1.5;
    else if (pc === majorTonic) majorScore += 1.5;
  }

  let leadingCount = 0;
  for (const n of playable) {
    if (((n.midi % 12) + 12) % 12 === minorLeading) leadingCount++;
  }
  if (leadingCount / playable.length >= 0.025) minorScore += 1.5;

  return minorScore > majorScore;
}

const MAJOR_ROMAN_BY_SEMITONE: Record<number, string> = {
  0: 'I',
  1: '♭II',
  2: 'II',
  3: '♭III',
  4: 'III',
  5: 'IV',
  6: '♯IV',
  7: 'V',
  8: '♭VI',
  9: 'VI',
  10: '♭VII',
  11: 'VII',
};

const MINOR_ROMAN_BY_SEMITONE: Record<number, string> = {
  0: 'I',
  1: '♭II',
  2: 'II',
  3: 'III',
  4: '♯III',
  5: 'IV',
  6: '♯IV',
  7: 'V',
  8: 'VI',
  9: '♯VI',
  10: 'VII',
  11: 'vii',
};

/**
 * Computes a clean classical Roman numeral (with figured-bass inversion & secondary dominant
 * notation when applicable, e.g. `I`, `ii⁴₂`, `V⁶₅`, `vii°⁷`, `V⁷/V`).
 */
export function formatRomanNumeral(
  span: Pick<ChordSpan, 'rootPc' | 'bassPc' | 'quality'>,
  keyFifths: number,
  isMinor: boolean,
): string {
  const majorTonic = majorTonicPcFromFifths(keyFifths);
  const tonicPc = isMinor ? (majorTonic + 9) % 12 : majorTonic;
  const rel = (((span.rootPc - tonicPc) % 12) + 12) % 12;
  const isSeventh =
    span.quality === 'dom7' ||
    span.quality === 'min7' ||
    span.quality === 'maj7' ||
    span.quality === 'dim7' ||
    span.quality === 'm7b5' ||
    span.quality === '7sus4';

  const isLower =
    span.quality === 'min' ||
    span.quality === 'min7' ||
    span.quality === 'dim' ||
    span.quality === 'dim7' ||
    span.quality === 'm7b5';

  // Detect common secondary dominants (e.g. D7 -> V7/V in C major, A7 -> V7/ii, E7 -> V7/vi)
  let secondaryTarget: string | null = null;
  if (span.quality === 'dom7' && rel !== 7) {
    const resolvedRel = (rel + 5) % 12; // down a fifth
    const diatonicTargetsMajor: Record<number, string> = { 2: 'ii', 4: 'iii', 5: 'IV', 7: 'V', 9: 'vi' };
    const diatonicTargetsMinor: Record<number, string> = { 3: 'III', 5: 'iv', 7: 'V', 8: 'VI', 10: 'VII' };
    secondaryTarget = (isMinor ? diatonicTargetsMinor : diatonicTargetsMajor)[resolvedRel] ?? null;
  }

  let base = secondaryTarget
    ? 'V'
    : (isMinor ? MINOR_ROMAN_BY_SEMITONE : MAJOR_ROMAN_BY_SEMITONE)[rel] ?? 'I';
  if (!secondaryTarget) {
    base = isLower ? base.toLowerCase() : base.toUpperCase();
  }

  // Quality symbol
  let qualSym = '';
  if (span.quality === 'dim' || span.quality === 'dim7') qualSym = '°';
  else if (span.quality === 'm7b5') qualSym = 'ø';
  else if (span.quality === 'aug') qualSym = '+';
  else if (span.quality === 'maj7') qualSym = 'M';

  // Inversion figured-bass superscript
  const meta = QUALITY_META[span.quality];
  const bassRel = (((span.bassPc - span.rootPc) % 12) + 12) % 12;
  const toneIdx = meta.intervals.indexOf(bassRel);
  let fig = '';
  if (isSeventh) {
    if (toneIdx <= 0) fig = '⁷';
    else if (toneIdx === 1) fig = '⁶₅';
    else if (toneIdx === 2) fig = '⁴₃';
    else if (toneIdx === 3) fig = '⁴₂';
    else fig = '⁷';
  } else {
    if (toneIdx === 1) fig = '⁶';
    else if (toneIdx === 2) fig = '⁶₄';
  }

  const susTag = span.quality === 'sus4' || span.quality === '7sus4' ? 'sus4' : '';
  return secondaryTarget
    ? `${base}${fig}/${secondaryTarget}`
    : `${base}${qualSym}${fig}${susTag}`;
}

const QUALITY_META: Record<
  ChordQuality,
  { fullName: string; intervals: readonly number[]; degrees: readonly string[] }
> = {
  maj: { fullName: 'major', intervals: [0, 4, 7], degrees: ['Root', '3rd', '5th'] },
  min: { fullName: 'minor', intervals: [0, 3, 7], degrees: ['Root', '♭3', '5th'] },
  dom7: { fullName: 'dominant 7th', intervals: [0, 4, 7, 10], degrees: ['Root', '3rd', '5th', '♭7'] },
  min7: { fullName: 'minor 7th', intervals: [0, 3, 7, 10], degrees: ['Root', '♭3', '5th', '♭7'] },
  maj7: { fullName: 'major 7th', intervals: [0, 4, 7, 11], degrees: ['Root', '3rd', '5th', '7th'] },
  dim7: { fullName: 'diminished 7th', intervals: [0, 3, 6, 9], degrees: ['Root', '♭3', '♭5', '𝄫7'] },
  m7b5: { fullName: 'half-diminished 7th', intervals: [0, 3, 6, 10], degrees: ['Root', '♭3', '♭5', '♭7'] },
  dim: { fullName: 'diminished', intervals: [0, 3, 6], degrees: ['Root', '♭3', '♭5'] },
  '7sus4': { fullName: '7th sus4', intervals: [0, 5, 7, 10], degrees: ['Root', '4th', '5th', '♭7'] },
  sus4: { fullName: 'suspended 4th', intervals: [0, 5, 7], degrees: ['Root', '4th', '5th'] },
  aug: { fullName: 'augmented', intervals: [0, 4, 8], degrees: ['Root', '3rd', '♯5'] },
};

/**
 * Returns the spelled-out constituent notes, interval degrees, inversion/pedal info,
 * and close-position preview MIDI pitches for any detected ChordSpan.
 */
export function describeChordSpan(span: ChordSpan, keyFifths: number): ChordBreakdown {
  const meta = QUALITY_META[span.quality];
  const isLeadingDim = span.quality === 'dim' || span.quality === 'dim7';
  const rootName = spellPitchClass(span.rootPc, keyFifths, isLeadingDim);

  // Pick a clean key-aware spelling for each chord tone
  const tones: ChordToneInfo[] = meta.intervals.map((iv, idx) => {
    const pc = (span.rootPc + iv) % 12;
    const name = idx === 0 ? rootName : spellPitchClass(pc, keyFifths, false);
    return {
      pc,
      name,
      degree: meta.degrees[idx] ?? '',
      isRoot: idx === 0,
      isBass: pc === span.bassPc,
    };
  });

  let bassNote: ChordBreakdown['bassNote'] = null;
  if (span.bassPc !== span.rootPc) {
    const bassName = spellPitchClass(span.bassPc, keyFifths, false);
    const toneIdx = tones.findIndex((t) => t.pc === span.bassPc);
    const isPedal = toneIdx < 0;
    const invNames = ['', '1st inv.', '2nd inv.', '3rd inv.'];
    const inversionLabel = isPedal
      ? `Pedal bass: ${bassName}`
      : `${invNames[toneIdx] ?? 'Inversion'} (${bassName} in bass)`;
    bassNote = { pc: span.bassPc, name: bassName, isPedal, inversionLabel };
  }

  // Build close-position preview MIDI notes around C4 (60) with bass cleanly below if slash chord
  const rootMidi = 60 + span.rootPc;
  const upperMidis = meta.intervals.map((iv) => rootMidi + iv);
  let previewMidis = upperMidis;
  if (span.bassPc !== span.rootPc) {
    let bassMidi = 48 + span.bassPc;
    while (bassMidi >= rootMidi) bassMidi -= 12;
    previewMidis = [bassMidi, ...upperMidis];
  }

  return {
    label: span.label,
    romanLabel: span.romanLabel,
    fullName: `${rootName} ${meta.fullName}`,
    tones,
    bassNote,
    previewMidis,
  };
}

/**
 * Analyze a full ParsedScore and return strictly 100%-applicable harmonic chord spans
 * (full-bar -> half-bar -> per-beat) suitable for sight-reading arch annotations.
 */
export function analyzeScoreChords(score: ParsedScore): ChordSpan[] {
  const spans: ChordSpan[] = [];
  if (!score.measures.length || !score.notes.length) return spans;
  const isMinor = detectIsMinorKey(score);

  const toSpan = (
    m: MeasureInfo,
    start: number,
    end: number,
    match: CandidateMatch,
  ): ChordSpan => ({
    measureNumber: m.number,
    startBeatInMeasure: start,
    endBeatInMeasure: end,
    label: match.label,
    romanLabel: formatRomanNumeral(
      { rootPc: match.rootPc, bassPc: match.bassPc, quality: match.quality },
      m.keyFifths,
      isMinor,
    ),
    rootPc: match.rootPc,
    bassPc: match.bassPc,
    quality: match.quality,
    confidence: match.confidence,
    isArpeggiated: match.isArpeggiated,
  });

  // Group notes that touch each measure (including notes sustained into the measure from earlier)
  for (const m of score.measures) {
    const mStart = m.startBeat;
    const mEnd = m.startBeat + m.durationBeats;
    const measureNotes = score.notes.filter((n) => {
      const nEnd = n.startBeat + Math.max(n.soundingDurationBeats, n.durationBeats);
      return nEnd > mStart + 1e-4 && n.startBeat < mEnd - 1e-4;
    });
    if (measureNotes.length === 0) continue;

    // 1. Try the whole measure first: if 100% pure (zero unexplained tones), keep one clean wide arch
    const fullMatch = analyzeWindow(measureNotes, mStart, mEnd, mStart, m.keyFifths, 0.85);
    if (fullMatch) {
      // Double-check half-measure split ONLY if full bar had a pedal/omission penalty AND halves are
      // two strictly cleaner (1.00) distinct chords (e.g. a bar whose 2 halves share tones by chance)
      const splitRanges = getCandidateSplits(m);
      let usedCleanerHalf = false;
      if (fullMatch.confidence < 0.99 && splitRanges.length === 2) {
        const [r1, r2] = splitRanges;
        const m1 = analyzeWindow(measureNotes, mStart + r1[0], mStart + r1[1], mStart, m.keyFifths, 0.9);
        const m2 = analyzeWindow(measureNotes, mStart + r2[0], mStart + r2[1], mStart, m.keyFifths, 0.9);
        if (
          m1 &&
          m2 &&
          (m1.rootPc !== m2.rootPc || m1.quality !== m2.quality || m1.bassPc !== m2.bassPc) &&
          (m1.confidence + m2.confidence) / 2 > fullMatch.confidence + 0.03
        ) {
          spans.push(toSpan(m, r1[0], r1[1], m1));
          spans.push(toSpan(m, r2[0], r2[1], m2));
          usedCleanerHalf = true;
        }
      }
      if (!usedCleanerHalf) {
        spans.push(toSpan(m, 0, m.durationBeats, fullMatch));
      }
      continue;
    }

    // 2. Full measure was NOT a single pure chord -> try half-measure windows, falling back
    //    to per-beat windows on any half that still changes harmony beat-by-beat!
    const measureSpans: ChordSpan[] = [];
    const halfRanges = getCandidateSplits(m);
    const coarseRanges: Array<[number, number]> =
      halfRanges.length > 0 ? halfRanges : [[0, m.durationBeats]];

    for (const [rStart, rEnd] of coarseRanges) {
      const halfMatch =
        halfRanges.length > 0
          ? analyzeWindow(measureNotes, mStart + rStart, mStart + rEnd, mStart, m.keyFifths, 0.85)
          : null;

      if (halfMatch) {
        measureSpans.push(toSpan(m, rStart, rEnd, halfMatch));
        continue;
      }

      // 3. Per-beat subdivision (e.g. Moonlight Sonata m.4: G#7 -> C# min/G# -> G# sus4 -> G#7)
      const beatSlices = getBeatSubdivisions(m, rStart, rEnd);
      for (const [bStart, bEnd] of beatSlices) {
        const beatMatch = analyzeWindow(
          measureNotes,
          mStart + bStart,
          mStart + bEnd,
          mStart,
          m.keyFifths,
          0.9,
        );
        if (beatMatch) {
          measureSpans.push(toSpan(m, bStart, bEnd, beatMatch));
        }
      }
    }

    spans.push(...mergeAdjacentSpans(measureSpans));
  }

  return spans;
}
