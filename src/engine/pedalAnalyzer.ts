import { ChordSpan } from './chordAnalyzer';
import { MeasureInfo, PedalSegmentStatus, RecordedPedalEvent } from '../types/music';

export interface PedalSegment {
  startBeat: number;
  endBeat: number;
  status: PedalSegmentStatus;
  chordLabel?: string;
}

export interface PedalChordMarker {
  beat: number;
  label: string;
  outcome: 'clean' | 'mud' | 'dry' | 'unpedaled';
}

export interface PedalAnalysisResult {
  segments: PedalSegment[];
  chordMarkers: PedalChordMarker[];
  clarityScore: number; // 0..100
  cleanChanges: number;
  muddyChanges: number;
  dryGaps: number;
  tip: string;
}

interface AbsChordChange {
  beat: number;
  label: string;
  key: string; // rootPc:quality
}

/**
 * Evaluates a player's `CC64` sustain pedal timeline against harmonic chord changes
 * within `[loopStartBeat, loopEndBeat]`:
 * - Clean Syncopated (green): pedal lifts & re-depresses within [-0.15, +0.45] beats of a chord change
 * - Harmonic Mud (red): pedal remains continuously down across a distinct chord change (> 0.5 beats past change)
 * - Dry Gap (amber): pedal releases > 0.45 beats early leaving an audible gap before the next harmony
 */
export function evaluatePedalTimeline(
  events: RecordedPedalEvent[],
  chordSpans: ChordSpan[],
  measures: MeasureInfo[],
  loopStartBeat: number,
  loopEndBeat: number,
): PedalAnalysisResult {
  const measureStartByNum = new Map<number, number>();
  for (const m of measures) measureStartByNum.set(m.number, m.startBeat);

  // Extract distinct chord changes inside the active loop
  const chordChanges: AbsChordChange[] = [];
  const sortedSpans = chordSpans
    .map((sp) => {
      const mStart = measureStartByNum.get(sp.measureNumber);
      if (mStart === undefined) return null;
      const absBeat = mStart + sp.startBeatInMeasure;
      return { absBeat, sp };
    })
    .filter((x): x is { absBeat: number; sp: ChordSpan } => x !== null)
    .filter((x) => x.absBeat >= loopStartBeat - 0.01 && x.absBeat < loopEndBeat - 0.01)
    .sort((a, b) => a.absBeat - b.absBeat);

  let prevChordKey: string | null = null;
  for (const { absBeat, sp } of sortedSpans) {
    const key = `${sp.rootPc}:${sp.quality}`;
    if (key !== prevChordKey) {
      chordChanges.push({ beat: absBeat, label: sp.label, key });
      prevChordKey = key;
    }
  }

  // Build raw pedal-down intervals [downBeat, upBeat]
  const sortedEvs = events
    .filter((e) => e.beat >= loopStartBeat - 0.5 && e.beat <= loopEndBeat + 0.5)
    .sort((a, b) => a.beat - b.beat);

  const downIntervals: Array<{ start: number; end: number }> = [];
  let curDown: number | null = null;
  for (const ev of sortedEvs) {
    const b = Math.max(loopStartBeat, Math.min(loopEndBeat, ev.beat));
    if (ev.down) {
      if (curDown === null) curDown = b;
    } else if (curDown !== null) {
      if (b > curDown + 0.01) downIntervals.push({ start: curDown, end: b });
      curDown = null;
    }
  }
  if (curDown !== null && loopEndBeat > curDown + 0.01) {
    downIntervals.push({ start: curDown, end: loopEndBeat });
  }

  const pedalUpEvents = sortedEvs.filter((e) => !e.down).map((e) => e.beat);
  const isDownAt = (beat: number): boolean =>
    downIntervals.some((iv) => beat >= iv.start - 0.01 && beat <= iv.end + 0.01);

  let cleanChanges = 0;
  let muddyChanges = 0;
  let dryGaps = 0;
  const chordMarkers: PedalChordMarker[] = [];
  const mudZones: Array<{ start: number; end: number }> = [];
  const dryZones: Array<{ start: number; end: number }> = [];

  for (let i = 0; i < chordChanges.length; i++) {
    const ch = chordChanges[i];
    if (i === 0) {
      chordMarkers.push({
        beat: ch.beat,
        label: ch.label,
        outcome: isDownAt(ch.beat + 0.25) ? 'clean' : 'unpedaled',
      });
      continue;
    }

    // Check if there was any pedal usage in the preceding harmony
    const prevCh = chordChanges[i - 1];
    const usedPedalBefore = downIntervals.some(
      (iv) => iv.end > prevCh.beat + 0.05 && iv.start < ch.beat - 0.05,
    );
    const usedPedalAfter = downIntervals.some(
      (iv) => iv.start < ch.beat + 0.65 && iv.end > ch.beat + 0.15,
    );

    if (!usedPedalBefore && !usedPedalAfter) {
      chordMarkers.push({ beat: ch.beat, label: ch.label, outcome: 'unpedaled' });
      continue;
    }

    // Did a single pedal-down interval stay held continuously across the chord change by > 0.5 beats?
    const bridgingMud = downIntervals.find(
      (iv) => iv.start < ch.beat - 0.15 && iv.end > ch.beat + 0.5,
    );
    if (bridgingMud) {
      muddyChanges++;
      chordMarkers.push({ beat: ch.beat, label: ch.label, outcome: 'mud' });
      mudZones.push({ start: ch.beat, end: Math.min(bridgingMud.end, ch.beat + 1.5) });
      continue;
    }

    // Did the pedal lift cleanly right around the harmony change [-0.15 .. +0.45]?
    const cleanLift = pedalUpEvents.some((u) => u >= ch.beat - 0.15 && u <= ch.beat + 0.45);
    if (cleanLift) {
      cleanChanges++;
      chordMarkers.push({ beat: ch.beat, label: ch.label, outcome: 'clean' });
      continue;
    }

    // Otherwise if pedal lifted > 0.45 beats before the new harmony, flag a dry gap
    const earlyLift = pedalUpEvents
      .filter((u) => u > prevCh.beat && u < ch.beat - 0.45)
      .sort((a, b) => b - a)[0];
    if (earlyLift !== undefined) {
      dryGaps++;
      chordMarkers.push({ beat: ch.beat, label: ch.label, outcome: 'dry' });
      dryZones.push({ start: earlyLift, end: ch.beat });
    } else {
      cleanChanges++;
      chordMarkers.push({ beat: ch.beat, label: ch.label, outcome: 'clean' });
    }
  }

  // Convert down intervals + mud/dry zones into non-overlapping visual segments
  const cutPoints = new Set<number>([loopStartBeat, loopEndBeat]);
  for (const iv of downIntervals) {
    cutPoints.add(iv.start);
    cutPoints.add(iv.end);
  }
  for (const z of mudZones) {
    cutPoints.add(z.start);
    cutPoints.add(z.end);
  }
  for (const z of dryZones) {
    cutPoints.add(z.start);
    cutPoints.add(z.end);
  }
  const sortedCuts = Array.from(cutPoints).sort((a, b) => a - b);

  const segments: PedalSegment[] = [];
  for (let i = 0; i < sortedCuts.length - 1; i++) {
    const s = sortedCuts[i];
    const e = sortedCuts[i + 1];
    if (e - s < 0.02) continue;
    const mid = (s + e) / 2;
    let status: PedalSegmentStatus = 'pedal_up';
    if (mudZones.some((z) => mid >= z.start && mid <= z.end)) {
      status = 'harmonic_mud';
    } else if (isDownAt(mid)) {
      status = 'clean_syncopated';
    } else if (dryZones.some((z) => mid >= z.start && mid <= z.end)) {
      status = 'dry_gap';
    }
    const prevSeg = segments[segments.length - 1];
    if (prevSeg && prevSeg.status === status && Math.abs(prevSeg.endBeat - s) < 0.02) {
      prevSeg.endBeat = e;
    } else {
      segments.push({ startBeat: s, endBeat: e, status });
    }
  }

  const evaluated = cleanChanges + muddyChanges + dryGaps;
  const clarityScore =
    evaluated === 0
      ? downIntervals.length > 0
        ? 100
        : 0
      : Math.round(((cleanChanges + dryGaps * 0.55) / evaluated) * 100);

  let tip = 'Press your sustain pedal (CC64) during Rhythm mode to score syncopated chord lifts.';
  if (evaluated > 0) {
    if (muddyChanges > 0) {
      tip = `${muddyChanges} blurred harmony change${muddyChanges > 1 ? 's' : ''} — lift & re-press right AFTER the new chord strikes.`;
    } else if (dryGaps > 0) {
      tip = `${dryGaps} early pedal lift${dryGaps > 1 ? 's' : ''} — hold the damper until the next harmony lands, then change.`;
    } else {
      tip = `Crisp syncopated pedaling across ${cleanChanges} chord change${cleanChanges > 1 ? 's' : ''}!`;
    }
  } else if (downIntervals.length > 0) {
    tip = 'Clean pedal sustain detected.';
  }

  return {
    segments,
    chordMarkers,
    clarityScore,
    cleanChanges,
    muddyChanges,
    dryGaps,
    tip,
  };
}
