import { Hand, NoteEvent } from '../types/music';

const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);

function isBlackKey(midi: number): boolean {
  return BLACK_KEY_PCS.has(((midi % 12) + 12) % 12);
}

/**
 * Biomechanical span comfort table for ordered finger pair (fLow < fHigh).
 * Distances are in signed semitones along the hand's natural outward axis:
 *   RH: (midiHigh - midiLow) * +1
 *   LH: (midiHigh - midiLow) * -1
 */
interface SpanRule {
  ideal: number; // resting 5-finger hand span (e.g. C-D-E-F-G: 1-3=4, 1-5=7)
  minComfort: number;
  maxComfort: number;
  minReach: number;
  maxReach: number;
  allowThumbCross: boolean;
}

const SPAN_RULES: Record<string, SpanRule> = {
  '1-2': { ideal: 2, minComfort: 1, maxComfort: 5, minReach: -5, maxReach: 7, allowThumbCross: true },
  '1-3': { ideal: 3.5, minComfort: 2, maxComfort: 7, minReach: -5, maxReach: 9, allowThumbCross: true },
  '1-4': { ideal: 5.5, minComfort: 4, maxComfort: 9, minReach: -4, maxReach: 11, allowThumbCross: true },
  '1-5': { ideal: 7, minComfort: 6, maxComfort: 11, minReach: 2, maxReach: 13, allowThumbCross: false },
  '2-3': { ideal: 2, minComfort: 1, maxComfort: 3, minReach: 1, maxReach: 5, allowThumbCross: false },
  '2-4': { ideal: 3.5, minComfort: 2, maxComfort: 5, minReach: 1, maxReach: 7, allowThumbCross: false },
  '2-5': { ideal: 5, minComfort: 4, maxComfort: 8, minReach: 2, maxReach: 10, allowThumbCross: false },
  '3-4': { ideal: 1.5, minComfort: 1, maxComfort: 3, minReach: 1, maxReach: 4, allowThumbCross: false },
  '3-5': { ideal: 3.5, minComfort: 2, maxComfort: 5, minReach: 1, maxReach: 7, allowThumbCross: false },
  '4-5': { ideal: 2, minComfort: 1, maxComfort: 3, minReach: 1, maxReach: 5, allowThumbCross: false },
};

/**
 * Computes ergonomic cost between two fingers (fA on midiA, fB on midiB) for a given hand.
 * Works symmetrically for RH (+1) and LH (-1).
 */
function fingerPairCost(
  fA: number,
  midiA: number,
  fB: number,
  midiB: number,
  hand: Hand,
  simultaneous: boolean,
): number {
  const dir = hand === 'RH' ? 1 : -1;

  if (fA === fB) {
    if (simultaneous) return 1000;
    const absDist = Math.abs(midiB - midiA);
    if (absDist === 0) return 0.4; // repeated note on same finger is okay
    // Same finger on different adjacent/medium pitch is bad; for huge leaps (>12) hand lifts anyway
    if (absDist <= 12) return 14 + absDist * 0.4;
    return 8;
  }

  // Normalize so fLow < fHigh
  let fLow = fA;
  let fHigh = fB;
  let mLow = midiA;
  let mHigh = midiB;
  if (fA > fB) {
    fLow = fB;
    fHigh = fA;
    mLow = midiB;
    mHigh = midiA;
  }

  // Signed distance in natural thumb->pinky direction
  const d = (mHigh - mLow) * dir;
  const rule = SPAN_RULES[`${fLow}-${fHigh}`];
  if (!rule) return 20;

  if (simultaneous) {
    // In a simultaneous chord, fingers cannot cross (d must be >= 1)
    if (d < 1) return 1000;
    if (d > rule.maxReach) return 200 + (d - rule.maxReach) * 40;
    if (d > rule.maxComfort) return 1.5 + (d - rule.maxComfort) * 3.5;
    if (d < rule.minComfort) return 1.5 + (rule.minComfort - d) * 2.5;
    // Within comfortable range, prefer natural resting 5-finger spacing (e.g. C-E-G => 1-3-5)
    return Math.abs(d - rule.ideal) * 0.25;
  }

  // Melodic transition (sequential notes)
  if (d >= rule.minComfort && d <= rule.maxComfort) {
    // Natural 5-finger hand position!
    return 0;
  }

  if (d > rule.maxComfort) {
    if (d <= rule.maxReach) {
      return (d - rule.maxComfort) * 2.4;
    }
    // Hand reposition / leap beyond reach
    return 8 + (d - rule.maxReach) * 1.1;
  }

  // d < rule.minComfort
  if (d >= 0) {
    // Slightly contracted hand (still very playable)
    return (rule.minComfort - d) * 1.6;
  }

  // Negative d => crossing!
  if (rule.allowThumbCross && d >= rule.minReach) {
    // Classic thumb-under / finger-over crossing!
    let crossCost = 2.4 + Math.abs(d) * 0.6;
    // Penalize thumb crossing directly onto a black key
    const thumbMidi = fLow === 1 ? mLow : mHigh;
    if (isBlackKey(thumbMidi)) crossCost += 5.5;
    return crossCost;
  }

  // Awkward non-thumb crossing or extreme crossover
  return 16 + Math.abs(d) * 1.5;
}

/** Generate all valid strictly ordered finger combinations for `k` notes in a single hand slice. */
function generateFingerCombos(k: number, hand: Hand): number[][] {
  if (k <= 0) return [];
  if (k === 1) return [[1], [2], [3], [4], [5]];

  const results: number[][] = [];
  const count = Math.min(5, k);

  function backtrack(start: number, current: number[]) {
    if (current.length === count) {
      // Notes are sorted low-to-high MIDI:
      // RH uses ascending fingers [1..5]; LH uses descending fingers [5..1]
      results.push(hand === 'RH' ? [...current] : [...current].reverse());
      return;
    }
    for (let f = start; f <= 5; f++) {
      current.push(f);
      backtrack(f + 1, current);
      current.pop();
    }
  }

  backtrack(1, []);

  // If a rare chord has >5 notes in one hand, pad remaining notes with outer finger
  if (k > 5) {
    return results.map((combo) => {
      const padded = [...combo];
      while (padded.length < k) padded.push(hand === 'RH' ? 5 : 1);
      return padded;
    });
  }

  return results;
}

interface HandSlice {
  startBeat: number;
  endBeat: number; // latest note end of this slice
  notes: NoteEvent[]; // sorted ascending by MIDI
}

/**
 * Unary cost of assigning `fingers` to `slice.notes`.
 */
function sliceUnaryCost(slice: HandSlice, fingers: number[], hand: Hand): number {
  let cost = 0;
  const n = slice.notes.length;

  for (let i = 0; i < n; i++) {
    const note = slice.notes[i];
    const f = fingers[i];

    // Strongly respect explicit score-authored fingerings if present
    if (note.fingering) {
      const explicit = parseInt(note.fingering, 10);
      if (explicit >= 1 && explicit <= 5 && explicit !== f) {
        cost += 400;
      }
    }

    // Black-key ergonomic rules (avoid thumb & pinky on black keys on single notes)
    if (isBlackKey(note.midi)) {
      if (f === 1) cost += n === 1 ? 3.8 : 1.4;
      else if (f === 5) cost += n === 1 ? 1.8 : 0.7;
    }

    // Subtle preference for central strong fingers (2, 3) on standalone melody notes
    if (n === 1) {
      if (f === 4) cost += 0.35;
      else if (f === 5) cost += 0.55;
    }
  }

  // Internal chord span feasibility for simultaneous notes
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      cost += fingerPairCost(
        fingers[i],
        slice.notes[i].midi,
        fingers[j],
        slice.notes[j].midi,
        hand,
        true,
      );
    }
  }

  return cost;
}

/**
 * Transition cost from `prevSlice` (with `prevFingers`) to `curSlice` (with `curFingers`).
 */
function sliceTransitionCost(
  prevSlice: HandSlice,
  prevFingers: number[],
  curSlice: HandSlice,
  curFingers: number[],
  hand: Hand,
): number {
  const restGapBeats = curSlice.startBeat - prevSlice.endBeat;

  // After a substantial rest (>= 1 beat), hand freely repositions
  const restDamping = restGapBeats >= 1.0 ? 0.15 : restGapBeats >= 0.4 ? 0.45 : 1.0;

  let cost = 0;

  // Check polyphonic finger collision: if a note from prevSlice is STILL being held
  // into curSlice on a different pitch, avoid reusing that occupied finger!
  for (let i = 0; i < prevSlice.notes.length; i++) {
    const prevNote = prevSlice.notes[i];
    const prevEnd = prevNote.startBeat + prevNote.soundingDurationBeats;
    const isStillHeld = prevEnd > curSlice.startBeat + 0.08;
    if (!isStillHeld) continue;

    for (let j = 0; j < curSlice.notes.length; j++) {
      const curNote = curSlice.notes[j];
      if (curNote.midi !== prevNote.midi && prevFingers[i] === curFingers[j]) {
        cost += 26;
      }
    }
  }

  // Evaluate melodic connection between representative anchor notes
  // For single -> single, exact pair cost; for chords, check outer voices (top->top & bottom->bottom)
  const pairs: Array<[number, number]> = [];
  if (prevSlice.notes.length === 1 && curSlice.notes.length === 1) {
    pairs.push([0, 0]);
  } else {
    // Bottom voice connection + top voice connection
    pairs.push([0, 0]);
    pairs.push([prevSlice.notes.length - 1, curSlice.notes.length - 1]);
  }

  let pairCostSum = 0;
  for (const [pi, ci] of pairs) {
    pairCostSum += fingerPairCost(
      prevFingers[pi],
      prevSlice.notes[pi].midi,
      curFingers[ci],
      curSlice.notes[ci].midi,
      hand,
      false,
    );
  }
  cost += (pairCostSum / pairs.length) * restDamping;

  // Gentle hand-center stability reward (prevents needless hand shifts inside a 5-finger position)
  const dir = hand === 'RH' ? 1 : -1;
  const prevCenter =
    prevSlice.notes.reduce((acc, n, i) => acc + (n.midi - prevFingers[i] * 2 * dir), 0) /
    prevSlice.notes.length;
  const curCenter =
    curSlice.notes.reduce((acc, n, i) => acc + (n.midi - curFingers[i] * 2 * dir), 0) /
    curSlice.notes.length;
  cost += Math.abs(curCenter - prevCenter) * 0.14 * restDamping;

  return cost;
}

export interface HandBiomechanicalMetrics {
  sliceCount: number;
  avgCost: number;
  p90Cost: number;
  crossingRate: number; // thumb/finger crossings per transition
  stretchRate: number; // fraction of chords/steps exceeding resting hand comfort
  avgLeapSemitones: number;
  p90LeapSemitones: number;
  heldOverlapRate: number; // fraction of steps where another finger in same hand is actively holding
  /** Mean Fitts's Law Index of Difficulty per beat: log2(1 + leapSemitones) / deltaBeats */
  fittsIndexPerBeat: number;
  /** 90th-percentile Fitts's Law burst intensity per beat */
  fittsP90PerBeat: number;
}

export interface FingeringAnalysis {
  rh: HandBiomechanicalMetrics;
  lh: HandBiomechanicalMetrics;
}

const EMPTY_HAND_METRICS: HandBiomechanicalMetrics = {
  sliceCount: 0,
  avgCost: 0,
  p90Cost: 0,
  crossingRate: 0,
  stretchRate: 0,
  avgLeapSemitones: 0,
  p90LeapSemitones: 0,
  heldOverlapRate: 0,
  fittsIndexPerBeat: 0,
  fittsP90PerBeat: 0,
};

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

/**
 * Runs Viterbi dynamic programming to compute optimal ergonomic fingerings for one hand,
 * returning both note-ID finger assignments and biomechanical strain metrics.
 */
function solveHandFingerings(
  notes: NoteEvent[],
  hand: Hand,
): { assignments: Map<string, string>; metrics: HandBiomechanicalMetrics } {
  const result = new Map<string, string>();
  const handNotes = notes
    .filter((n) => !n.isTiedContinuation && n.hand === hand)
    .sort((a, b) => {
      if (Math.abs(a.startBeat - b.startBeat) > 1e-3) return a.startBeat - b.startBeat;
      return a.midi - b.midi;
    });

  if (handNotes.length === 0) {
    return { assignments: result, metrics: EMPTY_HAND_METRICS };
  }

  // Group into simultaneous HandSlices (deduplicating unison MIDI pitches inside a slice)
  const slices: HandSlice[] = [];
  const EPS = 1e-3;
  for (const note of handNotes) {
    const last = slices[slices.length - 1];
    if (last && Math.abs(last.startBeat - note.startBeat) < EPS) {
      if (!last.notes.some((x) => x.midi === note.midi)) {
        last.notes.push(note);
        last.endBeat = Math.max(last.endBeat, note.startBeat + note.soundingDurationBeats);
      }
    } else {
      slices.push({
        startBeat: note.startBeat,
        endBeat: note.startBeat + note.soundingDurationBeats,
        notes: [note],
      });
    }
  }

  for (const sl of slices) {
    sl.notes.sort((a, b) => a.midi - b.midi);
  }

  // Candidate finger combinations per slice
  const candidatesPerSlice: number[][][] = slices.map((sl) =>
    generateFingerCombos(sl.notes.length, hand),
  );

  // Viterbi DP tables
  const dpCosts: number[][] = [];
  const backPtrs: number[][] = [];

  // Initialize slice 0
  const firstCands = candidatesPerSlice[0];
  dpCosts.push(firstCands.map((c) => sliceUnaryCost(slices[0], c, hand)));
  backPtrs.push(firstCands.map(() => -1));

  // Forward pass
  for (let t = 1; t < slices.length; t++) {
    const prevSlice = slices[t - 1];
    const curSlice = slices[t];
    const prevCands = candidatesPerSlice[t - 1];
    const curCands = candidatesPerSlice[t];
    const prevCosts = dpCosts[t - 1];

    const curCosts: number[] = new Array(curCands.length);
    const curBack: number[] = new Array(curCands.length);

    for (let j = 0; j < curCands.length; j++) {
      const unary = sliceUnaryCost(curSlice, curCands[j], hand);
      let bestVal = Infinity;
      let bestPrev = 0;

      for (let i = 0; i < prevCands.length; i++) {
        const trans = sliceTransitionCost(
          prevSlice,
          prevCands[i],
          curSlice,
          curCands[j],
          hand,
        );
        const total = prevCosts[i] + trans + unary;
        if (total < bestVal) {
          bestVal = total;
          bestPrev = i;
        }
      }

      curCosts[j] = bestVal;
      curBack[j] = bestPrev;
    }

    dpCosts.push(curCosts);
    backPtrs.push(curBack);
  }

  // Backtrack best path
  const lastRow = dpCosts[dpCosts.length - 1];
  let bestIdx = 0;
  for (let j = 1; j < lastRow.length; j++) {
    if (lastRow[j] < lastRow[bestIdx]) bestIdx = j;
  }

  const chosenPath: number[][] = new Array(slices.length);
  for (let t = slices.length - 1; t >= 0; t--) {
    chosenPath[t] = candidatesPerSlice[t][bestIdx];
    bestIdx = backPtrs[t][bestIdx];
  }

  // Assign fingerings back to NoteEvent IDs (including any unison duplicate notes at same startBeat+midi)
  for (let t = 0; t < slices.length; t++) {
    const sl = slices[t];
    const fingers = chosenPath[t];
    for (let i = 0; i < sl.notes.length; i++) {
      result.set(sl.notes[i].id, String(fingers[i]));
    }
  }

  // Also map any duplicate unison notes in the same hand at the same beat
  for (const n of handNotes) {
    if (!result.has(n.id)) {
      const match = handNotes.find(
        (other) =>
          other.id !== n.id &&
          other.midi === n.midi &&
          Math.abs(other.startBeat - n.startBeat) < EPS &&
          result.has(other.id),
      );
      if (match) {
        result.set(n.id, result.get(match.id)!);
      }
    }
  }

  // Compute biomechanical metrics along the chosen optimal fingering path
  const stepCosts: number[] = [];
  const leaps: number[] = [];
  const fittsVals: number[] = [];
  let crossings = 0;
  let stretches = 0;
  let heldOverlaps = 0;
  const dir = hand === 'RH' ? 1 : -1;

  for (let t = 0; t < slices.length; t++) {
    const sl = slices[t];
    const fCur = chosenPath[t];
    // Cap per-slice unary cost so wide organ/chorale bass-tenor intervals don't distort averages
    const unary = Math.min(18, sliceUnaryCost(sl, fCur, hand));
    let stepCost = unary;

    // Check internal chord stretch (> 9 semitones or >= 3 simultaneous notes)
    if (sl.notes.length >= 2) {
      const span = sl.notes[sl.notes.length - 1].midi - sl.notes[0].midi;
      if (span >= 9 && span <= 14) stretches += 1;
    }

    if (t > 0) {
      const prevSl = slices[t - 1];
      const fPrev = chosenPath[t - 1];
      const trans = Math.min(18, sliceTransitionCost(prevSl, fPrev, sl, fCur, hand));
      stepCost += trans;

      const prevTop = prevSl.notes[prevSl.notes.length - 1].midi;
      const curTop = sl.notes[sl.notes.length - 1].midi;
      const prevBot = prevSl.notes[0].midi;
      const curBot = sl.notes[0].midi;
      const leap = Math.max(Math.abs(curTop - prevTop), Math.abs(curBot - prevBot));
      leaps.push(leap);

      // Fitts's Law Index of Difficulty normalized by inter-onset beat duration:
      // ID = log2(1 + leapSemitones) / max(0.18, deltaBeats)
      const deltaBeats = Math.max(0.18, sl.startBeat - prevSl.startBeat);
      const fittsId = Math.log2(1 + leap) / deltaBeats;
      fittsVals.push(fittsId);

      if (leap >= 9 && deltaBeats <= 1.0) stretches += 1;

      // Detect thumb-under / finger-over crossing
      const fA = fPrev[0];
      const fB = fCur[0];
      if (fA !== fB) {
        const signedD = (curBot - prevBot) * dir;
        if ((fB > fA && signedD < 0) || (fB < fA && signedD > 0)) {
          crossings += 1;
        }
      }

      // Detect active sustained note in same hand while new note strikes (true intra-hand polyphony)
      const anyHeld = prevSl.notes.some(
        (pn) => pn.startBeat + pn.soundingDurationBeats > sl.startBeat + 0.08,
      );
      if (anyHeld) heldOverlaps += 1;
    }

    stepCosts.push(stepCost);
  }

  const transitions = Math.max(1, slices.length - 1);
  const metrics: HandBiomechanicalMetrics = {
    sliceCount: slices.length,
    avgCost: stepCosts.reduce((a, b) => a + b, 0) / Math.max(1, stepCosts.length),
    p90Cost: percentile(stepCosts, 0.9),
    crossingRate: crossings / transitions,
    stretchRate: stretches / Math.max(1, slices.length),
    avgLeapSemitones: leaps.length > 0 ? leaps.reduce((a, b) => a + b, 0) / leaps.length : 0,
    p90LeapSemitones: percentile(leaps, 0.9),
    heldOverlapRate: heldOverlaps / transitions,
    fittsIndexPerBeat:
      fittsVals.length > 0 ? fittsVals.reduce((a, b) => a + b, 0) / fittsVals.length : 0,
    fittsP90PerBeat: percentile(fittsVals, 0.9),
  };

  return { assignments: result, metrics };
}

/**
 * Computes ergonomic auto-fingerings for all playable notes across both hands,
 * populates `note.autoFingering` in place, and returns biomechanical metrics.
 */
export function assignAutoFingerings(notes: NoteEvent[]): FingeringAnalysis {
  const rh = solveHandFingerings(notes, 'RH');
  const lh = solveHandFingerings(notes, 'LH');

  for (const n of notes) {
    const suggested = n.hand === 'RH' ? rh.assignments.get(n.id) : lh.assignments.get(n.id);
    if (suggested) {
      n.autoFingering = suggested;
    }
  }

  return { rh: rh.metrics, lh: lh.metrics };
}
