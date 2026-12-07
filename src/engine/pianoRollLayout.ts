import { Hand, HandFilter, MeasureInfo, NoteEvent } from '../types/music';

export interface BeatXAnchor {
  beat: number;
  x: number;
}

export interface MeasureRollGeometry {
  measureNumber: number;
  startBeat: number;
  durationBeats: number;
  barStartX: number;
  noteStartX: number;
  barEndX: number;
  anchors: BeatXAnchor[];
}

export interface PianoRollBar {
  noteId: string;
  midi: number;
  pitchName: string;
  hand: Hand;
  voiceIndex: number;
  measureNumber: number;
  beatInMeasure: number;
  durationBeats: number;
  finger?: string;
  startX: number;
  endX: number;
  /** True when the note started in an earlier system and ties across the system break */
  clippedLeft: boolean;
  /** True when the note continues past this system into the next system */
  clippedRight: boolean;
}

export interface PitchRangeLayout {
  minMidi: number;
  maxMidi: number;
  semitoneCount: number;
  rowHeight: number;
  totalHeight: number;
}

export const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);

export function isBlackKeyMidi(midi: number): boolean {
  return BLACK_KEY_PCS.has(((midi % 12) + 12) % 12);
}

/**
 * Piecewise-linear mapping from a beat offset inside a measure (`0 .. durationBeats`)
 * to an exact SVG X coordinate, anchored on every engraved notehead/rest in that measure.
 * Guarantees monotonic X even under non-linear musical spacing (dense 16ths vs whole notes).
 */
export function interpolateBeatToX(
  beatInMeasure: number,
  durationBeats: number,
  anchors: BeatXAnchor[],
  noteStartX: number,
  barEndX: number,
): number {
  const safeDur = Math.max(0.25, durationBeats);
  const clampedBeat = Math.max(0, Math.min(safeDur, beatInMeasure));
  const safeStart = Math.min(noteStartX, barEndX - 4);
  const safeEnd = Math.max(safeStart + 4, barEndX);

  // Deduplicate and sort anchors by beat, enforcing monotonic non-decreasing X
  const sorted = [...anchors]
    .filter((a) => Number.isFinite(a.beat) && Number.isFinite(a.x))
    .sort((a, b) => a.beat - b.beat);

  const knots: BeatXAnchor[] = [];
  for (const a of sorted) {
    const b = Math.max(0, Math.min(safeDur, a.beat));
    const prev = knots[knots.length - 1];
    if (prev && Math.abs(b - prev.beat) < 1e-3) {
      // Average anchors at the same beat
      prev.x = (prev.x + a.x) / 2;
    } else {
      const monotonicX = prev ? Math.max(prev.x, a.x) : a.x;
      knots.push({ beat: b, x: monotonicX });
    }
  }

  if (knots.length === 0) {
    return safeStart + (clampedBeat / safeDur) * (safeEnd - safeStart);
  }

  // Ensure beat 0 and beat durationBeats boundary knots exist
  if (knots[0].beat > 1e-3) {
    knots.unshift({ beat: 0, x: Math.min(safeStart, knots[0].x) });
  }
  const last = knots[knots.length - 1];
  if (last.beat < safeDur - 1e-3) {
    knots.push({ beat: safeDur, x: Math.max(safeEnd, last.x + 6) });
  }

  // Exact boundary checks
  if (clampedBeat <= knots[0].beat + 1e-6) return knots[0].x;
  const endKnot = knots[knots.length - 1];
  if (clampedBeat >= endKnot.beat - 1e-6) return endKnot.x;

  // Piecewise linear interpolation between surrounding knots
  for (let i = 0; i < knots.length - 1; i++) {
    const k0 = knots[i];
    const k1 = knots[i + 1];
    if (clampedBeat >= k0.beat - 1e-6 && clampedBeat <= k1.beat + 1e-6) {
      const span = k1.beat - k0.beat;
      if (span <= 1e-6) return k0.x;
      const frac = (clampedBeat - k0.beat) / span;
      return k0.x + frac * (k1.x - k0.x);
    }
  }

  return endKnot.x;
}

/**
 * Maps an absolute beat (quarter-note offset from start of piece) to an SVG X coordinate
 * inside a system made of contiguous rendered measures.
 */
export function systemBeatToX(
  absBeat: number,
  systemMeasures: MeasureRollGeometry[],
): number | null {
  if (systemMeasures.length === 0) return null;

  const first = systemMeasures[0];
  const last = systemMeasures[systemMeasures.length - 1];
  const sysStartBeat = first.startBeat;
  const sysEndBeat = last.startBeat + last.durationBeats;

  if (absBeat <= sysStartBeat + 1e-4) {
    return interpolateBeatToX(
      0,
      first.durationBeats,
      first.anchors,
      first.noteStartX,
      first.barEndX,
    );
  }
  if (absBeat >= sysEndBeat - 1e-4) {
    return last.barEndX;
  }

  for (const m of systemMeasures) {
    const mEnd = m.startBeat + m.durationBeats;
    if (absBeat >= m.startBeat - 1e-4 && absBeat <= mEnd + 1e-4) {
      const relBeat = Math.max(0, Math.min(m.durationBeats, absBeat - m.startBeat));
      if (relBeat >= m.durationBeats - 1e-4) {
        return m.barEndX;
      }
      return interpolateBeatToX(
        relBeat,
        m.durationBeats,
        m.anchors,
        m.noteStartX,
        m.barEndX,
      );
    }
  }

  return null;
}

/**
 * Projects sounding NoteEvents onto a single engraved grand-staff system,
 * clipping tied/sustained notes cleanly across system breaks while keeping
 * cross-barline holds within the same system as one continuous horizontal bar.
 */
export function buildSystemRollBars(
  systemMeasures: MeasureRollGeometry[],
  notes: NoteEvent[],
  gridLeftX: number,
  systemRightX: number,
  includeAutoFingering: boolean,
): PianoRollBar[] {
  if (systemMeasures.length === 0) return [];

  const sortedMeasures = [...systemMeasures].sort((a, b) => a.startBeat - b.startBeat);
  const sysStartBeat = sortedMeasures[0].startBeat;
  const lastM = sortedMeasures[sortedMeasures.length - 1];
  const sysEndBeat = lastM.startBeat + lastM.durationBeats;

  const bars: PianoRollBar[] = [];

  for (const n of notes) {
    if (n.isTiedContinuation) continue;
    const noteStart = n.startBeat;
    const noteEnd = n.startBeat + Math.max(0.05, n.soundingDurationBeats);

    // Overlap check against this system's beat span
    if (noteEnd <= sysStartBeat + 1e-4 || noteStart >= sysEndBeat - 1e-4) continue;

    const clippedLeft = noteStart < sysStartBeat - 1e-4;
    const clippedRight = noteEnd > sysEndBeat + 1e-4;

    const rawStartX = clippedLeft
      ? gridLeftX
      : (systemBeatToX(noteStart, sortedMeasures) ?? gridLeftX);
    const rawEndX = clippedRight
      ? systemRightX
      : (systemBeatToX(noteEnd, sortedMeasures) ?? systemRightX);

    // Align note onset with the left edge of the notehead directly above (~3.5 SVG px left of center)
    const startX = clippedLeft ? gridLeftX : Math.max(gridLeftX, rawStartX - 3.5);
    const endsOnBarline = sortedMeasures.some((m) => Math.abs(rawEndX - m.barEndX) < 0.6);
    // Keep a crisp visual separation before the next note (or right inside the barline)
    const endTrim = endsOnBarline ? 2.0 : 5.0;
    const visualEndX = clippedRight
      ? systemRightX
      : Math.min(systemRightX - 1, rawEndX - endTrim);
    const endX = Math.max(startX + 4.5, Math.min(systemRightX, visualEndX));

    const finger = n.fingering ?? (includeAutoFingering ? n.autoFingering : undefined);

    bars.push({
      noteId: n.id,
      midi: n.midi,
      pitchName: n.pitchName,
      hand: n.hand,
      voiceIndex: n.voiceIndex,
      measureNumber: n.measureNumber,
      beatInMeasure: n.beatInMeasure,
      durationBeats: n.soundingDurationBeats,
      finger,
      startX,
      endX,
      clippedLeft,
      clippedRight,
    });
  }

  return bars;
}

/**
 * Computes the target Piano Roll height (in SVG coordinate units, where 10 SVG units = 1 OSMD unit
 * and 1 SVG unit = `zoom` CSS pixels) to cleanly fill the visible space between one grand-staff
 * row and the bottom keyboard section inside `.sheet-stage` without vertical clipping.
 */
export function computeTargetPianoRollHeightSvg(
  stageHeightPx: number,
  zoom: number,
  handFilter: HandFilter,
): number {
  const safeZoom = Math.max(0.5, zoom);
  // Subtract `.sheet-viewer-shell` vertical padding (~26px) so a single row fits with zero overflow
  const innerStagePx = Math.max(200, stageHeightPx - 26);
  const stageHeightSvg = innerStagePx / safeZoom;
  // Grand staff (~150) + page/chord top headroom (~66) + bass clearance (~24) vs single staff (~148)
  const reservedStaffSvg = handFilter === 'both' ? 240 : 148;
  const available = stageHeightSvg - reservedStaffSvg - 12;
  return Math.round(Math.max(120, Math.min(520, available)));
}

export interface ConstantSystemPitchWindow {
  minMidi: number;
  maxMidi: number;
  semitoneCount: number;
  rowHeight: number;
  totalHeight: number;
}

/**
 * Computes a **strictly constant** key height (`rowHeight`) and Piano Roll height (`totalHeight`)
 * across every system (row) of a piece for the current display size.
 * - Narrow-range rows show extra unused keyboard keys above and below instead of stretching keys huge.
 * - Whenever the whole piece fits comfortably at `>= minComfortableKeyHeight`, every row shares the
 *   exact same keyboard pitch range so Middle C stays at the exact same vertical position on every row.
 */
export function computeConstantPieceRollLayout(
  systemBarGroups: PianoRollBar[][],
  targetRollHeightSvg: number,
  maxKeyHeightSvg = 11.5,
  minComfortableKeyHeightSvg = 6.5,
): ConstantSystemPitchWindow[] {
  const totalHeight = Math.max(100, Math.round(targetRollHeightSvg));
  const minSemitonesToFill = Math.max(18, Math.ceil(totalHeight / Math.max(4, maxKeyHeightSvg)));

  let pieceLo = Infinity;
  let pieceHi = -Infinity;
  let maxSysSpan = 0;

  const sysBounds = systemBarGroups.map((bars) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of bars) {
      if (b.midi < lo) lo = b.midi;
      if (b.midi > hi) hi = b.midi;
    }
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      pieceLo = Math.min(pieceLo, lo);
      pieceHi = Math.max(pieceHi, hi);
      maxSysSpan = Math.max(maxSysSpan, hi - lo + 1);
      return { lo, hi };
    }
    return null;
  });

  if (!Number.isFinite(pieceLo) || !Number.isFinite(pieceHi)) {
    pieceLo = 54;
    pieceHi = 68;
    maxSysSpan = 15;
  }

  const paddedPieceLo = Math.max(21, pieceLo - 1);
  const paddedPieceHi = Math.min(108, pieceHi + 1);
  const pieceSpan = paddedPieceHi - paddedPieceLo + 1;
  const paddedMaxSysSpan = Math.min(88, maxSysSpan + 2);

  // Can the whole piece fit comfortably inside a single shared keyboard window across all rows?
  const maxComfortableSemitones = Math.max(
    minSemitonesToFill,
    Math.floor(totalHeight / Math.max(3, minComfortableKeyHeightSvg)),
  );
  const useSharedPieceWindow = pieceSpan <= maxComfortableSemitones;

  const semitoneCount = Math.min(
    88,
    useSharedPieceWindow
      ? Math.max(minSemitonesToFill, pieceSpan)
      : Math.max(minSemitonesToFill, paddedMaxSysSpan),
  );
  const rowHeight = totalHeight / semitoneCount;

  const centerWindow = (lo: number, hi: number): { minMidi: number; maxMidi: number } => {
    const span = hi - lo + 1;
    const extra = Math.max(0, semitoneCount - span);
    let minMidi = lo - Math.floor(extra / 2);
    let maxMidi = minMidi + semitoneCount - 1;
    if (minMidi < 21) {
      minMidi = 21;
      maxMidi = Math.min(108, minMidi + semitoneCount - 1);
    }
    if (maxMidi > 108) {
      maxMidi = 108;
      minMidi = Math.max(21, maxMidi - semitoneCount + 1);
    }
    return { minMidi, maxMidi };
  };

  const sharedWin = centerWindow(paddedPieceLo, paddedPieceHi);

  return sysBounds.map((b) => {
    if (useSharedPieceWindow || !b) {
      return {
        minMidi: sharedWin.minMidi,
        maxMidi: sharedWin.maxMidi,
        semitoneCount,
        rowHeight,
        totalHeight,
      };
    }
    const win = centerWindow(Math.max(21, b.lo - 1), Math.min(108, b.hi + 1));
    return {
      minMidi: win.minMidi,
      maxMidi: win.maxMidi,
      semitoneCount,
      rowHeight,
      totalHeight,
    };
  });
}

/**
 * Computes a clean, readable vertical pitch range and adaptive row height
 * for a system's piano roll (clamped to fit cleanly inside the under-system gap).
 * When `fillAvailable` is true, expands keys up to `maxRowHeight` SVG px/semitone
 * so the piano roll fills as much of the viewport space below the staff as possible.
 */
export function computePitchRange(
  bars: PianoRollBar[],
  minHeight = 86,
  maxHeight = 122,
  minSemitones = 14,
  fillAvailable = false,
  maxRowHeight = 22,
): PitchRangeLayout {
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    if (b.midi < lo) lo = b.midi;
    if (b.midi > hi) hi = b.midi;
  }

  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 54;
    hi = 68;
  }

  // Pad 1 semitone below lowest and above highest note
  let minMidi = Math.max(21, lo - 1);
  let maxMidi = Math.min(108, hi + 1);

  // Ensure at least `minSemitones` rows so narrow passages don't look overly chunky
  const curSpan = maxMidi - minMidi + 1;
  if (curSpan < minSemitones) {
    const missing = minSemitones - curSpan;
    const addBelow = Math.floor(missing / 2);
    const addAbove = missing - addBelow;
    minMidi = Math.max(21, minMidi - addBelow);
    maxMidi = Math.min(108, maxMidi + addAbove);
  }

  const semitoneCount = Math.max(1, maxMidi - minMidi + 1);

  const idealHeight = fillAvailable
    ? Math.min(maxHeight, semitoneCount * maxRowHeight)
    : semitoneCount * 5.2;
  const totalHeight = Math.max(minHeight, Math.min(maxHeight, Math.round(idealHeight)));
  const rowHeight = totalHeight / semitoneCount;

  return {
    minMidi,
    maxMidi,
    semitoneCount,
    rowHeight,
    totalHeight,
  };
}

/**
 * Helper to look up MeasureInfo by 1-based measure number.
 */
export function indexMeasuresByNumber(measures: MeasureInfo[]): Map<number, MeasureInfo> {
  const map = new Map<number, MeasureInfo>();
  for (const m of measures) {
    map.set(m.number, m);
  }
  return map;
}
