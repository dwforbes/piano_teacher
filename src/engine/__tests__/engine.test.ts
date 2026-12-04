import { describe, expect, it } from 'vitest';
import { buildKeySignatureInfo, midiToPitchName, pitchToMidi } from '../musicXmlParser';
import { assignAutoFingerings } from '../fingeringSolver';
import { analyzeDifficulty } from '../difficultyAnalyzer';
import {
  getDefaultAlesisQx61Bindings,
  isNoteBoundToAction,
  matchMidiActions,
} from '../midiBindings';
import { TempoMap } from '../tempoMap';
import {
  RhythmScoringSession,
  buildWaitModeSummary,
  getTimingWindow,
} from '../scoringEngine';
import { NoteEvent } from '../../types/music';

function makeNote(overrides: Partial<NoteEvent> = {}): NoteEvent {
  return {
    id: overrides.id ?? 'n_1',
    measureIndex: overrides.measureIndex ?? 0,
    measureNumber: overrides.measureNumber ?? 1,
    beatInMeasure: overrides.beatInMeasure ?? 0,
    startBeat: overrides.startBeat ?? 0,
    durationBeats: overrides.durationBeats ?? 1,
    soundingDurationBeats: overrides.soundingDurationBeats ?? 1,
    midi: overrides.midi ?? 60,
    pitchName: overrides.pitchName ?? 'C4',
    hand: overrides.hand ?? 'RH',
    staff: overrides.staff ?? 1,
    partIndex: overrides.partIndex ?? 0,
    voiceKey: overrides.voiceKey ?? 's1:v1',
    voiceIndex: overrides.voiceIndex ?? 1,
    isTiedContinuation: overrides.isTiedContinuation ?? false,
  };
}

describe('pitch & MIDI conversions', () => {
  it('converts standard pitches to MIDI correctly', () => {
    expect(pitchToMidi('C', 0, 4)).toBe(60); // Middle C
    expect(pitchToMidi('A', 0, 4)).toBe(69); // A440
    expect(pitchToMidi('E', -1, 4)).toBe(63); // Eb4 (Ricercar a 6 second note)
    expect(pitchToMidi('C', 0, 2)).toBe(36); // QX61 lowest key
    expect(pitchToMidi('C', 0, 7)).toBe(96); // QX61 highest key
  });

  it('converts MIDI back to pitch names', () => {
    expect(midiToPitchName(36)).toBe('C2');
    expect(midiToPitchName(60)).toBe('C4');
    expect(midiToPitchName(63)).toBe('Eb4');
    expect(midiToPitchName(96)).toBe('C7');
  });

  it('derives key signature names and default note modifications accurately', () => {
    const cMinor = buildKeySignatureInfo(-3, null, 'Ricercar a 6', [60, 36]);
    expect(cMinor.label).toBe('C minor (3♭)');
    expect(cMinor.modifications.map((m) => m.altered)).toEqual(['B♭', 'E♭', 'A♭']);

    const dMajor = buildKeySignatureInfo(2, null, 'Canon in D', [50, 38]);
    expect(dMajor.label).toBe('D major (2♯)');
    expect(dMajor.modifications.map((m) => m.altered)).toEqual(['F♯', 'C♯']);

    const csMinor = buildKeySignatureInfo(4, null, 'Moonlight Sonata', [37, 47]);
    expect(csMinor.label).toBe('C♯ minor (4♯)');
    expect(csMinor.modifications.map((m) => m.altered)).toEqual(['F♯', 'C♯', 'G♯', 'D♯']);

    const cMajor = buildKeySignatureInfo(0, null, 'Prelude in C Major');
    expect(cMajor.label).toBe('C major (no ♯/♭)');
    expect(cMajor.modifications).toEqual([]);
  });
});

describe('RhythmScoringSession', () => {
  it('scores perfect hits at 100%', () => {
    const notes = [
      makeNote({ id: 'n1', midi: 60, startBeat: 0, measureNumber: 1 }),
      makeNote({ id: 'n2', midi: 63, startBeat: 2, measureNumber: 1 }),
    ];
    // 60 BPM => 1000ms per beat
    const session = new RhythmScoringSession({
      notes,
      loopStartBeat: 0,
      bpm: 60,
      tempoPercent: 100,
      startMeasure: 1,
      endMeasure: 1,
    });

    const fb1 = session.recordNoteOn(60, 12);
    const fb2 = session.recordNoteOn(63, 1990);
    expect(fb1?.status).toBe('hit');
    expect(fb2?.status).toBe('hit');

    const summary = session.finalize(90);
    expect(summary.pitchAccuracy).toBe(100);
    expect(summary.timingScore).toBe(100);
    expect(summary.overallScore).toBe(100);
    expect(summary.passed).toBe(true);
    expect(summary.wrongNoteCount).toBe(0);
  });

  it('detects early, late, missed, and wrong notes', () => {
    const notes = [
      makeNote({ id: 'n1', midi: 60, startBeat: 0, measureNumber: 1 }),
      makeNote({ id: 'n2', midi: 67, startBeat: 1, measureNumber: 1 }),
      makeNote({ id: 'n3', midi: 68, startBeat: 2, measureNumber: 2 }),
    ];
    const win = getTimingWindow(100);
    const session = new RhythmScoringSession({
      notes,
      loopStartBeat: 0,
      bpm: 60,
      tempoPercent: 100,
      startMeasure: 1,
      endMeasure: 2,
    });

    // Late hit on n1
    const fb1 = session.recordNoteOn(60, win.perfectMs + 40);
    expect(fb1?.status).toBe('late');

    // Wrong note
    const wrong = session.recordNoteOn(61, 500);
    expect(wrong).toBeNull();

    // Early hit on n2
    const fb2 = session.recordNoteOn(67, 1000 - (win.perfectMs + 35));
    expect(fb2?.status).toBe('early');

    // n3 is missed
    const missed = session.collectNewlyMissed(2000 + win.maxWindowMs + 20);
    expect(missed).toHaveLength(1);
    expect(missed[0].midi).toBe(68);

    const summary = session.finalize(90);
    expect(summary.hitCount).toBe(2);
    expect(summary.missedCount).toBe(1);
    expect(summary.wrongNoteCount).toBe(1);
    expect(summary.passed).toBe(false);
    expect(summary.measureScores[2]).toBe(0);
  });
});

describe('buildWaitModeSummary', () => {
  it('computes accuracy with wrong note penalties cleanly', () => {
    const summary = buildWaitModeSummary({
      startMeasure: 1,
      endMeasure: 2,
      tempoPercent: 60,
      bpm: 43,
      expectedCount: 10,
      wrongNoteCount: 0,
      measureExpectedCounts: { 1: 5, 2: 5 },
      measureWrongCounts: {},
    });
    expect(summary.overallScore).toBe(100);
    expect(summary.passed).toBe(true);

    const withMistakes = buildWaitModeSummary({
      startMeasure: 1,
      endMeasure: 2,
      tempoPercent: 60,
      bpm: 43,
      expectedCount: 8,
      wrongNoteCount: 2,
      measureExpectedCounts: { 1: 4, 2: 4 },
      measureWrongCounts: { 2: 2 },
    });
    expect(withMistakes.pitchAccuracy).toBe(80);
    expect(withMistakes.passed).toBe(false);
    expect(withMistakes.measureScores[1]).toBe(100);
    expect(withMistakes.measureScores[2]).toBe(67);
  });
});

describe('assignAutoFingerings', () => {
  it('assigns natural 1-2-3-4-5 fingering to a C major 5-finger RH phrase', () => {
    const midis = [60, 62, 64, 65, 67]; // C4 D4 E4 F4 G4
    const notes = midis.map((midi, i) =>
      makeNote({ id: `rh_${i}`, midi, startBeat: i, durationBeats: 1, hand: 'RH' }),
    );
    assignAutoFingerings(notes);
    expect(notes.map((n) => n.autoFingering)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('assigns natural mirrored 5-4-3-2-1 fingering to an ascending LH 5-finger phrase', () => {
    const midis = [48, 50, 52, 53, 55]; // C3 D3 E3 F3 G3
    const notes = midis.map((midi, i) =>
      makeNote({ id: `lh_${i}`, midi, startBeat: i, durationBeats: 1, hand: 'LH' }),
    );
    assignAutoFingerings(notes);
    expect(notes.map((n) => n.autoFingering)).toEqual(['5', '4', '3', '2', '1']);
  });

  it('assigns ordered ergonomic fingers to simultaneous RH and LH triads', () => {
    const notes = [
      makeNote({ id: 'rc1', midi: 60, startBeat: 0, hand: 'RH' }),
      makeNote({ id: 'rc2', midi: 64, startBeat: 0, hand: 'RH' }),
      makeNote({ id: 'rc3', midi: 67, startBeat: 0, hand: 'RH' }),
      makeNote({ id: 'lc1', midi: 48, startBeat: 0, hand: 'LH' }),
      makeNote({ id: 'lc2', midi: 52, startBeat: 0, hand: 'LH' }),
      makeNote({ id: 'lc3', midi: 55, startBeat: 0, hand: 'LH' }),
    ];
    assignAutoFingerings(notes);
    expect(notes.slice(0, 3).map((n) => Number(n.autoFingering))).toEqual([1, 3, 5]);
    expect(notes.slice(3, 6).map((n) => Number(n.autoFingering))).toEqual([5, 3, 1]);
  });

  it('avoids reusing a finger that is actively holding a sustained note in polyphony', () => {
    const notes = [
      // Long G4 held for 4 beats in RH
      makeNote({ id: 'hold', midi: 67, startBeat: 0, durationBeats: 4, soundingDurationBeats: 4, hand: 'RH' }),
      // Inner voice moving E4 -> D4 -> C4 underneath while G4 is held
      makeNote({ id: 'm1', midi: 64, startBeat: 1, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
      makeNote({ id: 'm2', midi: 62, startBeat: 2, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
      makeNote({ id: 'm3', midi: 60, startBeat: 3, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
    ];
    assignAutoFingerings(notes);
    const heldFinger = notes[0].autoFingering;
    expect(heldFinger).toBeDefined();
    // Moving inner notes underneath must NOT collide with the held upper note's finger
    expect(notes[1].autoFingering).not.toBe(heldFinger);
    expect(notes[2].autoFingering).not.toBe(heldFinger);
    expect(notes[3].autoFingering).not.toBe(heldFinger);
  });
});

describe('analyzeDifficulty', () => {
  it('scores faster tempos and denser polyphony strictly higher than simple 5-finger melodies', () => {
    const simpleNotes = [60, 62, 64, 65, 67, 65, 64, 62].map((midi, i) =>
      makeNote({ id: `s_${i}`, midi, startBeat: i, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH', voiceKey: 's1:v1' }),
    );
    const ksC = buildKeySignatureInfo(0, 'major', 'C Major');
    const slowSimple = analyzeDifficulty({ notes: simpleNotes, bpm: 60, keySignature: ksC });
    const fastSimple = analyzeDifficulty({ notes: simpleNotes, bpm: 160, keySignature: ksC });

    expect(slowSimple.overall).toBeGreaterThanOrEqual(1);
    expect(slowSimple.overall).toBeLessThan(35);
    expect(fastSimple.subscores.speed).toBeGreaterThan(slowSimple.subscores.speed);
    expect(fastSimple.overall).toBeGreaterThan(slowSimple.overall);

    // Dense 4-voice chromatic counterpoint in C minor
    const polyNotes: NoteEvent[] = [];
    for (let i = 0; i < 32; i++) {
      polyNotes.push(
        makeNote({ id: `v1_${i}`, midi: 72 + ((i * 3) % 12), startBeat: i * 0.5, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH', voiceKey: 's1:v1' }),
        makeNote({ id: `v2_${i}`, midi: 63 + ((i * 5) % 9), startBeat: i * 0.5 + 0.25, durationBeats: 0.75, soundingDurationBeats: 0.75, hand: 'RH', voiceKey: 's1:v2' }),
        makeNote({ id: `v3_${i}`, midi: 55 - (i % 7), startBeat: i * 0.5, durationBeats: 1, soundingDurationBeats: 1, hand: 'LH', voiceKey: 's2:v3' }),
        makeNote({ id: `v4_${i}`, midi: 43 + ((i * 2) % 8), startBeat: i * 0.5 + 0.25, durationBeats: 1.5, soundingDurationBeats: 1.5, hand: 'LH', voiceKey: 's2:v4' }),
      );
    }
    const ksCm = buildKeySignatureInfo(-3, 'minor', 'C Minor');
    const complexPoly = analyzeDifficulty({ notes: polyNotes, bpm: 100, keySignature: ksCm });

    expect(complexPoly.subscores.polyphony).toBeGreaterThan(slowSimple.subscores.polyphony + 35);
    expect(complexPoly.overall).toBeGreaterThan(slowSimple.overall + 35);
    expect(complexPoly.overall).toBeLessThanOrEqual(100);
  });
});

describe('midiBindings (Alesis QX61 transport & MIDI Learn)', () => {
  it('matches Alesis QX61 CC transport buttons on press and ignores release (val 0)', () => {
    const bindings = getDefaultAlesisQx61Bindings();

    const playPress = matchMidiActions(
      { kind: 'cc', channel: 1, number: 118, value: 127, label: 'CC 118', timestampMs: 10 },
      bindings,
    );
    expect(playPress.map((h) => h.action)).toEqual(['playPause']);

    // Button release (value 0) must NOT double-trigger
    const playRelease = matchMidiActions(
      { kind: 'cc', channel: 1, number: 118, value: 0, label: 'CC 118', timestampMs: 50 },
      bindings,
    );
    expect(playRelease).toEqual([]);

    // MMC SysEx Play / Rewind / Forward / Stop
    const mmcFwd = matchMidiActions(
      { kind: 'mmc', number: 0x04, value: 127, label: 'MMC Forward', timestampMs: 100 },
      bindings,
    );
    expect(mmcFwd.map((h) => h.action)).toEqual(['nextPhrase']);
  });

  it('supports continuous CC knobs and suppresses piano notes for mapped drum pads', () => {
    const bindings = getDefaultAlesisQx61Bindings();
    bindings.tempoKnob = [{ kind: 'cc', number: 74, label: 'CC 74' }];
    bindings.restartLoop = [{ kind: 'note', channel: 10, number: 36, label: 'Ch10 Note 36' }];

    const knobMove = matchMidiActions(
      { kind: 'cc', channel: 1, number: 74, value: 42, label: 'CC 74', timestampMs: 10 },
      bindings,
    );
    expect(knobMove).toEqual([{ action: 'tempoKnob', continuous: true, value: 42 }]);

    // Ch10 Note 36 (pad) is consumed as a control; Ch1 Note 36 (C2 piano key) is NOT!
    expect(isNoteBoundToAction(10, 36, bindings)).toBe(true);
    expect(isNoteBoundToAction(1, 36, bindings)).toBe(false);
  });
});

describe('TempoMap (variable expressive tempo & strict mode)', () => {
  it('integrates piecewise tempo changes and inverts secondsToBeat accurately', () => {
    // 4 beats at 60 BPM (4.0s) followed by 4 beats at 120 BPM (2.0s) => 6.0s total
    const tm = new TempoMap({
      loopStartBeat: 0,
      defaultBpm: 60,
      tempoScale: 1.0,
      useVariableTempo: true,
      tempoEvents: [
        { beat: 0, bpm: 60, measureNumber: 1, label: 'Largo' },
        { beat: 4, bpm: 120, measureNumber: 2, label: 'stretto' },
      ],
    });

    expect(tm.hasTempoChanges()).toBe(true);
    expect(tm.beatToSeconds(4)).toBeCloseTo(4.0, 4);
    expect(tm.beatToSeconds(8)).toBeCloseTo(6.0, 4);
    expect(tm.secondsToBeat(5.0)).toBeCloseTo(6.0, 4);

    // Strict mode ignores mid-piece tempo changes (8 beats @ 60 BPM = 8.0s)
    const strict = new TempoMap({
      loopStartBeat: 0,
      defaultBpm: 60,
      tempoScale: 1.0,
      useVariableTempo: false,
      tempoEvents: [
        { beat: 0, bpm: 60, measureNumber: 1 },
        { beat: 4, bpm: 120, measureNumber: 2 },
      ],
    });
    expect(strict.hasTempoChanges()).toBe(false);
    expect(strict.beatToSeconds(8)).toBeCloseTo(8.0, 4);
  });
});
