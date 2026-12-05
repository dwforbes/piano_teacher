import { Hand, NoteEvent, ParsedScore } from '../types/music';
import { midiToPitchName } from './musicXmlParser';

export type StructureScope = 'both' | 'RH' | 'LH' | 'motif';

export type PatternMatchKind = 'exact' | 'near' | 'transposed';

export interface PatternOccurrence {
  startMeasure: number;
  endMeasure: number;
  /** Optional beat offsets for non-bar-delimited motifs (0-based quarter beats inside measure) */
  startBeatInMeasure?: number;
  endBeatInMeasure?: number;
  /** Hand playing this occurrence (for single-hand or cross-hand motif entries) */
  hand: 'both' | Hand;
  /** Similarity vs the canonical first occurrence (0..1) */
  similarity: number;
  /** Semitone transposition vs the first occurrence (0 for exact/near) */
  transposeSemitones: number;
  /** Starting pitch label for transposed motif entries (e.g. "C4", "G3") */
  startPitch?: string;
}

export interface RecurringPattern {
  id: string;
  /** Short form tag, e.g. "A", "B", "RH-1", "LH-1", "M1" */
  tag: string;
  /** Human-readable title, e.g. "Section A", "LH Pattern 1", "Motif 1 (RH ↔ LH)" */
  title: string;
  scope: StructureScope;
  kind: PatternMatchKind;
  color: string;
  /** Length in measures (or approximate beat span for sub-bar motifs) */
  measureSpan: number;
  beatSpan: number;
  occurrences: PatternOccurrence[];
  /** Total additional bars/beats unlocked beyond learning the first occurrence */
  carryoverMeasures: number;
  /** Concise human-readable takeaway */
  summary: string;
}

export interface MeasureSectionTag {
  tag: string;
  color: string;
  patternId: string;
  isFirstOccurrence: boolean;
}

export interface ScoreStructureReport {
  totalMeasures: number;
  /** Measures that represent new material (not an exact/near repeat of an earlier bar in both hands) */
  uniqueMeasures: number;
  /** Percentage of the piece covered by exact or near-exact repeats of earlier bars */
  repeatSavingsPercent: number;
  rhSavingsPercent: number;
  lhSavingsPercent: number;
  /** All discovered recurring patterns sorted by learning leverage */
  patterns: RecurringPattern[];
  /** Per-measure primary section badge for the compact A-B-A timeline & heatmap */
  measureTags: Record<number, MeasureSectionTag>;
  /** Top recommended starting phrase ("Light at the end of the tunnel") */
  topLeverageHint: string | null;
}

const SECTION_COLORS = [
  '#38bdf8', // sky
  '#34d399', // emerald
  '#fbbf24', // amber
  '#a78bfa', // violet
  '#fb7185', // rose
  '#2dd4bf', // teal
  '#f97316', // orange
  '#60a5fa', // blue
];

interface MeasureSig {
  measureNumber: number;
  durationBeats: number;
  noteCount: number;
  /** Sorted canonical string for O(1) exact comparison */
  exactKey: string;
  /** Bag of `${beatKey}:${midi}` tokens for near-exact F1 similarity */
  tokenCounts: Map<string, number>;
  /** Bag of MIDI pitches for pitch-overlap similarity */
  pitchCounts: Map<number, number>;
}

function buildMeasureSignatures(
  score: ParsedScore,
  scope: 'both' | 'RH' | 'LH',
): MeasureSig[] {
  const byMeasure = new Map<number, NoteEvent[]>();
  for (const n of score.notes) {
    if (n.isTiedContinuation) continue;
    if (scope !== 'both' && n.hand !== scope) continue;
    const arr = byMeasure.get(n.measureNumber);
    if (arr) arr.push(n);
    else byMeasure.set(n.measureNumber, [n]);
  }

  return score.measures.map((m) => {
    const notes = byMeasure.get(m.number) ?? [];
    const tokens: string[] = [];
    const tokenCounts = new Map<string, number>();
    const pitchCounts = new Map<number, number>();

    for (const n of notes) {
      const bKey = Math.round(n.beatInMeasure * 12);
      const tok = `${bKey}:${n.midi}`;
      tokens.push(tok);
      tokenCounts.set(tok, (tokenCounts.get(tok) ?? 0) + 1);
      pitchCounts.set(n.midi, (pitchCounts.get(n.midi) ?? 0) + 1);
    }
    tokens.sort();

    return {
      measureNumber: m.number,
      durationBeats: m.durationBeats,
      noteCount: notes.length,
      exactKey: tokens.join('|'),
      tokenCounts,
      pitchCounts,
    };
  });
}

function multisetF1<K>(a: Map<K, number>, b: Map<K, number>): number {
  let aTotal = 0;
  let bTotal = 0;
  let inter = 0;
  for (const [k, ca] of a) {
    aTotal += ca;
    const cb = b.get(k);
    if (cb) inter += Math.min(ca, cb);
  }
  for (const cb of b.values()) bTotal += cb;
  if (aTotal === 0 && bTotal === 0) return 0;
  return (2 * inter) / (aTotal + bTotal);
}

function measureSimilarity(a: MeasureSig, b: MeasureSig): number {
  if (a.noteCount === 0 || b.noteCount === 0) return 0;
  if (a.exactKey === b.exactKey) return 1.0;
  // Don't call trivial 1-note bars a "near repeat" unless exact
  if (a.noteCount < 2 || b.noteCount < 2) return 0;
  const beatPitchF1 = multisetF1(a.tokenCounts, b.tokenCounts);
  const pitchF1 = multisetF1(a.pitchCounts, b.pitchCounts);
  return beatPitchF1 * 0.72 + pitchF1 * 0.28;
}

interface RawSpanGroup {
  scope: 'both' | 'RH' | 'LH';
  length: number;
  avgSim: number;
  isExact: boolean;
  /** Starting measure indices (0-based into score.measures) */
  startIndices: number[];
  /** Similarity of each occurrence to the seed occurrence */
  sims: number[];
}

/**
 * Find maximal recurring measure-aligned sections (exact & near-exact >= 85%)
 * for a given hand scope using a self-similarity diagonal run detector.
 */
function findMeasurePatterns(
  score: ParsedScore,
  scope: 'both' | 'RH' | 'LH',
): { groups: RawSpanGroup[]; repeatedMeasureIndices: Set<number> } {
  const sigs = buildMeasureSignatures(score, scope);
  const N = sigs.length;
  const repeatedMeasureIndices = new Set<number>();
  if (N < 3) return { groups: [], repeatedMeasureIndices };

  // Precompute upper-triangular similarity matrix
  const sim: Float32Array[] = Array.from({ length: N }, () => new Float32Array(N));
  for (let i = 0; i < N; i++) {
    sim[i][i] = 1;
    for (let j = i + 1; j < N; j++) {
      const s = measureSimilarity(sigs[i], sigs[j]);
      sim[i][j] = s;
      sim[j][i] = s;
    }
  }

  // Track which measures are near/exact repeats of an earlier measure (within a >=2-bar phrase,
  // or a dense 1-bar ostinato repeated >= 3 times) for the "Unique Music Savings" metric
  const MIN_BAR_SIM = 0.84;

  // Collect candidate runs of length L >= 2 from diagonals
  interface DiagRun {
    startA: number;
    startB: number;
    len: number;
    avgSim: number;
    exact: boolean;
  }
  const diagRuns: DiagRun[] = [];

  for (let lag = 1; lag < N; lag++) {
    let i = 0;
    while (i + lag < N) {
      if (sim[i][i + lag] >= MIN_BAR_SIM && sigs[i].noteCount >= 1) {
        const startA = i;
        let len = 0;
        let sumSim = 0;
        let allExact = true;
        // Never let occurrence A overlap occurrence B (len <= lag)
        while (i + lag < N && len < lag && sim[i][i + lag] >= MIN_BAR_SIM) {
          const s = sim[i][i + lag];
          sumSim += s;
          if (s < 0.999) allExact = false;
          len++;
          i++;
        }
        // Check that the phrase has real musical content (>= 4 total notes)
        let totalNotes = 0;
        for (let k = 0; k < len; k++) totalNotes += sigs[startA + k].noteCount;
        if (len >= 2 && totalNotes >= 4) {
          diagRuns.push({
            startA,
            startB: startA + lag,
            len,
            avgSim: sumSim / len,
            exact: allExact,
          });
        }
      } else {
        i++;
      }
    }
  }

  // Sort longest & highest-leverage diagonal seeds first
  diagRuns.sort((a, b) => b.len - a.len || b.avgSim - a.avgSim || a.startA - b.startA);

  const accepted: RawSpanGroup[] = [];

  const isSubsumedByAccepted = (starts: number[], len: number): boolean => {
    for (const acc of accepted) {
      if (acc.length < len) continue;
      // Check if every occurrence of this candidate lies completely inside an occurrence of `acc`
      const allInside = starts.every((st) =>
        acc.startIndices.some((accSt) => st >= accSt && st + len <= accSt + acc.length),
      );
      if (allInside) return true;
    }
    return false;
  };

  for (const run of diagRuns) {
    // Expand this seed (startA, len) to find ALL non-overlapping occurrences across the score
    const len = run.len;
    const seedStart = run.startA;
    const occs: Array<{ start: number; sim: number; exact: boolean }> = [
      { start: seedStart, sim: 1.0, exact: true },
    ];

    for (let cand = 0; cand + len <= N; cand++) {
      if (cand === seedStart) continue;
      let sum = 0;
      let ok = true;
      let exact = true;
      for (let k = 0; k < len; k++) {
        const s = sim[seedStart + k][cand + k];
        if (s < MIN_BAR_SIM) {
          ok = false;
          break;
        }
        if (s < 0.999) exact = false;
        sum += s;
      }
      if (!ok) continue;
      occs.push({ start: cand, sim: sum / len, exact });
    }

    // Greedily pick non-overlapping occurrences sorted by earliest measure (preferring higher sim on ties)
    occs.sort((a, b) => a.start - b.start || b.sim - a.sim);
    const chosen: Array<{ start: number; sim: number; exact: boolean }> = [];
    for (const o of occs) {
      const overlaps = chosen.some(
        (c) => o.start < c.start + len && o.start + len > c.start,
      );
      if (!overlaps) chosen.push(o);
    }

    if (chosen.length < 2) continue;

    const starts = chosen.map((c) => c.start);
    if (isSubsumedByAccepted(starts, len)) continue;

    // Avoid near-duplicate groups that overlap >= 75% of the exact same bars as an existing group
    const candBars = new Set<number>();
    for (const st of starts) {
      for (let k = 0; k < len; k++) candBars.add(st + k);
    }
    const heavilyOverlapsExisting = accepted.some((acc) => {
      let shared = 0;
      for (const st of acc.startIndices) {
        for (let k = 0; k < acc.length; k++) {
          if (candBars.has(st + k)) shared++;
        }
      }
      return shared / Math.max(1, candBars.size) >= 0.78;
    });
    if (heavilyOverlapsExisting) continue;

    const nonSeedSims = chosen.slice(1).map((c) => c.sim);
    const avgSim = nonSeedSims.reduce((a, b) => a + b, 0) / Math.max(1, nonSeedSims.length);
    const allExact = chosen.every((c) => c.exact);

    accepted.push({
      scope,
      length: len,
      avgSim,
      isExact: allExact,
      startIndices: starts,
      sims: chosen.map((c) => c.sim),
    });

    // Mark all non-first occurrences as carryover bars
    for (let oi = 1; oi < starts.length; oi++) {
      for (let k = 0; k < len; k++) {
        repeatedMeasureIndices.add(starts[oi] + k);
      }
    }
  }

  // Also detect standalone 1-bar repeats:
  // - Dense exact 1-bar repeats (>= 8 notes, e.g. Prelude in C arpeggio bars m.1 = m.4) need >= 2 occurrences
  // - Sparser 1-bar ostinatos (4..7 notes) need >= 3 occurrences to stay high-signal
  const visitedSingle = new Set<number>();
  for (let i = 0; i < N; i++) {
    if (visitedSingle.has(i) || sigs[i].noteCount < 4) continue;
    const isDenseBar = sigs[i].noteCount >= 8;
    const matches: Array<{ idx: number; sim: number; exact: boolean }> = [
      { idx: i, sim: 1.0, exact: true },
    ];
    for (let j = i + 1; j < N; j++) {
      if (visitedSingle.has(j)) continue;
      if (sim[i][j] >= 0.94) {
        matches.push({ idx: j, sim: sim[i][j], exact: sim[i][j] >= 0.999 });
      }
    }

    const exactMatches = matches.filter((m) => m.exact);
    const chosenMatches =
      matches.length >= 3
        ? matches
        : isDenseBar && exactMatches.length >= 2
          ? exactMatches
          : null;

    if (chosenMatches) {
      const starts = chosenMatches.map((m) => m.idx);
      for (const idx of starts) visitedSingle.add(idx);

      const uncoveredStarts = starts.filter(
        (st) =>
          !accepted.some(
            (acc) =>
              acc.length >= 2 &&
              acc.startIndices.some((accSt) => st >= accSt && st < accSt + acc.length),
          ),
      );
      // Must discover at least one bar not already inside a multi-bar section
      if (uncoveredStarts.length === 0) continue;

      // Avoid breaking a multi-bar phrase into consecutive 1-bar slices when >50% of occurrences
      // are already covered — EXCEPT when a dense exact bar links an isolated uncovered bar
      // (like Prelude in C m.18 matching m.27 & m.31).
      const coveredRatio = (starts.length - uncoveredStarts.length) / starts.length;
      const isIsolatedDenseLink =
        isDenseBar &&
        chosenMatches.every((m) => m.exact) &&
        uncoveredStarts.every(
          (u) => !accepted.some((acc) => acc.length === 1 && acc.startIndices.includes(u - 1)),
        );
      if (coveredRatio >= 0.5 && !isIsolatedDenseLink) continue;

      if (!isSubsumedByAccepted(starts, 1)) {
        const avgSim =
          chosenMatches.slice(1).reduce((a, b) => a + b.sim, 0) /
          Math.max(1, chosenMatches.length - 1);
        accepted.push({
          scope,
          length: 1,
          avgSim,
          isExact: chosenMatches.every((m) => m.exact),
          startIndices: starts,
          sims: chosenMatches.map((m) => m.sim),
        });
        for (let oi = 1; oi < starts.length; oi++) {
          repeatedMeasureIndices.add(starts[oi]);
        }
      }
    }
  }

  return { groups: accepted, repeatedMeasureIndices };
}

interface StreamNote {
  midi: number;
  startBeat: number;
  measureNumber: number;
  beatInMeasure: number;
  hand: Hand;
}

/**
 * Pass 2: Non-bar-delimited & transposed motif / fugue subject detector.
 * Extracts monophonic voice lines per (hand, voiceKey) and hashes chromatic-interval + rhythm
 * n-grams so transposed themes, cross-hand imitation (RH <-> LH), and mid-bar motifs surface cleanly!
 */
function findTransposedMotifs(
  score: ParsedScore,
  existingBarGroups: RawSpanGroup[],
): RecurringPattern[] {
  // Group notes by (hand, voiceKey) and collapse simultaneous chords to outer melody/bass voice
  const byVoice = new Map<string, NoteEvent[]>();
  for (const n of score.notes) {
    if (n.isTiedContinuation) continue;
    const key = `${n.hand}:${n.voiceKey}`;
    const arr = byVoice.get(key);
    if (arr) arr.push(n);
    else byVoice.set(key, [n]);
  }

  const streams: Array<{ hand: Hand; voiceKey: string; notes: StreamNote[] }> = [];
  for (const [key, rawNotes] of byVoice) {
    const hand = key.startsWith('RH:') ? 'RH' : 'LH';
    rawNotes.sort((a, b) => a.startBeat - b.startBeat || (hand === 'RH' ? b.midi - a.midi : a.midi - b.midi));
    const collapsed: StreamNote[] = [];
    for (const n of rawNotes) {
      const prev = collapsed[collapsed.length - 1];
      if (prev && Math.abs(prev.startBeat - n.startBeat) < 0.02) {
        // Keep highest note in RH, lowest note in LH
        if ((hand === 'RH' && n.midi > prev.midi) || (hand === 'LH' && n.midi < prev.midi)) {
          prev.midi = n.midi;
        }
      } else {
        collapsed.push({
          midi: n.midi,
          startBeat: n.startBeat,
          measureNumber: n.measureNumber,
          beatInMeasure: n.beatInMeasure,
          hand,
        });
      }
    }
    if (collapsed.length >= 7) {
      streams.push({ hand, voiceKey: key, notes: collapsed });
    }
  }

  if (streams.length === 0) return [];

  // Build interval + quantized IOI tokens per stream
  const streamTokens = streams.map((st) => {
    const toks: string[] = [];
    for (let i = 0; i < st.notes.length - 1; i++) {
      const dMidi = st.notes[i + 1].midi - st.notes[i].midi;
      const ioi = Math.min(8, Math.max(0.125, st.notes[i + 1].startBeat - st.notes[i].startBeat));
      // Quantize IOI to 1/12th beat so triplets and 16ths both hash cleanly
      const qDur = Math.round(ioi * 12);
      toks.push(`${dMidi}:${qDur}`);
    }
    return toks;
  });

  // Helper to check if a motif candidate is musically interesting (not a monotonous trill / repeated note / plain scale)
  const isInterestingMotif = (notes: StreamNote[], start: number, intervalLen: number): boolean => {
    const pcs = new Set<number>();
    const intervals = new Set<number>();
    let maxJump = 0;
    for (let k = 0; k <= intervalLen; k++) {
      pcs.add(notes[start + k].midi % 12);
      if (k < intervalLen) {
        const diff = notes[start + k + 1].midi - notes[start + k].midi;
        intervals.add(diff);
        maxJump = Math.max(maxJump, Math.abs(diff));
      }
    }
    const beatSpan = notes[start + intervalLen].startBeat - notes[start].startBeat;
    // Must span at least 1.5 beats, use >= 4 distinct pitch classes, >= 3 distinct intervals
    if (beatSpan < 1.5 || pcs.size < 4 || intervals.size < 3 || maxJump === 0) return false;
    return true;
  };

  interface MotifHit {
    streamIdx: number;
    noteIdx: number;
    startBeat: number;
    endBeat: number;
    startMeasure: number;
    endMeasure: number;
    startBeatInMeasure: number;
    endBeatInMeasure: number;
    startMidi: number;
    hand: Hand;
  }

  const foundMotifs: RecurringPattern[] = [];
  const usedNoteSpans: Array<{ streamIdx: number; start: number; end: number }> = [];

  // Collect candidate motifs across window lengths (10 -> 8 -> 6 intervals) and rank by total
  // musical leverage: (extra occurrences) * (motif length), with cross-hand / transposed bonus
  const WINDOW_LENS = [10, 8, 6];
  interface MotifCandidate {
    winLen: number;
    hits: MotifHit[];
    leverage: number;
  }
  const allCandidates: MotifCandidate[] = [];

  for (const winLen of WINDOW_LENS) {
    const buckets = new Map<string, MotifHit[]>();
    for (let sIdx = 0; sIdx < streams.length; sIdx++) {
      const toks = streamTokens[sIdx];
      const notes = streams[sIdx].notes;
      for (let i = 0; i + winLen <= toks.length; i++) {
        if (!isInterestingMotif(notes, i, winLen)) continue;
        const hash = toks.slice(i, i + winLen).join('|');
        const firstN = notes[i];
        const lastN = notes[i + winLen];
        const hit: MotifHit = {
          streamIdx: sIdx,
          noteIdx: i,
          startBeat: firstN.startBeat,
          endBeat: lastN.startBeat,
          startMeasure: firstN.measureNumber,
          endMeasure: lastN.measureNumber,
          startBeatInMeasure: firstN.beatInMeasure,
          endBeatInMeasure: lastN.beatInMeasure,
          startMidi: firstN.midi,
          hand: streams[sIdx].hand,
        };
        const arr = buckets.get(hash);
        if (arr) arr.push(hit);
        else buckets.set(hash, [hit]);
      }
    }

    for (const arr of buckets.values()) {
      if (arr.length < 2) continue;
      const hands = new Set(arr.map((h) => h.hand)).size;
      const leverage = (arr.length - 1) * (winLen + 1) * (hands > 1 ? 1.35 : 1.0);
      allCandidates.push({ winLen, hits: arr, leverage });
    }
  }

  allCandidates.sort((a, b) => b.leverage - a.leverage || b.winLen - a.winLen);

  for (const { winLen, hits } of allCandidates) {
    hits.sort((a, b) => a.startBeat - b.startBeat || a.streamIdx - b.streamIdx);

    // Pick non-overlapping hits (in the same stream, note indices must not overlap)
    const chosen: MotifHit[] = [];
    for (const h of hits) {
      const overlapsChosen = chosen.some(
        (c) =>
          (c.streamIdx === h.streamIdx &&
            h.noteIdx < c.noteIdx + winLen &&
            h.noteIdx + winLen > c.noteIdx) ||
          Math.abs(c.startBeat - h.startBeat) < 0.25,
      );
      if (overlapsChosen) continue;

      const overlapsEarlierMotif = usedNoteSpans.some(
        (u) =>
          u.streamIdx === h.streamIdx &&
          h.noteIdx < u.end &&
          h.noteIdx + winLen > u.start,
      );
      if (overlapsEarlierMotif) continue;

      chosen.push(h);
    }

    if (chosen.length < 2) continue;

    const baseMidi = chosen[0].startMidi;
    const hasTransposition = chosen.some((c) => c.startMidi !== baseMidi);
    const handsSet = new Set(chosen.map((c) => c.hand));
    const hasCrossHand = handsSet.size > 1;
    const isOffBarline = chosen.some((c) => c.startBeatInMeasure > 0.08);

    // Only surface motifs that add genuine insight beyond Pass 1 bar-level exact repeats:
    // either transposed, cross-hand (RH <-> LH), mid-bar, OR not already covered by Pass 1!
    const fullyCoveredByBarGroup =
      !hasTransposition &&
      !hasCrossHand &&
      existingBarGroups.some((bg) =>
        chosen.every((c) =>
          bg.startIndices.some((st) => {
            const sm = score.measures[st]?.number ?? 0;
            const em =
              score.measures[Math.min(score.measures.length - 1, st + bg.length - 1)]?.number ?? 0;
            return c.startMeasure >= sm && c.endMeasure <= em;
          }),
        ),
      );
    if (fullyCoveredByBarGroup) continue;

    for (const c of chosen) {
      usedNoteSpans.push({ streamIdx: c.streamIdx, start: c.noteIdx, end: c.noteIdx + winLen });
    }

    const idxNum = foundMotifs.length + 1;
    const color = SECTION_COLORS[(idxNum + 3) % SECTION_COLORS.length];
    const avgBeats =
      chosen.reduce((acc, c) => acc + Math.max(0.5, c.endBeat - c.startBeat), 0) / chosen.length;
    const avgMeasures = Math.max(
      1,
      Math.round(
        chosen.reduce((acc, c) => acc + (c.endMeasure - c.startMeasure + 1), 0) / chosen.length,
      ),
    );

    const qualifier = hasCrossHand
      ? 'RH ↔ LH'
      : hasTransposition
        ? 'Transposed'
        : isOffBarline
          ? 'Phrase Motif'
          : chosen[0].hand;

    const occurrences: PatternOccurrence[] = chosen.map((c) => ({
      startMeasure: c.startMeasure,
      endMeasure: c.endMeasure,
      startBeatInMeasure: Number(c.startBeatInMeasure.toFixed(2)),
      endBeatInMeasure: Number(c.endBeatInMeasure.toFixed(2)),
      hand: c.hand,
      similarity: 1.0,
      transposeSemitones: c.startMidi - baseMidi,
      startPitch: midiToPitchName(c.startMidi),
    }));

    foundMotifs.push({
      id: `motif_${idxNum}`,
      tag: `M${idxNum}`,
      title: `Motif ${idxNum} (${qualifier})`,
      scope: 'motif',
      kind: hasTransposition ? 'transposed' : 'exact',
      color,
      measureSpan: avgMeasures,
      beatSpan: Number(avgBeats.toFixed(1)),
      occurrences,
      carryoverMeasures: Math.max(1, (chosen.length - 1) * avgMeasures),
      summary: `${winLen + 1}-note theme appears ${chosen.length}×${
        hasCrossHand ? ' across both hands' : ''
      }${hasTransposition ? ' in multiple keys/octaves' : ''}`,
    });

    if (foundMotifs.length >= 6) break;
  }

  return foundMotifs;
}

/**
 * Master entry point: analyzes any ParsedScore for exact & near-exact sections (Both Hands,
 * RH-only, LH-only) plus non-bar-delimited transposed motifs & fugue subjects.
 */
export function analyzeScoreStructure(score: ParsedScore): ScoreStructureReport {
  const totalMeasures = score.measures.length;
  if (totalMeasures === 0) {
    return {
      totalMeasures: 0,
      uniqueMeasures: 0,
      repeatSavingsPercent: 0,
      rhSavingsPercent: 0,
      lhSavingsPercent: 0,
      patterns: [],
      measureTags: {},
      topLeverageHint: null,
    };
  }

  const bothRes = findMeasurePatterns(score, 'both');
  const rhRes = findMeasurePatterns(score, 'RH');
  const lhRes = findMeasurePatterns(score, 'LH');

  // Filter out RH / LH patterns that are identical to an already-discovered Both-Hands pattern
  const matchesBothGroup = (g: RawSpanGroup): boolean =>
    bothRes.groups.some((bg) => {
      if (bg.length < g.length) return false;
      return g.startIndices.every((st) =>
        bg.startIndices.some((bst) => st >= bst && st + g.length <= bst + bg.length),
      );
    });

  const uniqueRhGroups = rhRes.groups.filter((g) => !matchesBothGroup(g));
  const uniqueLhGroups = lhRes.groups.filter((g) => !matchesBothGroup(g));

  const patterns: RecurringPattern[] = [];
  const measureTags: Record<number, MeasureSectionTag> = {};

  // Format Both-Hands sections as A, B, C, ...
  const sortedBoth = [...bothRes.groups].sort(
    (a, b) => a.startIndices[0] - b.startIndices[0] || b.length - a.length,
  );
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

  sortedBoth.slice(0, 10).forEach((g, idx) => {
    const tag = LETTERS[idx] ?? `S${idx + 1}`;
    const color = SECTION_COLORS[idx % SECTION_COLORS.length];
    const occurrences: PatternOccurrence[] = g.startIndices.map((st, oi) => {
      const startM = score.measures[st]?.number ?? st + 1;
      const endM =
        score.measures[Math.min(totalMeasures - 1, st + g.length - 1)]?.number ??
        startM + g.length - 1;
      return {
        startMeasure: startM,
        endMeasure: endM,
        hand: 'both',
        similarity: g.sims[oi] ?? 1,
        transposeSemitones: 0,
      };
    });

    const first = occurrences[0];
    const carryoverMeasures = (occurrences.length - 1) * g.length;
    const totalUnlocked = occurrences.length * g.length;
    const patternId = `both_${tag}`;

    patterns.push({
      id: patternId,
      tag,
      title: `Section ${tag}`,
      scope: 'both',
      kind: g.isExact ? 'exact' : 'near',
      color,
      measureSpan: g.length,
      beatSpan: g.length * (score.measures[g.startIndices[0]]?.durationBeats ?? 4),
      occurrences,
      carryoverMeasures,
      summary: `Learn ${g.length === 1 ? `m.${first.startMeasure}` : `mm.${first.startMeasure}–${first.endMeasure}`} → unlocks ${totalUnlocked} bars (${occurrences.length}× ${g.isExact ? 'exact' : 'near-exact'})`,
    });

    // Populate primary section badges for the timeline & heatmap
    occurrences.forEach((occ, oi) => {
      for (let mNum = occ.startMeasure; mNum <= occ.endMeasure; mNum++) {
        if (!measureTags[mNum]) {
          measureTags[mNum] = {
            tag,
            color,
            patternId,
            isFirstOccurrence: oi === 0,
          };
        }
      }
    });
  });

  // Add hand-specific RH and LH carryover patterns
  const appendHandGroups = (groups: RawSpanGroup[], hand: 'RH' | 'LH') => {
    const sorted = [...groups].sort(
      (a, b) =>
        (b.startIndices.length - 1) * b.length - (a.startIndices.length - 1) * a.length ||
        a.startIndices[0] - b.startIndices[0],
    );
    sorted.slice(0, 6).forEach((g, idx) => {
      const tag = `${hand}-${idx + 1}`;
      const color = hand === 'RH' ? '#38bdf8' : '#a78bfa';
      const occurrences: PatternOccurrence[] = g.startIndices.map((st, oi) => {
        const startM = score.measures[st]?.number ?? st + 1;
        const endM =
          score.measures[Math.min(totalMeasures - 1, st + g.length - 1)]?.number ??
          startM + g.length - 1;
        return {
          startMeasure: startM,
          endMeasure: endM,
          hand,
          similarity: g.sims[oi] ?? 1,
          transposeSemitones: 0,
        };
      });

      const first = occurrences[0];
      const carryoverMeasures = (occurrences.length - 1) * g.length;

      patterns.push({
        id: `${hand.toLowerCase()}_${idx + 1}`,
        tag,
        title: `${hand} Pattern ${idx + 1}`,
        scope: hand,
        kind: g.isExact ? 'exact' : 'near',
        color,
        measureSpan: g.length,
        beatSpan: g.length * (score.measures[g.startIndices[0]]?.durationBeats ?? 4),
        occurrences,
        carryoverMeasures,
        summary: `${hand} repeats ${
          g.length === 1 ? `m.${first.startMeasure}` : `mm.${first.startMeasure}–${first.endMeasure}`
        } ${occurrences.length}× (${g.isExact ? 'exact' : 'near-exact'}) while the other hand varies`,
      });
    });
  };

  appendHandGroups(uniqueRhGroups, 'RH');
  appendHandGroups(uniqueLhGroups, 'LH');

  // Pass 2: Non-bar-delimited & transposed motifs / fugue subjects (skip exact-pitch runs already captured in bar groups)
  const motifs = findTransposedMotifs(score, [
    ...bothRes.groups,
    ...rhRes.groups,
    ...lhRes.groups,
  ]);
  patterns.push(...motifs);

  // Compute savings metrics
  const repeatedBothCount = bothRes.repeatedMeasureIndices.size;
  const uniqueMeasures = Math.max(1, totalMeasures - repeatedBothCount);
  const repeatSavingsPercent = Math.round((repeatedBothCount / totalMeasures) * 100);
  const rhSavingsPercent = Math.round((rhRes.repeatedMeasureIndices.size / totalMeasures) * 100);
  const lhSavingsPercent = Math.round((lhRes.repeatedMeasureIndices.size / totalMeasures) * 100);

  // Compute motivating top-leverage recommendation
  let topLeverageHint: string | null = null;
  const bestSection = [...patterns]
    .filter((p) => p.scope === 'both')
    .sort((a, b) => b.carryoverMeasures - a.carryoverMeasures)[0];
  const bestHand = [...patterns]
    .filter((p) => p.scope === 'LH' || p.scope === 'RH')
    .sort((a, b) => b.carryoverMeasures - a.carryoverMeasures)[0];
  const bestMotif = patterns.find((p) => p.scope === 'motif');

  if (bestSection && bestSection.carryoverMeasures >= 2) {
    const f = bestSection.occurrences[0];
    const spanLabel =
      f.startMeasure === f.endMeasure ? `m.${f.startMeasure}` : `mm.${f.startMeasure}–${f.endMeasure}`;
    const totalBars = bestSection.occurrences.length * bestSection.measureSpan;
    const pct = Math.round((totalBars / totalMeasures) * 100);
    const barPhrase =
      bestSection.measureSpan === 1
        ? 'that 1 bar'
        : `those ${bestSection.measureSpan} bars`;
    topLeverageHint = `Start with ${bestSection.title} (${spanLabel}) — learning ${barPhrase} unlocks ${totalBars} bars (${pct}% of the piece).`;
  } else if (bestHand && bestHand.carryoverMeasures >= 3) {
    const f = bestHand.occurrences[0];
    const spanLabel =
      f.startMeasure === f.endMeasure ? `m.${f.startMeasure}` : `mm.${f.startMeasure}–${f.endMeasure}`;
    topLeverageHint = `High-leverage ${bestHand.scope}: ${spanLabel} repeats ${bestHand.occurrences.length}× across the piece while the other hand changes.`;
  } else if (bestMotif) {
    topLeverageHint = `${bestMotif.title} recurs ${bestMotif.occurrences.length}× (${bestMotif.summary}).`;
  }

  return {
    totalMeasures,
    uniqueMeasures,
    repeatSavingsPercent,
    rhSavingsPercent,
    lhSavingsPercent,
    patterns,
    measureTags,
    topLeverageHint,
  };
}
