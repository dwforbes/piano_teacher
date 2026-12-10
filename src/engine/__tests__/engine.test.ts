import { describe, expect, it } from 'vitest';
import {
  buildKeySignatureInfo,
  chooseMultiVoiceRestDisplayPitch,
  computeVoiceBeamTags,
  getSustainedNotesAtBeat,
  midiToPitchName,
  pitchToMidi,
  resolveMultiVoiceStemDirections,
} from '../musicXmlParser';
import { assignAutoFingerings } from '../fingeringSolver';
import { analyzeDifficulty } from '../difficultyAnalyzer';
import {
  analyzeScoreChords,
  describeChordSpan,
  detectIsMinorKey,
  formatRomanNumeral,
} from '../chordAnalyzer';
import {
  computeMeasureFreshness,
  computePhraseLadderState,
  selectReviewDuePhrase,
  selectWeakestPhrase,
} from '../progressStore';
import { buildRecordedTakeNotes } from '../takePlayer';
import { evaluatePedalTimeline } from '../pedalAnalyzer';
import {
  getLedgerLinePositions,
  getSlowestStaffNotes,
  getStaffNotePool,
  pickNextStaffTarget,
  recordStaffReaction,
} from '../staffSpeedDrill';
import { buildProgressionPlan, evaluateVoiceLedChord } from '../voiceLeadingLab';
import {
  evaluateArticulationContrast,
  evaluatePolyrhythmTap,
  evaluateVoicingBalance,
  getPolyrhythmSpec,
} from '../independenceLab';
import {
  applyCompletedDailySession,
  buildDailySessionPlan,
  localDateStamp,
} from '../dailySessionStore';
import { generateKeyWarmupXml, generateSightReadingXml } from '../exerciseGenerator';
import {
  evaluateChoiceAnswer,
  evaluateMidiChordBuffer,
  evaluateMidiNoteAnswer,
  formatIntervalLeapLabel,
  generateFlashQuestion,
} from '../flashDrillEngine';
import {
  buildSystemRollBars,
  computeConstantPieceRollLayout,
  computePitchRange,
  computeTargetPianoRollHeightSvg,
  interpolateBeatToX,
  MeasureRollGeometry,
} from '../pianoRollLayout';
import { analyzeScoreStructure } from '../structureAnalyzer';
import { TEMPERAMENT_OPTIONS, getMidiDetuneCents } from '../temperament';
import { bakeSeamlessLoopChannelData, isExcludedVcslSample } from '../audioEngine';
import { classifyNoteDurationGlyph } from '../../components/PianoKeyboard';
import {
  getDefaultAlesisQx61Bindings,
  isNoteBoundToAction,
  matchMidiActions,
} from '../midiBindings';
import { TempoMap } from '../tempoMap';
import { buildFullJesuJoyXml } from '../../scores/holidayScores';
import {
  RhythmScoringSession,
  buildWaitModeSummary,
  computeTouchScore,
  getTimingWindow,
  velocityToDynamicLabel,
} from '../scoringEngine';
import { MeasureInfo, NoteEvent, ParsedScore } from '../../types/music';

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
    const win = getTimingWindow(100, 60);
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

  it('keeps Pitch Accuracy at 100% when right pitches are played slightly early/late at slow tempos (Sugar Plum Fairy mm.1-4)', () => {
    // 68 BPM at 65% practice tempo => ~44 BPM (1364ms per quarter, 682ms per eighth)
    const bpm = 44;
    const msPerBeat = 60000 / bpm;
    // Intro LH sequence: E3, B2, E3, B2 | G3, B2, G3, B2
    const seq = [
      { midi: 52, startBeat: 0, m: 1 },
      { midi: 47, startBeat: 0.5, m: 1 },
      { midi: 52, startBeat: 1.0, m: 1 },
      { midi: 47, startBeat: 1.5, m: 1 },
      { midi: 55, startBeat: 2.0, m: 2 },
      { midi: 47, startBeat: 2.5, m: 2 },
      { midi: 55, startBeat: 3.0, m: 2 },
      { midi: 47, startBeat: 3.5, m: 2 },
    ];
    const notes = seq.map((s, idx) =>
      makeNote({
        id: `sp_${idx}`,
        midi: s.midi,
        startBeat: s.startBeat,
        durationBeats: 0.5,
        soundingDurationBeats: 0.5,
        measureNumber: s.m,
        hand: 'LH',
      }),
    );

    const session = new RhythmScoringSession({
      notes,
      loopStartBeat: 0,
      bpm,
      tempoPercent: 65,
      startMeasure: 1,
      endMeasure: 2,
    });

    // Play every single right pitch ~220ms late (previously rejected as wrong pitch + missed!)
    for (const s of seq) {
      const t = s.startBeat * msPerBeat + 220;
      const fb = session.recordNoteOn(s.midi, t);
      expect(fb).not.toBeNull();
      expect(fb?.status).toBe('late');
      session.recordNoteOff(s.midi, t + 0.45 * msPerBeat);
    }

    const summary = session.finalize(90, 4 * msPerBeat + 300);
    expect(summary.pitchAccuracy).toBe(100);
    expect(summary.wrongNoteCount).toBe(0);
    expect(summary.missedCount).toBe(0);
    // Timing score accurately reflects being ~220ms late without destroying pitch score
    expect(summary.timingScore).toBeGreaterThan(40);
    expect(summary.timingScore).toBeLessThan(85);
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

describe("Jesu, Joy of Man's Desiring (3/4 triplet integrity)", () => {
  it('emits balanced tuplet start/stop notations, beams, and exact 3/4 durations on all 54 measures', () => {
    const xml = buildFullJesuJoyXml();
    const measures = xml.match(/<measure number="\d+">[\s\S]*?<\/measure>/g) ?? [];
    expect(measures.length).toBe(54);

    for (const m of measures) {
      const starts = (m.match(/<tuplet type="start" number="1"\/>/g) ?? []).length;
      const stops = (m.match(/<tuplet type="stop" number="1"\/>/g) ?? []).length;
      expect(starts).toBe(stops);

      const beamBegins = (m.match(/<beam number="1">begin<\/beam>/g) ?? []).length;
      const beamEnds = (m.match(/<beam number="1">end<\/beam>/g) ?? []).length;
      expect(beamBegins).toBe(beamEnds);

      // Verify every voice sums to exactly 18 divisions (3 quarter beats @ divisions=6)
      const voiceTotals: Record<string, number> = {};
      const notes = m.match(/<note>[\s\S]*?<\/note>/g) ?? [];
      for (const n of notes) {
        if (n.includes('<chord/>')) continue;
        const v = (n.match(/<voice>(\d+)<\/voice>/) ?? [])[1] ?? '1';
        const dur = parseInt((n.match(/<duration>(\d+)<\/duration>/) ?? [])[1] ?? '0', 10);
        voiceTotals[v] = (voiceTotals[v] ?? 0) + dur;
      }
      for (const total of Object.values(voiceTotals)) {
        expect(total).toBe(18);
      }
    }

    // Opening 53 triplet bars each have 3 triplet groups (53 * 3 = 159)
    const totalStarts = (xml.match(/<tuplet type="start" number="1"\/>/g) ?? []).length;
    expect(totalStarts).toBe(159);
  });
});

describe('getSustainedNotesAtBeat (polyphonic hold tracking)', () => {
  it('tracks a whole note held across 4 quarter notes and releases cleanly at beat 4', () => {
    const notes: NoteEvent[] = [
      // LH whole note G2 (beat 0..4)
      makeNote({ id: 'lh_whole', midi: 43, startBeat: 0, durationBeats: 4, soundingDurationBeats: 4, hand: 'LH' }),
      // RH 4 quarter notes (beats 0, 1, 2, 3)
      makeNote({ id: 'rh_0', midi: 67, startBeat: 0, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
      makeNote({ id: 'rh_1', midi: 69, startBeat: 1, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
      makeNote({ id: 'rh_2', midi: 71, startBeat: 2, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
      makeNote({ id: 'rh_3', midi: 72, startBeat: 3, durationBeats: 1, soundingDurationBeats: 1, hand: 'RH' }),
    ];

    // Beat 0: LH whole note is a fresh attack, not yet sustained from an earlier beat
    expect(getSustainedNotesAtBeat(notes, 0, new Set([43, 67])).map((n) => n.midi)).toEqual([]);
    // Beats 1, 2, 3: LH G2 must still be held through all three moving quarter notes
    expect(getSustainedNotesAtBeat(notes, 1, new Set([69])).map((n) => n.midi)).toEqual([43]);
    expect(getSustainedNotesAtBeat(notes, 2, new Set([71])).map((n) => n.midi)).toEqual([43]);
    expect(getSustainedNotesAtBeat(notes, 3, new Set([72])).map((n) => n.midi)).toEqual([43]);
    // Beat 4: whole note has finished -> cleanly released
    expect(getSustainedNotesAtBeat(notes, 4, new Set([60])).map((n) => n.midi)).toEqual([]);
  });

  it('scores note hold / articulation accurately in Rhythm and Wait modes (including sustain pedal)', () => {
    // 60 BPM => 1000ms per beat
    const notes: NoteEvent[] = [
      makeNote({ id: 'n1', midi: 60, startBeat: 0, durationBeats: 2, soundingDurationBeats: 2 }), // 2000ms
      makeNote({ id: 'n2', midi: 64, startBeat: 2, durationBeats: 1, soundingDurationBeats: 1 }), // 1000ms
      makeNote({ id: 'n3', midi: 67, startBeat: 3, durationBeats: 1, soundingDurationBeats: 1 }), // 1000ms
    ];
    const session = new RhythmScoringSession({
      notes,
      loopStartBeat: 0,
      bpm: 60,
      tempoPercent: 100,
      startMeasure: 1,
      endMeasure: 1,
    });

    // n1 (2000ms): released early at 400ms (cut short!)
    session.recordNoteOn(60, 0);
    session.recordNoteOff(60, 400);

    // n2 (1000ms): key released at 300ms, BUT sustain pedal holds it cleanly until 950ms!
    session.recordSustain(true, 1950);
    session.recordNoteOn(64, 2000);
    session.recordNoteOff(64, 2300);
    session.recordSustain(false, 2950);

    // n3 (1000ms): held way too long until 4900ms (overheld by 900ms!)
    session.recordNoteOn(67, 3000);
    session.recordNoteOff(67, 4900);

    const rSum = session.finalize(90, 5000);
    expect(rSum.pitchAccuracy).toBe(100);
    expect(rSum.earlyReleaseCount).toBe(1);
    expect(rSum.overheldCount).toBe(1);
    expect(rSum.holdScore).toBeGreaterThan(30);
    expect(rSum.holdScore).toBeLessThan(85);

    // Wait mode summary penalizes early releases & overheld keys cleanly
    const wClean = buildWaitModeSummary({
      startMeasure: 1,
      endMeasure: 1,
      tempoPercent: 100,
      bpm: 60,
      expectedCount: 8,
      wrongNoteCount: 0,
      measureExpectedCounts: { 1: 8 },
      measureWrongCounts: {},
      sustainedChecks: 4,
      earlyReleaseCount: 0,
      overheldCount: 0,
    });
    expect(wClean.holdScore).toBe(100);

    const wSloppy = buildWaitModeSummary({
      startMeasure: 1,
      endMeasure: 1,
      tempoPercent: 100,
      bpm: 60,
      expectedCount: 8,
      wrongNoteCount: 0,
      measureExpectedCounts: { 1: 8 },
      measureWrongCounts: {},
      sustainedChecks: 4,
      earlyReleaseCount: 2,
      overheldCount: 2,
    });
    expect(wSloppy.holdScore).toBeLessThan(70);
    expect(wSloppy.earlyReleaseCount).toBe(2);
    expect(wSloppy.overheldCount).toBe(2);
  });

  it('evaluates Touch / Dynamics accurately (expressive p/f contrast and evenness/balance)', () => {
    expect(velocityToDynamicLabel(0.28)).toBe('pp');
    expect(velocityToDynamicLabel(0.42)).toBe('p');
    expect(velocityToDynamicLabel(0.68)).toBe('mf');
    expect(velocityToDynamicLabel(0.92)).toBe('ff');

    // Expressive passage with p (0.44) -> f (0.82) contrast
    const goodDyn = computeTouchScore([
      { actualVel: 0.42, targetVel: 0.44, hand: 'RH' },
      { actualVel: 0.45, targetVel: 0.44, hand: 'RH' },
      { actualVel: 0.80, targetVel: 0.82, hand: 'RH' },
      { actualVel: 0.85, targetVel: 0.82, hand: 'RH' },
    ]);
    expect(goodDyn?.touchMode).toBe('dynamics');
    expect(goodDyn?.touchScore).toBe(100);

    // Flat dynamics ignoring p -> f contrast scores lower
    const flatDyn = computeTouchScore([
      { actualVel: 0.78, targetVel: 0.44, hand: 'RH' },
      { actualVel: 0.80, targetVel: 0.44, hand: 'RH' },
      { actualVel: 0.78, targetVel: 0.82, hand: 'RH' },
      { actualVel: 0.79, targetVel: 0.82, hand: 'RH' },
    ]);
    expect(flatDyn?.touchMode).toBe('dynamics');
    expect(flatDyn!.touchScore).toBeLessThan(80);

    // Uniform-dynamic passage: even touch scores 100%, spiky/uneven touch scores lower
    const even = computeTouchScore([
      { actualVel: 0.65, targetVel: 0.68, hand: 'LH' },
      { actualVel: 0.68, targetVel: 0.68, hand: 'LH' },
      { actualVel: 0.63, targetVel: 0.68, hand: 'LH' },
      { actualVel: 0.66, targetVel: 0.68, hand: 'LH' },
    ]);
    expect(even?.touchMode).toBe('evenness');
    expect(even?.touchScore).toBe(100);

    const spiky = computeTouchScore([
      { actualVel: 0.25, targetVel: 0.68, hand: 'LH' },
      { actualVel: 0.96, targetVel: 0.68, hand: 'LH' },
      { actualVel: 0.30, targetVel: 0.68, hand: 'LH' },
      { actualVel: 0.92, targetVel: 0.68, hand: 'LH' },
    ]);
    expect(spiky?.touchMode).toBe('evenness');
    expect(spiky!.touchScore).toBeLessThan(55);
  });
});

describe('analyzeScoreChords (harmonic sight-reading spans)', () => {
  const makeMeasure = (
    number: number,
    startBeat: number,
    keyFifths = 0,
    durationBeats = 4,
  ): MeasureInfo => ({
    index: number - 1,
    number,
    startBeat,
    durationBeats,
    timeSigBeats: durationBeats,
    timeSigBeatType: 4,
    tempoBpm: 76,
    keyFifths,
  });

  const wrapScore = (measures: MeasureInfo[], notes: NoteEvent[]): ParsedScore => ({
    id: 'test-harmony',
    title: 'Test Harmony',
    composer: 'Test',
    xmlText: '',
    defaultTempoBpm: 76,
    tempoEvents: [],
    keySignature: buildKeySignatureInfo(measures[0]?.keyFifths ?? 0),
    difficulty: analyzeDifficulty({
      notes,
      bpm: 76,
      keySignature: buildKeySignatureInfo(measures[0]?.keyFifths ?? 0),
    }),
    measures,
    notes,
    voices: [],
    minMidi: 48,
    maxMidi: 76,
  });

  it('detects arpeggiated Prelude in C Major chords including inversions and pedal bass', () => {
    // m.1: C maj arpeggio (C4-E4-G4-C5-E5)
    // m.2: D min7/C arpeggio (C4-D4-A4-D5-F5)
    // m.3: G7/B arpeggio (B3-D4-G4-D5-F5)
    // m.4: G7/C pedal chord (C3 pedal + G4-B4-D5-F5)
    const measures = [
      makeMeasure(1, 0, 0),
      makeMeasure(2, 4, 0),
      makeMeasure(3, 8, 0),
      makeMeasure(4, 12, 0),
    ];

    const arpBar = (mNum: number, mStart: number, bassMidi: number, upperMidis: number[]): NoteEvent[] => [
      makeNote({
        id: `m${mNum}_b`,
        measureIndex: mNum - 1,
        measureNumber: mNum,
        beatInMeasure: 0,
        startBeat: mStart,
        durationBeats: 4,
        soundingDurationBeats: 4,
        midi: bassMidi,
        hand: 'LH',
      }),
      ...upperMidis.map((midi, i) =>
        makeNote({
          id: `m${mNum}_u${i}`,
          measureIndex: mNum - 1,
          measureNumber: mNum,
          beatInMeasure: 0.25 + i * 0.5,
          startBeat: mStart + 0.25 + i * 0.5,
          durationBeats: 0.5,
          soundingDurationBeats: 0.5,
          midi,
          hand: 'RH',
        }),
      ),
    ];

    const notes: NoteEvent[] = [
      ...arpBar(1, 0, 60, [64, 67, 72, 76, 67, 72, 76]),
      ...arpBar(2, 4, 60, [62, 69, 74, 77, 69, 74, 77]),
      ...arpBar(3, 8, 59, [62, 67, 74, 77, 67, 74, 77]),
      ...arpBar(4, 12, 48, [67, 71, 74, 77, 67, 71, 74]),
    ];

    const spans = analyzeScoreChords(wrapScore(measures, notes));
    expect(spans.map((s) => `${s.measureNumber}:${s.label}`)).toEqual([
      '1:C maj',
      '2:D min7/C',
      '3:G7/B',
      '4:G7/C',
    ]);
    expect(spans.every((s) => s.isArpeggiated && s.confidence >= 0.85)).toBe(true);
  });

  it('splits a measure cleanly when harmony changes mid-bar (e.g. D maj -> A maj) and skips running scales', () => {
    const measures = [makeMeasure(1, 0, 2), makeMeasure(2, 4, 0)];
    const notes: NoteEvent[] = [
      // m.1 beats 0-2: D maj (D3 + F#4 + A4 + D5)
      makeNote({ id: 'c1', measureIndex: 0, measureNumber: 1, beatInMeasure: 0, startBeat: 0, durationBeats: 2, soundingDurationBeats: 2, midi: 50, hand: 'LH' }),
      makeNote({ id: 'c2', measureIndex: 0, measureNumber: 1, beatInMeasure: 0, startBeat: 0, durationBeats: 2, soundingDurationBeats: 2, midi: 66, hand: 'RH' }),
      makeNote({ id: 'c3', measureIndex: 0, measureNumber: 1, beatInMeasure: 0.5, startBeat: 0.5, durationBeats: 1.5, soundingDurationBeats: 1.5, midi: 69, hand: 'RH' }),
      // m.1 beats 2-4: A maj (A2 + C#4 + E4 + A4)
      makeNote({ id: 'c4', measureIndex: 0, measureNumber: 1, beatInMeasure: 2, startBeat: 2, durationBeats: 2, soundingDurationBeats: 2, midi: 45, hand: 'LH' }),
      makeNote({ id: 'c5', measureIndex: 0, measureNumber: 1, beatInMeasure: 2, startBeat: 2, durationBeats: 2, soundingDurationBeats: 2, midi: 61, hand: 'RH' }),
      makeNote({ id: 'c6', measureIndex: 0, measureNumber: 1, beatInMeasure: 2.5, startBeat: 2.5, durationBeats: 1.5, soundingDurationBeats: 1.5, midi: 64, hand: 'RH' }),
      // m.2: pure 8-note C major ascending scale (should NOT emit a noisy chord hint)
      ...[60, 62, 64, 65, 67, 69, 71, 72].map((midi, i) =>
        makeNote({
          id: `sc_${i}`,
          measureIndex: 1,
          measureNumber: 2,
          beatInMeasure: i * 0.5,
          startBeat: 4 + i * 0.5,
          durationBeats: 0.5,
          soundingDurationBeats: 0.5,
          midi,
          hand: 'RH',
        }),
      ),
    ];

    const spans = analyzeScoreChords(wrapScore(measures, notes));
    expect(spans).toHaveLength(2);
    expect(spans[0]).toMatchObject({ measureNumber: 1, startBeatInMeasure: 0, endBeatInMeasure: 2, label: 'D maj' });
    expect(spans[1]).toMatchObject({ measureNumber: 1, startBeatInMeasure: 2, endBeatInMeasure: 4, label: 'A maj' });
  });

  it('splits beat-by-beat on Moonlight Sonata bar 4 (C natural -> C sharp -> C natural over G# pedal) with 100% purity', () => {
    const measures = [makeMeasure(4, 0, 4)]; // C# minor (4 sharps)
    const triplet = (beat: number, midis: [number, number, number]): NoteEvent[] =>
      midis.map((midi, i) =>
        makeNote({
          id: `ml_${beat}_${i}`,
          measureIndex: 0,
          measureNumber: 4,
          beatInMeasure: beat + i / 3,
          startBeat: beat + i / 3,
          durationBeats: 1 / 3,
          soundingDurationBeats: 1 / 3,
          midi,
          hand: 'RH',
        }),
      );

    const notes: NoteEvent[] = [
      // Sustained G#2 LH bass pedal across beats 0-2 and 2-4
      makeNote({ id: 'ml_b1', measureIndex: 0, measureNumber: 4, beatInMeasure: 0, startBeat: 0, durationBeats: 2, soundingDurationBeats: 2, midi: 44, hand: 'LH' }),
      makeNote({ id: 'ml_b2', measureIndex: 0, measureNumber: 4, beatInMeasure: 2, startBeat: 2, durationBeats: 2, soundingDurationBeats: 2, midi: 44, hand: 'LH' }),
      // Beat 0: G#3 - C4 (B#3) - F#4 => G#7
      ...triplet(0, [56, 60, 66]),
      // Beat 1: G#3 - C#4 - E4 => C# min/G#
      ...triplet(1, [56, 61, 64]),
      // Beat 2: G#3 - C#4 - D#4 => G# sus4
      ...triplet(2, [56, 61, 63]),
      // Beat 3: F#3 - C4 (B#3) - D#4 (+ G#2 bass) => G#7
      ...triplet(3, [54, 60, 63]),
    ];

    const spans = analyzeScoreChords(wrapScore(measures, notes));
    expect(spans.map((s) => `${s.startBeatInMeasure}-${s.endBeatInMeasure}:${s.label}`)).toEqual([
      '0-1:G♯7',
      '1-2:C♯ min/G♯',
      '2-3:G♯ sus4',
      '3-4:G♯7',
    ]);

    const cSharpMin = describeChordSpan(spans[1], 4);
    expect(cSharpMin.fullName).toBe('C♯ minor');
    expect(cSharpMin.tones.map((t) => t.name)).toEqual(['C♯', 'E', 'G♯']);
    expect(cSharpMin.bassNote?.inversionLabel).toContain('2nd inv.');
  });
});

describe('analyzeScoreStructure (duplication, per-hand carryover & transposed motifs)', () => {
  const makeMeasure = (number: number, startBeat: number): MeasureInfo => ({
    index: number - 1,
    number,
    startBeat,
    durationBeats: 4,
    timeSigBeats: 4,
    timeSigBeatType: 4,
    tempoBpm: 90,
    keyFifths: 0,
  });

  const wrap = (measures: MeasureInfo[], notes: NoteEvent[]): ParsedScore => ({
    id: 'test-struct',
    title: 'Test Structure',
    composer: 'Test',
    xmlText: '',
    defaultTempoBpm: 90,
    tempoEvents: [],
    keySignature: buildKeySignatureInfo(0),
    difficulty: analyzeDifficulty({ notes, bpm: 90, keySignature: buildKeySignatureInfo(0) }),
    measures,
    notes,
    voices: [],
    minMidi: 48,
    maxMidi: 76,
  });

  it('detects repeating multi-bar Both-Hands sections and computes accurate repeat savings', () => {
    const measures = Array.from({ length: 8 }, (_, i) => makeMeasure(i + 1, i * 4));
    const notes: NoteEvent[] = [];
    // Bars 1-2 = Theme A, Bars 3-4 = Bridge B, Bars 5-6 = exact Theme A repeat, Bars 7-8 = Coda
    const addBar = (mNum: number, rhMidis: number[], lhMidis: number[]) => {
      const mStart = (mNum - 1) * 4;
      rhMidis.forEach((midi, i) =>
        notes.push(
          makeNote({
            id: `r_${mNum}_${i}`,
            measureIndex: mNum - 1,
            measureNumber: mNum,
            beatInMeasure: i,
            startBeat: mStart + i,
            durationBeats: 1,
            soundingDurationBeats: 1,
            midi,
            hand: 'RH',
            voiceKey: 'p0:v1',
          }),
        ),
      );
      lhMidis.forEach((midi, i) =>
        notes.push(
          makeNote({
            id: `l_${mNum}_${i}`,
            measureIndex: mNum - 1,
            measureNumber: mNum,
            beatInMeasure: i * 2,
            startBeat: mStart + i * 2,
            durationBeats: 2,
            soundingDurationBeats: 2,
            midi,
            hand: 'LH',
            voiceKey: 'p0:v2',
          }),
        ),
      );
    };

    addBar(1, [64, 67, 72, 71], [48, 55]);
    addBar(2, [69, 65, 62, 67], [53, 55]);
    addBar(3, [60, 62, 64, 65], [48, 50]);
    addBar(4, [67, 65, 64, 62], [52, 55]);
    addBar(5, [64, 67, 72, 71], [48, 55]);
    addBar(6, [69, 65, 62, 67], [53, 55]);
    addBar(7, [72, 74, 76, 72], [48, 52]);
    addBar(8, [71, 67, 64, 60], [55, 48]);

    const report = analyzeScoreStructure(wrap(measures, notes));
    expect(report.totalMeasures).toBe(8);
    expect(report.uniqueMeasures).toBe(6);
    expect(report.repeatSavingsPercent).toBe(25);
    const secA = report.patterns.find((p) => p.scope === 'both');
    expect(secA).toBeDefined();
    expect(secA!.kind).toBe('exact');
    expect(secA!.occurrences.map((o) => `${o.startMeasure}-${o.endMeasure}`)).toEqual([
      '1-2',
      '5-6',
    ]);
  });

  it('detects per-hand LH ostinato carryover independently while RH changes, plus cross-hand transposed motifs', () => {
    const measures = Array.from({ length: 6 }, (_, i) => makeMeasure(i + 1, i * 4));
    const notes: NoteEvent[] = [];

    // LH repeats a 2-bar ostinato 3 times (mm.1-2, mm.3-4, mm.5-6)
    for (let m = 1; m <= 6; m++) {
      const mStart = (m - 1) * 4;
      const pattern = m % 2 === 1 ? [48, 55, 52, 55] : [45, 52, 48, 52];
      pattern.forEach((midi, i) =>
        notes.push(
          makeNote({
            id: `lh_${m}_${i}`,
            measureIndex: m - 1,
            measureNumber: m,
            beatInMeasure: i,
            startBeat: mStart + i,
            durationBeats: 1,
            soundingDurationBeats: 1,
            midi,
            hand: 'LH',
            voiceKey: 'p0:v2',
          }),
        ),
      );
    }

    // Distinct 7-note Bach-like subject in RH at m.1 b.0 (C5), transposed +7st at m.3 b.1 (G5),
    // and inverted/shifted in RH at m.5 b.0 (+5st F5)
    const subjectIntervals = [0, 2, 4, 5, 2, 4, 0];
    const addSubject = (tag: string, mNum: number, beatOff: number, rootMidi: number) => {
      const baseBeat = (mNum - 1) * 4 + beatOff;
      subjectIntervals.forEach((iv, i) => {
        const absBeat = baseBeat + i * 0.5;
        const mIdx = Math.floor(absBeat / 4);
        notes.push(
          makeNote({
            id: `sub_${tag}_${i}`,
            measureIndex: mIdx,
            measureNumber: mIdx + 1,
            beatInMeasure: absBeat - mIdx * 4,
            startBeat: absBeat,
            durationBeats: 0.5,
            soundingDurationBeats: 0.5,
            midi: rootMidi + iv,
            hand: 'RH',
            voiceKey: 'p0:v1',
          }),
        );
      });
    };

    addSubject('a', 1, 0, 72);
    addSubject('b', 3, 1, 79); // mid-bar entry + transposed up a 5th!
    addSubject('c', 5, 0, 77); // transposed up a 4th!

    const report = analyzeScoreStructure(wrap(measures, notes));
    expect(report.lhSavingsPercent).toBeGreaterThanOrEqual(60);

    const lhPat = report.patterns.find((p) => p.scope === 'LH');
    expect(lhPat).toBeDefined();
    expect(lhPat!.occurrences.length).toBeGreaterThanOrEqual(3);

    const motif = report.patterns.find((p) => p.scope === 'motif');
    expect(motif).toBeDefined();
    expect(motif!.kind).toBe('transposed');
    expect(motif!.occurrences.length).toBe(3);
    expect(motif!.occurrences.map((o) => o.transposeSemitones)).toEqual([0, 7, 5]);
    expect(motif!.occurrences[1].startBeatInMeasure).toBe(1);
  });
});

describe('historical temperaments & Baroque concert pitch', () => {
  const intervalCents = (
    lowMidi: number,
    highMidi: number,
    temp: (typeof TEMPERAMENT_OPTIONS)[number]['id'],
  ) =>
    (highMidi - lowMidi) * 100 +
    getMidiDetuneCents(highMidi, temp, '440') -
    getMidiDetuneCents(lowMidi, temp, '440');

  it('anchors A4 at exact 0 cents across every temperament and shifts accurately to A=415 Hz', () => {
    for (const t of TEMPERAMENT_OPTIONS) {
      expect(getMidiDetuneCents(69, t.id, '440')).toBeCloseTo(0, 4);
      const baroqueCents = getMidiDetuneCents(69, t.id, '415');
      const hz = 440 * Math.pow(2, baroqueCents / 1200);
      expect(hz).toBeCloseTo(415, 2);
    }
  });

  it('produces exact historical major thirds and fifths for Kirnberger III, Werckmeister III, Vallotti, and Meantone', () => {
    const PURE_M3 = 1200 * Math.log2(5 / 4); // 386.3137c
    const PURE_P5 = 1200 * Math.log2(3 / 2); // 701.9550c

    // Kirnberger III: pure 5:4 C-E major third & pure E-B fifth
    expect(intervalCents(60, 64, 'kirnberger_iii')).toBeCloseTo(PURE_M3, 2);
    expect(intervalCents(64, 71, 'kirnberger_iii')).toBeCloseTo(PURE_P5, 2);

    // Quarter-comma meantone: pure 5:4 thirds across C-E, G-B, D-F#
    expect(intervalCents(60, 64, 'meantone_quarter')).toBeCloseTo(PURE_M3, 2);
    expect(intervalCents(67, 71, 'meantone_quarter')).toBeCloseTo(PURE_M3, 2);
    expect(intervalCents(62, 66, 'meantone_quarter')).toBeCloseTo(PURE_M3, 2);

    // Werckmeister III: C-E = 390.225c (400 - 3/4 Pyth comma + 4*(P5-700)), pure A-E fifth
    expect(intervalCents(60, 64, 'werckmeister_iii')).toBeCloseTo(390.225, 2);
    expect(intervalCents(69, 76, 'werckmeister_iii')).toBeCloseTo(PURE_P5, 2);

    // Vallotti: symmetric 392.18c thirds on F-A, C-E, G-B and pure B-F# fifth
    expect(intervalCents(60, 64, 'vallotti')).toBeCloseTo(392.18, 2);
    expect(intervalCents(65, 69, 'vallotti')).toBeCloseTo(392.18, 2);
    expect(intervalCents(67, 71, 'vallotti')).toBeCloseTo(392.18, 2);
    expect(intervalCents(59, 66, 'vallotti')).toBeCloseTo(PURE_P5, 2);

    // Bach/Lehman: 392.18c C-E major third and pure E-B, B-F#, F#-C# fifths
    expect(intervalCents(60, 64, 'bach_lehman')).toBeCloseTo(392.18, 2);
    expect(intervalCents(64, 71, 'bach_lehman')).toBeCloseTo(PURE_P5, 2);
    expect(intervalCents(59, 66, 'bach_lehman')).toBeCloseTo(PURE_P5, 2);
  });

  it('filters out VCSL trigger=release jack-clack, pedal noise, and duplicate Steinway Sus regions while keeping all sustain samples', () => {
    // Must exclude release-trigger & pedal noise samples
    expect(isExcludedVcslSample('Harpsichord, French/Releases/Harpsi2_Rel_D0_rr1_Main.wav')).toBe(true);
    expect(isExcludedVcslSample('Harpsichord, Flemish/Releases/Low/HarpsiRH_LowRel_Far_C2_rr1.wav')).toBe(true);
    expect(isExcludedVcslSample('Harpsichord, Flemish/Releases/High/HarpsiRH_HighRel_Far_C4_rr1.wav')).toBe(true);
    expect(isExcludedVcslSample('Harpsichord, Italian/Releases/stop1/Harpsichord_stop1-rel_F#0_1.wav')).toBe(true);
    expect(isExcludedVcslSample('Harpsichord, English/Releases/Lute/ZuckermannKitHarpsi_Lute_Rel_C4_rr1.wav')).toBe(true);
    expect(isExcludedVcslSample('Upright Piano, Yamaha/Releases/Upright1_Rel_G3_vl1_rr1.wav')).toBe(true);
    expect(isExcludedVcslSample('Upright Piano, Knight/Pedal/On/Player_PedOn_000.wav')).toBe(true);
    expect(isExcludedVcslSample('Grand Piano, Steinway B/Rel/JHPiano_NoSusRel_Close_D2_vl2_rr1.wav')).toBe(true);
    expect(isExcludedVcslSample('Grand Piano, Steinway B/Sus/JHPiano_Sus_Close_A#0_vl2_rr1.wav')).toBe(true);

    // Must KEEP all genuine attack/sustain regions
    expect(isExcludedVcslSample('Harpsichord, French/Sustains/Harpsi2_Normal_C3_rr1_Main.wav')).toBe(false);
    expect(isExcludedVcslSample('Harpsichord, Flemish/Sustains/Low/HarpsiRH_Low_Far_C3_rr1.wav')).toBe(false);
    expect(isExcludedVcslSample('Harpsichord, Flemish/Sustains/High/HarpsiRH_High_Far_C#4_rr1.wav')).toBe(false);
    expect(isExcludedVcslSample('Harpsichord, Italian/Sustains/stop1/Harpsichord_stop1_B2_1.wav')).toBe(false);
    expect(isExcludedVcslSample('Harpsichord, English/Sustains/Lute/ZuckermannKitHarpsi_Lute_Sus_C3_rr1.wav')).toBe(false);
    expect(isExcludedVcslSample('Grand Piano, Steinway B/NoSus/JHPiano_NoSus_Close_A#0_vl2_rr1.wav')).toBe(false);
    expect(isExcludedVcslSample('Grand Piano, Kawai/Sustains/GPiano_sus_C4_v2_rr1_Player.wav')).toBe(false);
    expect(isExcludedVcslSample('Renaissance Organ/Full/RenOrgan_Full_Room_C3_rr1.wav')).toBe(false);
  });

  it('bakes phase-aligned zero-click crossfade loops for Church & Reed Organ buffers', () => {
    const sr = 44100;
    const durSec = 2.6;
    const len = Math.round(sr * durSec);
    const ch = new Float32Array(len);
    const freq = 261.63; // C4 organ pipe with harmonics (1st, 2nd, 3rd, 4th)
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // 80ms pipe speech attack, steady sustain, 300ms tail fade-out
      const env =
        t < 0.08 ? t / 0.08 : t > durSec - 0.3 ? Math.max(0, (durSec - t) / 0.3) : 1.0;
      const w = 2 * Math.PI * freq * t;
      ch[i] =
        env *
        (0.55 * Math.sin(w) +
          0.25 * Math.sin(2 * w + 0.4) +
          0.12 * Math.sin(3 * w + 1.1) +
          0.08 * Math.sin(4 * w + 0.2));
    }

    const res = bakeSeamlessLoopChannelData([ch], sr);
    expect(res).not.toBeNull();
    expect(res!.loopStart).toBeGreaterThanOrEqual(0.3);
    expect(res!.loopEnd - res!.loopStart).toBeGreaterThanOrEqual(0.4);

    const startIdx = Math.round(res!.loopStart * sr);
    const endIdx = Math.round(res!.loopEnd * sr);
    // Natural adjacent sample delta at loopStart vs wrapped seam delta from endIdx-1 -> startIdx
    const naturalDelta = Math.abs(ch[startIdx] - ch[startIdx - 1]);
    const wrapDelta = Math.abs(ch[startIdx] - ch[endIdx - 1]);
    expect(wrapDelta).toBeLessThan(Math.max(0.02, naturalDelta * 1.5));

    // Short percussive buffers (< 0.85s) must not be looped
    const shortBuf = new Float32Array(Math.round(sr * 0.4));
    shortBuf.fill(0.5);
    expect(bakeSeamlessLoopChannelData([shortBuf], sr)).toBeNull();
  });

  it('assigns non-colliding stems on multi-voice staves even when voice 2 crosses above voice 1 (BWV 847 Fugue m.5)', () => {
    // Reproduces Fugue No. 2 in C minor m.5 beat 0-1:
    // voice 1 has lower G4 quarter (midi 67), voice 2 has higher B4 eighth + E5/D5 16ths (midi 70, 75, 74)
    const stems = resolveMultiVoiceStemDirections([
      { id: 1, voice: '1', startBeat: 0, endBeat: 1, avgMidi: 67, hasExplicitStem: false, isBeamable: false },
      { id: 2, voice: '2', startBeat: 0, endBeat: 0.5, avgMidi: 70, hasExplicitStem: false, isBeamable: true },
      { id: 3, voice: '2', startBeat: 0.5, endBeat: 0.75, avgMidi: 75, hasExplicitStem: false, isBeamable: true },
      { id: 4, voice: '2', startBeat: 0.75, endBeat: 1.0, avgMidi: 74, hasExplicitStem: false, isBeamable: true },
      // Beat 1-2: voices cross back! voice 1 is higher (E5=75) and voice 2 is lower (C4=60, D4=62)
      { id: 5, voice: '1', startBeat: 1, endBeat: 1.5, avgMidi: 75, hasExplicitStem: false, isBeamable: true },
      { id: 6, voice: '2', startBeat: 1.25, endBeat: 1.5, avgMidi: 60, hasExplicitStem: false, isBeamable: true },
    ]);

    // Beat 0-1: higher voice 2 stems UP, lower voice 1 stems DOWN (zero stem collision!)
    expect(stems.get(1)).toBe('down');
    expect(stems.get(2)).toBe('up');
    expect(stems.get(3)).toBe('up');
    expect(stems.get(4)).toBe('up');

    // Beat 1-2: higher voice 1 stems UP, lower voice 2 stems DOWN
    expect(stems.get(5)).toBe('up');
    expect(stems.get(6)).toBe('down');
  });

  it('beams Prelude in C Major sixteenths in standard 2 + 4 metrical groups per half-bar and handles dotted-8th + 16th hooks', () => {
    // Prelude in C RH bar 1: 8th rest [0..0.5], 2 sixteenths [0.5..1.0], 4 sixteenths [1.0..2.0],
    // 8th rest [2.0..2.5], 2 sixteenths [2.5..3.0], 4 sixteenths [3.0..4.0]
    const rhBar = [
      { id: 1, startBeat: 0.0, endBeat: 0.5, levels: 0 }, // rest
      { id: 2, startBeat: 0.5, endBeat: 0.75, levels: 2 },
      { id: 3, startBeat: 0.75, endBeat: 1.0, levels: 2 },
      { id: 4, startBeat: 1.0, endBeat: 1.25, levels: 2 },
      { id: 5, startBeat: 1.25, endBeat: 1.5, levels: 2 },
      { id: 6, startBeat: 1.5, endBeat: 1.75, levels: 2 },
      { id: 7, startBeat: 1.75, endBeat: 2.0, levels: 2 },
      { id: 8, startBeat: 2.0, endBeat: 2.5, levels: 0 }, // rest
      { id: 9, startBeat: 2.5, endBeat: 2.75, levels: 2 },
      { id: 10, startBeat: 2.75, endBeat: 3.0, levels: 2 },
      { id: 11, startBeat: 3.0, endBeat: 3.25, levels: 2 },
      { id: 12, startBeat: 3.25, endBeat: 3.5, levels: 2 },
      { id: 13, startBeat: 3.5, endBeat: 3.75, levels: 2 },
      { id: 14, startBeat: 3.75, endBeat: 4.0, levels: 2 },
    ];
    const beams = computeVoiceBeamTags(rhBar, 4, 4);

    // Beat 1: 2 sixteenths beamed together
    expect(beams.get(2)).toEqual([{ number: 1, value: 'begin' }, { number: 2, value: 'begin' }]);
    expect(beams.get(3)).toEqual([{ number: 1, value: 'end' }, { number: 2, value: 'end' }]);
    // Beat 2: 4 sixteenths beamed together
    expect(beams.get(4)).toEqual([{ number: 1, value: 'begin' }, { number: 2, value: 'begin' }]);
    expect(beams.get(5)).toEqual([{ number: 1, value: 'continue' }, { number: 2, value: 'continue' }]);
    expect(beams.get(6)).toEqual([{ number: 1, value: 'continue' }, { number: 2, value: 'continue' }]);
    expect(beams.get(7)).toEqual([{ number: 1, value: 'end' }, { number: 2, value: 'end' }]);
    // Beat 3: 2 sixteenths beamed together
    expect(beams.get(9)).toEqual([{ number: 1, value: 'begin' }, { number: 2, value: 'begin' }]);
    expect(beams.get(10)).toEqual([{ number: 1, value: 'end' }, { number: 2, value: 'end' }]);

    // Dotted 8th (level 1) + 16th (level 2) -> primary beam + backward hook on secondary beam
    const dotted = computeVoiceBeamTags(
      [
        { id: 20, startBeat: 0, endBeat: 0.75, levels: 1 },
        { id: 21, startBeat: 0.75, endBeat: 1.0, levels: 2 },
      ],
      4,
      4,
    );
    expect(dotted.get(20)).toEqual([{ number: 1, value: 'begin' }]);
    expect(dotted.get(21)).toEqual([{ number: 1, value: 'end' }, { number: 2, value: 'backward hook' }]);
  });

  it('positions Prelude in C bass multi-voice 16th rests with full clearance above G2 (mm.25-31) and inside the staff for C4 (m.1)', () => {
    // BWV 846 m.25-31: G2 (diatonic 18, line 1.0) + upper voice 16th rest -> must clear G2 by >= 2.9 staff lines!
    const m25 = chooseMultiVoiceRestDisplayPitch('F', 18, 18, true);
    expect(m25.step).toBe('G');
    expect(m25.octave).toBe(3);
    expect(m25.predictedLine).toBeGreaterThanOrEqual(4.0);

    // BWV 846 m.1: C4 (diatonic 28, line 6.0) -> rest sits cleanly inside the middle of the bass staff (line 3.0)
    const m1 = chooseMultiVoiceRestDisplayPitch('F', 28, 28, true);
    expect(m1.predictedLine).toBeCloseTo(3.0, 2);

    // BWV 846 m.19: C3 (diatonic 21, line 2.5) -> clears C3 with >= 2.9 lines above (line 5.5)
    const m19 = chooseMultiVoiceRestDisplayPitch('F', 21, 21, true);
    expect(m19.predictedLine).toBeGreaterThanOrEqual(5.4);

    // Treble clef E4 (diatonic 30, line 1.0) -> clears E4 cleanly in the upper treble staff
    const treb = chooseMultiVoiceRestDisplayPitch('G', 30, 30, true);
    expect(treb.predictedLine).toBeGreaterThanOrEqual(4.0);
  });
});

describe('pianoRollLayout (horizontal notehead correlation & system clipping)', () => {
  it('interpolates beats piecewise-linearly across non-linear engraved notehead spacing', () => {
    // Beat 0..1 is sparse (100 -> 140), beats 1..2 have dense 16ths (140 -> 260)
    const anchors = [
      { beat: 0, x: 100 },
      { beat: 1, x: 140 },
      { beat: 1.5, x: 200 },
      { beat: 2, x: 260 },
    ];
    expect(interpolateBeatToX(0, 4, anchors, 95, 340)).toBeCloseTo(100, 3);
    expect(interpolateBeatToX(0.5, 4, anchors, 95, 340)).toBeCloseTo(120, 3);
    expect(interpolateBeatToX(1.25, 4, anchors, 95, 340)).toBeCloseTo(170, 3);
    expect(interpolateBeatToX(3, 4, anchors, 95, 340)).toBeCloseTo(300, 3);
    expect(interpolateBeatToX(4, 4, anchors, 95, 340)).toBeCloseTo(340, 3);
  });

  it('spans whole notes across the entire measure, bridges same-system ties, and clips cross-system ties', () => {
    const sysMeasures: MeasureRollGeometry[] = [
      {
        measureNumber: 1,
        startBeat: 0,
        durationBeats: 4,
        barStartX: 40,
        noteStartX: 100,
        barEndX: 300,
        anchors: [
          { beat: 0, x: 110 },
          { beat: 2, x: 210 },
        ],
      },
      {
        measureNumber: 2,
        startBeat: 4,
        durationBeats: 4,
        barStartX: 300,
        noteStartX: 318,
        barEndX: 520,
        anchors: [
          { beat: 0, x: 325 },
          { beat: 2, x: 425 },
        ],
      },
    ];

    const notes: NoteEvent[] = [
      // Whole note in m.1: should span from beat 0 notehead right up to m.1 barline (300)
      makeNote({
        id: 'whole_m1',
        measureIndex: 0,
        measureNumber: 1,
        beatInMeasure: 0,
        startBeat: 0,
        durationBeats: 4,
        soundingDurationBeats: 4,
        midi: 48,
        pitchName: 'C3',
        hand: 'LH',
      }),
      // Tied note starting at m.1 beat 2 and ringing 4 beats into m.2 beat 2 (same system!)
      makeNote({
        id: 'tied_across_bar',
        measureIndex: 0,
        measureNumber: 1,
        beatInMeasure: 2,
        startBeat: 2,
        durationBeats: 2,
        soundingDurationBeats: 4,
        midi: 64,
        pitchName: 'E4',
        hand: 'RH',
      }),
      // Tied continuation should NOT create a duplicate bar
      makeNote({
        id: 'tied_cont',
        measureIndex: 1,
        measureNumber: 2,
        beatInMeasure: 0,
        startBeat: 4,
        durationBeats: 2,
        soundingDurationBeats: 2,
        midi: 64,
        pitchName: 'E4',
        hand: 'RH',
        isTiedContinuation: true,
      }),
      // Note starting at m.2 beat 2 and tying past system end (beat 8 -> beat 10)
      makeNote({
        id: 'tied_past_sys',
        measureIndex: 1,
        measureNumber: 2,
        beatInMeasure: 2,
        startBeat: 6,
        durationBeats: 2,
        soundingDurationBeats: 4,
        midi: 67,
        pitchName: 'G4',
        hand: 'RH',
      }),
    ];

    const bars = buildSystemRollBars(sysMeasures, notes, 96, 520, true);
    expect(bars).toHaveLength(3);

    const whole = bars.find((b) => b.noteId === 'whole_m1')!;
    expect(whole.startX).toBeCloseTo(106.5, 1);
    expect(whole.endX).toBeCloseTo(298, 1);
    expect(whole.clippedLeft).toBe(false);
    expect(whole.clippedRight).toBe(false);

    const bridged = bars.find((b) => b.noteId === 'tied_across_bar')!;
    expect(bridged.startX).toBeCloseTo(206.5, 1);
    expect(bridged.endX).toBeCloseTo(420, 1); // cleanly crosses barline at 300 into m.2 beat 2!
    expect(bridged.clippedRight).toBe(false);

    const clipped = bars.find((b) => b.noteId === 'tied_past_sys')!;
    expect(clipped.clippedRight).toBe(true);
    expect(clipped.endX).toBeCloseTo(520, 1);
  });

  it('computes a readable vertical pitch range with minimum octave padding and bounded height', () => {
    const narrow = computePitchRange([
      {
        noteId: 'a',
        midi: 60,
        pitchName: 'C4',
        hand: 'RH',
        voiceIndex: 1,
        measureNumber: 1,
        beatInMeasure: 0,
        durationBeats: 1,
        startX: 100,
        endX: 140,
        clippedLeft: false,
        clippedRight: false,
      },
      {
        noteId: 'b',
        midi: 64,
        pitchName: 'E4',
        hand: 'RH',
        voiceIndex: 1,
        measureNumber: 1,
        beatInMeasure: 1,
        durationBeats: 1,
        startX: 145,
        endX: 185,
        clippedLeft: false,
        clippedRight: false,
      },
    ]);
    expect(narrow.semitoneCount).toBeGreaterThanOrEqual(14);
    expect(narrow.minMidi).toBeLessThan(60);
    expect(narrow.maxMidi).toBeGreaterThan(64);
    expect(narrow.totalHeight).toBeGreaterThanOrEqual(86);
    expect(narrow.totalHeight).toBeLessThanOrEqual(122);

    // Viewport-filling mode expands to fill available height under the sheet row cleanly
    const targetBoth = computeTargetPianoRollHeightSvg(620, 0.95, 'both');
    const targetSingle = computeTargetPianoRollHeightSvg(620, 0.95, 'RH');
    expect(targetBoth).toBeGreaterThan(320);
    expect(targetSingle).toBeGreaterThan(targetBoth);

    const wideFilled = computePitchRange(
      [
        {
          noteId: 'lo',
          midi: 48,
          pitchName: 'C3',
          hand: 'LH',
          voiceIndex: 2,
          measureNumber: 1,
          beatInMeasure: 0,
          durationBeats: 4,
          startX: 100,
          endX: 300,
          clippedLeft: false,
          clippedRight: false,
        },
        {
          noteId: 'hi',
          midi: 76,
          pitchName: 'E5',
          hand: 'RH',
          voiceIndex: 1,
          measureNumber: 1,
          beatInMeasure: 0,
          durationBeats: 1,
          startX: 100,
          endX: 150,
          clippedLeft: false,
          clippedRight: false,
        },
      ],
      130,
      targetBoth,
      14,
      true,
      22,
    );
    expect(wideFilled.totalHeight).toBe(targetBoth);
    expect(wideFilled.rowHeight).toBeGreaterThan(10);
  });

  it('keeps key height strictly constant across narrow and wide rows by showing extra unused keyboard', () => {
    const mkBar = (midi: number) => ({
      noteId: `b_${midi}`,
      midi,
      pitchName: 'C4',
      hand: 'RH' as const,
      voiceIndex: 1,
      measureNumber: 1,
      beatInMeasure: 0,
      durationBeats: 1,
      startX: 100,
      endX: 140,
      clippedLeft: false,
      clippedRight: false,
    });

    // Row 1 is very narrow (5 semitones: C4..F4); Row 2 is wide (3 octaves: C3..C6)
    const layouts = computeConstantPieceRollLayout(
      [
        [mkBar(60), mkBar(65)],
        [mkBar(48), mkBar(84)],
      ],
      340,
      11.5,
      6.5,
    );

    expect(layouts).toHaveLength(2);
    // Identical constant key size and total height on BOTH narrow and wide rows!
    expect(layouts[0].rowHeight).toBeCloseTo(layouts[1].rowHeight, 5);
    expect(layouts[0].semitoneCount).toBe(layouts[1].semitoneCount);
    expect(layouts[0].totalHeight).toBe(340);
    expect(layouts[1].totalHeight).toBe(340);
    // Narrow row shows plenty of extra unused keyboard instead of inflating key height
    expect(layouts[0].semitoneCount).toBeGreaterThanOrEqual(39);
    expect(layouts[0].minMidi).toBeLessThanOrEqual(47);
    expect(layouts[0].maxMidi).toBeGreaterThanOrEqual(85);
  });

  it('classifies Prelude in C tied dotted-quarter + 16th (1.75 beats) as a double-dotted quarter note', () => {
    // Prelude in C LH voice 2: 16th (0.25) tied to dotted quarter (1.5) = 1.75 beats -> double-dotted quarter!
    expect(classifyNoteDurationGlyph(0.25, 1.75)).toEqual({
      kind: 'quarter',
      dots: 2,
      triplet: false,
      tied: true,
    });
    expect(classifyNoteDurationGlyph(4, 4)).toEqual({
      kind: 'whole',
      dots: 0,
      triplet: false,
      tied: false,
    });
    expect(classifyNoteDurationGlyph(2, 3.5)).toEqual({
      kind: 'half',
      dots: 2,
      triplet: false,
      tied: true,
    });
    // Compound non-standard tie (e.g. half tied to eighth = 2.5 beats) uses compact fraction, never clipped decimal
    expect(classifyNoteDurationGlyph(2, 2.5)).toEqual({
      kind: 'half',
      dots: 0,
      triplet: false,
      tied: true,
      compoundBeatsLabel: '2½',
    });
  });
});

describe('Phase 1 practice precision engines', () => {
  it('scores Rhythm-Tap mode pitch-freely by hand, collapses simultaneous chord attacks to 1 tap, and emits timingPoints', () => {
    // Beat 0: LH chord (C3+G3) + RH note (E4); Beat 1: RH note (G4)
    const notes: NoteEvent[] = [
      makeNote({ id: 'lh_c', midi: 48, hand: 'LH', startBeat: 0, measureNumber: 1, beatInMeasure: 0 }),
      makeNote({ id: 'lh_g', midi: 55, hand: 'LH', startBeat: 0, measureNumber: 1, beatInMeasure: 0 }),
      makeNote({ id: 'rh_e', midi: 64, hand: 'RH', startBeat: 0, measureNumber: 1, beatInMeasure: 0 }),
      makeNote({ id: 'rh_g', midi: 67, hand: 'RH', startBeat: 1, measureNumber: 1, beatInMeasure: 1 }),
    ];

    const session = new RhythmScoringSession({
      notes,
      loopStartBeat: 0,
      bpm: 120, // 500ms per beat
      tempoPercent: 100,
      startMeasure: 1,
      endMeasure: 1,
      rhythmTapOnly: true,
      handFilter: 'both',
      splitMidi: 60,
    });

    // Tap arbitrary LH key (MIDI 41 < 60) at +10ms -> matches BOTH simultaneous LH chord notes!
    const fbLh = session.recordNoteOn(41, 10, 0.8);
    expect(fbLh).not.toBeNull();
    expect(fbLh!.status).toBe('hit');

    // Tap arbitrary RH key (MIDI 79 >= 60) at -15ms -> matches beat 0 RH note
    const fbRh1 = session.recordNoteOn(79, -15, 0.8);
    expect(fbRh1).not.toBeNull();
    expect(fbRh1!.status).toBe('hit');

    // Tap arbitrary RH key (MIDI 62 >= 60) slightly late (+115ms) for beat 1 (500ms -> 615ms)
    const fbRh2 = session.recordNoteOn(62, 615, 0.8);
    expect(fbRh2).not.toBeNull();
    expect(fbRh2!.status).toBe('late');

    const summary = session.finalize(90, 2000);
    expect(summary.rhythmTapOnly).toBe(true);
    expect(summary.hitCount).toBe(4); // all 4 notes matched cleanly (LH chord collapsed to 1 tap)
    expect(summary.wrongNoteCount).toBe(0);
    expect(summary.timingPoints).toBeDefined();
    expect(summary.timingPoints!.length).toBeGreaterThanOrEqual(3);
    expect(summary.timingPoints!.some((p) => p.status === 'late' && p.offsetMs > 80)).toBe(true);
  });

  it('formats Roman numeral harmony with inversions and secondary dominants in major and minor keys', () => {
    // C major (0 fifths): C maj = I, D min7/C = ii⁴₂, G7/B = V⁶₅, D7 = V⁷/V
    expect(formatRomanNumeral({ rootPc: 0, quality: 'maj', bassPc: 0 }, 0, false)).toBe('I');
    expect(formatRomanNumeral({ rootPc: 2, quality: 'min7', bassPc: 0 }, 0, false)).toBe('ii⁴₂');
    expect(formatRomanNumeral({ rootPc: 7, quality: 'dom7', bassPc: 11 }, 0, false)).toBe('V⁶₅');
    expect(formatRomanNumeral({ rootPc: 2, quality: 'dom7', bassPc: 2 }, 0, false)).toBe('V⁷/V');

    // C minor (-3 fifths): C min = i, F min = iv, G7 = V⁷, B dim7 = vii°⁷
    expect(formatRomanNumeral({ rootPc: 0, quality: 'min', bassPc: 0 }, -3, true)).toBe('i');
    expect(formatRomanNumeral({ rootPc: 5, quality: 'min', bassPc: 5 }, -3, true)).toBe('iv');
    expect(formatRomanNumeral({ rootPc: 7, quality: 'dom7', bassPc: 7 }, -3, true)).toBe('V⁷');
    expect(formatRomanNumeral({ rootPc: 11, quality: 'dim7', bassPc: 11 }, -3, true)).toBe('vii°⁷');

    // Detect C minor vs Eb major from title/notes
    const cMinNotes: NoteEvent[] = [
      makeNote({ midi: 48, startBeat: 0 }),
      makeNote({ midi: 60, startBeat: 0 }),
      makeNote({ midi: 63, startBeat: 1 }),
      makeNote({ midi: 71, startBeat: 2 }), // B natural leading tone!
      makeNote({ midi: 48, startBeat: 3 }),
    ];
    const mkScore = (title: string, fifths: number, notes: NoteEvent[]): ParsedScore => ({
      id: title,
      title,
      composer: 'Test',
      xmlText: '',
      defaultTempoBpm: 100,
      tempoEvents: [],
      keySignature: buildKeySignatureInfo(fifths),
      measures: [],
      notes,
      voices: [],
      minMidi: 48,
      maxMidi: 72,
      difficulty: analyzeDifficulty({ notes, bpm: 100, keySignature: buildKeySignatureInfo(fifths) }),
    });
    expect(detectIsMinorKey(mkScore('Fugue No. 2 in C Minor', -3, cMinNotes))).toBe(true);
    expect(
      detectIsMinorKey(mkScore('Prelude in C Major', 0, [makeNote({ midi: 60 }), makeNote({ midi: 64 })])),
    ).toBe(false);
  });

  it('selects the weakest phrase with a 1-bar lead-in and computes Mastery Ladder progress', () => {
    const measures: MeasureInfo[] = Array.from({ length: 8 }, (_, i) => ({
      index: i,
      number: i + 1,
      startBeat: i * 4,
      durationBeats: 4,
      timeSigBeats: 4,
      timeSigBeatType: 4,
      tempoBpm: 100,
      keyFifths: 0,
    }));

    const now = Date.now();
    const mkStat = (
      measureNumber: number,
      bestWaitScore: number,
      bestRhythmScore: number,
      bestTempoPercent: number,
      attempts: number,
      passedAttempts: number,
    ) => ({
      measureNumber,
      bestWaitScore,
      bestRhythmScore,
      bestTempoPercent,
      attempts,
      passedAttempts,
      lastPracticedAt: now,
    });

    const progress = {
      scoreId: 'test',
      updatedAt: now,
      measures: {
        1: mkStat(1, 98, 95, 100, 4, 4),
        2: mkStat(2, 96, 94, 100, 4, 4),
        3: mkStat(3, 95, 92, 95, 3, 3),
        4: mkStat(4, 94, 91, 90, 3, 3),
        5: mkStat(5, 45, 30, 60, 2, 0),
        6: mkStat(6, 50, 35, 60, 2, 0),
        7: mkStat(7, 60, 40, 60, 2, 0),
        8: mkStat(8, 92, 88, 90, 3, 2),
      },
    };

    const weakest = selectWeakestPhrase(measures, progress, 3);
    expect(weakest).not.toBeNull();
    // Weakest 3-bar core is mm.5-7 -> with 1-bar lead-in starts at m.4!
    expect(weakest!.startMeasure).toBe(4);
    expect(weakest!.endMeasure).toBe(7);

    // Ladder on mastered mm.1-4 should mark all steps done; on weak mm.5-7 should point to Wait/early steps
    const masteredLadder = computePhraseLadderState(measures, progress, 1, 4);
    expect(masteredLadder.steps.every((s) => s.done)).toBe(true);

    const weakLadder = computePhraseLadderState(measures, progress, 5, 7);
    expect(weakLadder.steps.find((s) => s.id === 'rhythm_target')!.done).toBe(false);
    expect(weakLadder.steps.some((s) => s.active)).toBe(true);
  });
});

describe('Phase 2 Key Warm-Up & Sight-Reading MusicXML generators', () => {
  const verifyVoiceMeasureDurations = (xml: string, expectedMeasureDivs: number, expectedBars: number) => {
    const measureBlocks = Array.from(xml.matchAll(/<measure number="(\d+)">([\s\S]*?)<\/measure>/g));
    expect(measureBlocks).toHaveLength(expectedBars);
    for (const [, mNum, body] of measureBlocks) {
      const voiceTotals: Record<string, number> = {};
      const noteBlocks = Array.from(body.matchAll(/<note>([\s\S]*?)<\/note>/g));
      for (const [, nBody] of noteBlocks) {
        if (/<chord\/>/.test(nBody)) continue;
        const durMatch = nBody.match(/<duration>(\d+)<\/duration>/);
        const voiceMatch = nBody.match(/<voice>(\d+)<\/voice>/);
        expect(durMatch, `m.${mNum} note missing duration`).not.toBeNull();
        expect(voiceMatch, `m.${mNum} note missing voice`).not.toBeNull();
        const v = voiceMatch![1];
        voiceTotals[v] = (voiceTotals[v] ?? 0) + Number(durMatch![1]);
      }
      expect(voiceTotals['1'], `m.${mNum} RH duration mismatch`).toBe(expectedMeasureDivs);
      expect(voiceTotals['2'], `m.${mNum} LH duration mismatch`).toBe(expectedMeasureDivs);
    }
  };

  it('generates canonically fingered Key Warm-Ups across major & harmonic minor keys with exact 4/4 bar durations', () => {
    // F major 1-octave scale: RH must use canonical 1-2-3-4-1-2-3-4 fingering (no thumb on Bb!)
    const fMajScale = generateKeyWarmupXml({
      keyFifths: -1,
      mode: 'major',
      kind: 'scale',
      octaves: 1,
      hands: 'both',
    });
    expect(fMajScale.keyLabel).toBe('F Major');
    verifyVoiceMeasureDurations(fMajScale.xml, 16, 4);
    const fMajRhFingers = Array.from(
      fMajScale.xml.matchAll(/<voice>1<\/voice>[\s\S]*?<fingering>(\d)<\/fingering>/g),
    ).map((m) => Number(m[1]));
    expect(fMajRhFingers.slice(0, 8)).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
    // Must spell Bb (B with alter -1), never A#
    expect(fMajScale.xml).toContain('<step>B</step>\n          <alter>-1</alter>');

    // C minor full routine (scale + arpeggio + cadence): must include harmonic minor raised leading tone B natural!
    const cMinFull = generateKeyWarmupXml({
      keyFifths: -3,
      mode: 'minor',
      kind: 'full',
      octaves: 1,
      hands: 'both',
    });
    expect(cMinFull.keyLabel).toBe('C Minor');
    verifyVoiceMeasureDurations(cMinFull.xml, 16, 10); // 4 scale + 2 arpeggio + 4 cadence
    expect(cMinFull.xml).toContain('<step>B</step>\n          <octave>'); // B natural (no alter)

    // Bb major 2-octave scale: exact 4 bars of 8ths
    const bbScale2 = generateKeyWarmupXml({
      keyFifths: -2,
      mode: 'major',
      kind: 'scale',
      octaves: 2,
      hands: 'both',
    });
    verifyVoiceMeasureDurations(bbScale2.xml, 16, 4);
  });

  it('generates deterministic unseen Sight-Reading pieces across Levels 1–4 and 4/4, 3/4, 6/8 with exact bar durations', () => {
    const cases = [
      { level: 1 as const, bars: 4 as const, timeSig: '4/4' as const, expectedDivs: 16, fifths: 0, mode: 'major' as const },
      { level: 2 as const, bars: 8 as const, timeSig: '3/4' as const, expectedDivs: 12, fifths: 1, mode: 'major' as const },
      { level: 3 as const, bars: 4 as const, timeSig: '6/8' as const, expectedDivs: 12, fifths: -2, mode: 'major' as const },
      { level: 4 as const, bars: 8 as const, timeSig: '4/4' as const, expectedDivs: 16, fifths: -3, mode: 'minor' as const },
    ];

    for (const c of cases) {
      const a = generateSightReadingXml({
        keyFifths: c.fifths,
        mode: c.mode,
        level: c.level,
        bars: c.bars,
        timeSig: c.timeSig,
        hands: 'both',
        seed: 424242,
      });
      const b = generateSightReadingXml({
        keyFifths: c.fifths,
        mode: c.mode,
        level: c.level,
        bars: c.bars,
        timeSig: c.timeSig,
        hands: 'both',
        seed: 424242,
      });
      // Deterministic for identical seed
      expect(a.xml).toBe(b.xml);
      verifyVoiceMeasureDurations(a.xml, c.expectedDivs, c.bars);
    }

    // Different seeds must produce fresh unseen music
    const first = generateSightReadingXml({
      keyFifths: 0,
      mode: 'major',
      level: 2,
      bars: 4,
      timeSig: '4/4',
      hands: 'both',
      seed: 101,
    });
    const second = generateSightReadingXml({
      keyFifths: 0,
      mode: 'major',
      level: 2,
      bars: 4,
      timeSig: '4/4',
      hands: 'both',
      seed: 202,
    });
    expect(first.xml).not.toBe(second.xml);
  });
});

describe('Phase 3 MIDI Flash Drills & Interval Leap Callouts', () => {
  it('generates and evaluates Key Signature, Scale Degree, Interval Ear, and Chord Ear questions via MIDI & choices', () => {
    const fixedRng = () => 0.25;

    // 1. Key Signature ID: accepts tonic in any octave
    const ksQ = generateFlashQuestion('key_sig', 'basic', fixedRng);
    expect(ksQ.staffKeyFifths).toBeDefined();
    expect(ksQ.choices).toHaveLength(4);
    const tonicPc = ksQ.expectedPitchClasses![0];
    expect(evaluateMidiNoteAnswer(ksQ, 48 + tonicPc)!.correct).toBe(true);
    expect(evaluateMidiNoteAnswer(ksQ, 60 + ((tonicPc + 1) % 12))!.correct).toBe(false);
    expect(evaluateChoiceAnswer(ksQ, ksQ.correctChoiceId).correct).toBe(true);

    // 2. Scale Degree Finder
    const sdQ = generateFlashQuestion('scale_degree', 'full', fixedRng);
    const degPc = sdQ.expectedPitchClasses![0];
    expect(evaluateMidiNoteAnswer(sdQ, 72 + degPc)!.correct).toBe(true);
    expect(evaluateMidiNoteAnswer(sdQ, 72 + ((degPc + 2) % 12))!.correct).toBe(false);

    // 3. Interval Ear Trainer: accepts exact target MIDI note
    const ivQ = generateFlashQuestion('interval_ear', 'basic', fixedRng);
    expect(ivQ.audioMidis).toHaveLength(2);
    expect(evaluateMidiNoteAnswer(ivQ, ivQ.expectedExactMidi!)!.correct).toBe(true);
    expect(evaluateMidiNoteAnswer(ivQ, ivQ.expectedExactMidi! + 1)!.correct).toBe(false);

    // 4. Chord Quality Ear Trainer: waits until enough unique pitch classes are played, then evaluates chord
    const chQ = generateFlashQuestion('chord_ear', 'basic', fixedRng);
    const pcs = chQ.expectedPitchClasses!;
    // Too few notes pressed yet -> returns null (still collecting chord)
    expect(evaluateMidiChordBuffer(chQ, [60 + pcs[0], 60 + pcs[1]])).toBeNull();
    // Exact chord pitch classes (even in another octave / inversion) -> correct!
    const playedChord = pcs.map((pc, i) => (i === 0 ? 72 + pc : 60 + pc));
    expect(evaluateMidiChordBuffer(chQ, playedChord)!.correct).toBe(true);
    // Wrong chord quality -> incorrect
    const wrongChord = [60 + pcs[0], 60 + ((pcs[1] + 1) % 12), 60 + pcs[2]];
    expect(evaluateMidiChordBuffer(chQ, wrongChord)!.correct).toBe(false);
  });

  it('formats melodic interval leaps >= 3 semitones and suppresses steps/unisons', () => {
    expect(formatIntervalLeapLabel(0)).toBeNull();
    expect(formatIntervalLeapLabel(1)).toBeNull();
    expect(formatIntervalLeapLabel(-2)).toBeNull();
    expect(formatIntervalLeapLabel(3)).toBe('+3');
    expect(formatIntervalLeapLabel(4)).toBe('+3');
    expect(formatIntervalLeapLabel(-7)).toBe('-5');
    expect(formatIntervalLeapLabel(12)).toBe('+8ve');
    expect(formatIntervalLeapLabel(-12)).toBe('-8ve');
    expect(formatIntervalLeapLabel(6)).toBe('+TT');
  });
});

describe('Phase A: Take Playback, Spaced-Repetition Decay & Syncopated Pedal Analyzer', () => {
  it('reconstructs sustain-extended sounding durations from recorded MIDI note/pedal events', () => {
    const notes = buildRecordedTakeNotes(
      [
        { type: 'sustain', timeSec: 0.0, sustainDown: true },
        { type: 'noteon', timeSec: 0.1, midi: 60, velocity: 0.7 },
        { type: 'noteoff', timeSec: 0.35, midi: 60 }, // key released, pedal keeps holding!
        { type: 'noteon', timeSec: 0.5, midi: 64, velocity: 0.8 },
        { type: 'noteoff', timeSec: 0.7, midi: 64 },
        { type: 'sustain', timeSec: 1.5, sustainDown: false }, // pedal releases BOTH C4 & E4 at 1.5s
      ],
      2.0,
    );
    expect(notes).toHaveLength(2);
    expect(notes[0].midi).toBe(60);
    expect(notes[0].durationSec).toBeCloseTo(1.4, 2);
    expect(notes[1].midi).toBe(64);
    expect(notes[1].durationSec).toBeCloseTo(1.0, 2);
  });

  it('flags mastered bars older than 7 days as Review Due and selects the oldest stale phrase', () => {
    const now = Date.now();
    const DAY = 86_400_000;
    const measures: MeasureInfo[] = Array.from({ length: 6 }, (_, i) => ({
      index: i,
      number: i + 1,
      startBeat: i * 4,
      durationBeats: 4,
      timeSigBeats: 4,
      timeSigBeatType: 4,
      tempoBpm: 100,
      keyFifths: 0,
    }));

    const freshStat = {
      measureNumber: 1,
      bestWaitScore: 95,
      bestRhythmScore: 92,
      bestTempoPercent: 95,
      attempts: 3,
      lastPracticedAt: now - 2 * DAY,
    };
    const staleStat = {
      measureNumber: 4,
      bestWaitScore: 96,
      bestRhythmScore: 94,
      bestTempoPercent: 100,
      attempts: 5,
      lastPracticedAt: now - 10 * DAY,
    };

    expect(computeMeasureFreshness(freshStat, now).isReviewDue).toBe(false);
    const staleF = computeMeasureFreshness(staleStat, now);
    expect(staleF.isReviewDue).toBe(true);
    expect(staleF.daysSince).toBeCloseTo(10, 1);

    const rec = selectReviewDuePhrase(
      measures,
      { scoreId: 'test', measures: { 1: freshStat, 4: staleStat } },
      now,
      3,
    );
    expect(rec).not.toBeNull();
    expect(rec!.startMeasure).toBe(3); // 1-bar lead-in before stale m.4
    expect(rec!.oldestDays).toBe(10);
  });

  it('classifies clean syncopated chord lifts vs. muddy pedal holds across chord changes', () => {
    const measures: MeasureInfo[] = [
      { index: 0, number: 1, startBeat: 0, durationBeats: 4, timeSigBeats: 4, timeSigBeatType: 4, tempoBpm: 80, keyFifths: 0 },
      { index: 1, number: 2, startBeat: 4, durationBeats: 4, timeSigBeats: 4, timeSigBeatType: 4, tempoBpm: 80, keyFifths: 0 },
      { index: 2, number: 3, startBeat: 8, durationBeats: 4, timeSigBeats: 4, timeSigBeatType: 4, tempoBpm: 80, keyFifths: 0 },
    ];
    const spans = [
      { measureNumber: 1, startBeatInMeasure: 0, endBeatInMeasure: 4, label: 'C maj', rootPc: 0, bassPc: 0, quality: 'maj' as const, confidence: 1, isArpeggiated: true },
      { measureNumber: 2, startBeatInMeasure: 0, endBeatInMeasure: 4, label: 'D min7', rootPc: 2, bassPc: 0, quality: 'min7' as const, confidence: 1, isArpeggiated: true },
      { measureNumber: 3, startBeatInMeasure: 0, endBeatInMeasure: 4, label: 'G7', rootPc: 7, bassPc: 11, quality: 'dom7' as const, confidence: 1, isArpeggiated: true },
    ];

    // Beat 4 (C -> Dm7): clean syncopated lift at beat 4.15 & re-press at 4.3
    // Beat 8 (Dm7 -> G7): muddy hold continuously held from 4.3 to 11.5!
    const analysis = evaluatePedalTimeline(
      [
        { beat: 0.2, timeSec: 0.1, down: true },
        { beat: 4.15, timeSec: 2.1, down: false },
        { beat: 4.3, timeSec: 2.2, down: true },
        { beat: 11.5, timeSec: 5.7, down: false },
      ],
      spans,
      measures,
      0,
      12,
    );

    expect(analysis.cleanChanges).toBe(1);
    expect(analysis.muddyChanges).toBe(1);
    expect(analysis.clarityScore).toBe(50);
    expect(analysis.segments.some((s) => s.status === 'harmonic_mud')).toBe(true);
    expect(analysis.segments.some((s) => s.status === 'clean_syncopated')).toBe(true);
  });
});

describe('Phase B: Bass Clef/Ledger Speed Drill & Chord Voice-Leading Lab', () => {
  it('computes accurate bass/treble staff positions, ledger lines, EMA reaction stats & spaced-repetition ranking', () => {
    const bassPool = getStaffNotePool('bass');
    const c2 = bassPool.find((n) => n.label === 'C2')!;
    const g2 = bassPool.find((n) => n.label === 'G2')!;
    const c4Bass = bassPool.find((n) => n.label === 'C4')!;
    expect(g2.staffPos).toBe(0); // bottom line of bass clef
    expect(getLedgerLinePositions(g2.staffPos)).toEqual([]);
    expect(c2.staffPos).toBe(-4);
    expect(c2.isLedger).toBe(true);
    expect(getLedgerLinePositions(c2.staffPos)).toEqual([-2, -4]);
    expect(c4Bass.staffPos).toBe(10); // Middle C above bass staff = 1 ledger line
    expect(getLedgerLinePositions(c4Bass.staffPos)).toEqual([10]);

    let store = recordStaffReaction({}, g2, 480, true);
    store = recordStaffReaction(store, c2, 2900, false); // slow + missed!
    const slowest = getSlowestStaffNotes('bass', store, 2);
    expect(slowest[0].label).toBe('C2');
    expect(slowest[0].emaMs).toBeGreaterThan(2000);

    // Picker never repeats the immediate previous note
    const next = pickNextStaffTarget('bass', store, 'bass:36', () => 0.1);
    expect(next.midi).not.toBe(36);
  });

  it('transposes chord progressions and rewards smooth inversions over jumpy root-position leaps', () => {
    // Classical I - IV - V7 - I in C major (0 fifths)
    const plan = buildProgressionPlan('classical_1451', 0);
    expect(plan.steps.map((s) => s.symbol)).toEqual(['C', 'F', 'G7', 'C']);

    // Step 0: C major (C4-E4-G4 = 60, 64, 67)
    const ev0 = evaluateVoiceLedChord(plan.steps[0], [60, 64, 67], null, 0)!;
    expect(ev0.correct).toBe(true);
    expect(ev0.smoothness).toBe('first');

    // Step 1 (F major): smooth 2nd inversion C4-F4-A4 (60, 65, 69) -> avg move = 1.0 st -> Smooth!
    const evSmooth = evaluateVoiceLedChord(plan.steps[1], [60, 65, 69], [60, 64, 67], 0)!;
    expect(evSmooth.correct).toBe(true);
    expect(evSmooth.smoothness).toBe('smooth');
    expect(evSmooth.score).toBe(100);

    // Step 1 (F major): jumpy root position F4-A4-C5 (65, 69, 72) -> > 4st jump -> Jumpy with inversion hint!
    const evJumpy = evaluateVoiceLedChord(plan.steps[1], [65, 69, 72], [60, 64, 67], 0)!;
    expect(evJumpy.correct).toBe(true);
    expect(evJumpy.smoothness).toBe('jumpy');
    expect(evJumpy.hint).toBeDefined();

    // Wrong chord (D minor instead of F major)
    const evWrong = evaluateVoiceLedChord(plan.steps[1], [62, 65, 69], [60, 64, 67], 0)!;
    expect(evWrong.correct).toBe(false);
  });
});

describe('Phase C: Hand Independence Lab & Guided Daily Session Planner', () => {
  it('evaluates RH/LH voicing balance, legato-vs-staccato articulation contrast, and 2:3 / 3:4 polyrhythm taps', () => {
    // Voicing balance: RH f (0.82 -> 104) vs LH p (0.42 -> 53) => +51 delta -> passes!
    const vPass = evaluateVoicingBalance([0.42, 0.44], [0.82, 0.8], 'rh_louder');
    expect(vPass.passed).toBe(true);
    expect(vPass.delta).toBeGreaterThanOrEqual(40);
    // Inverted dynamics when RH should lead -> fails
    const vFail = evaluateVoicingBalance([0.85], [0.45], 'rh_louder');
    expect(vFail.passed).toBe(false);

    // Articulation contrast: RH held 90%, LH bounced 32% -> passes!
    const aPass = evaluateArticulationContrast(
      [
        { hand: 'RH', holdRatio: 0.92 },
        { hand: 'RH', holdRatio: 0.88 },
        { hand: 'LH', holdRatio: 0.3 },
        { hand: 'LH', holdRatio: 0.34 },
      ],
      'rh_legato_lh_staccato',
    );
    expect(aPass.overallPassed).toBe(true);

    // Polyrhythm 2:3 (6 LCM ticks; LH at ticks 0,3; RH at ticks 0,2,4; cycle = 1200ms -> 200ms/tick)
    const spec = getPolyrhythmSpec('2:3');
    expect(spec.lcmTicks).toBe(6);
    const rhHit = evaluatePolyrhythmTap(spec, 'RH', 415, 1200); // tick 2 = 400ms -> +15ms
    expect(rhHit.onBeat).toBe(true);
    expect(rhHit.nearestTick).toBe(2);
    const lhMiss = evaluatePolyrhythmTap(spec, 'LH', 400, 1200); // LH expects 0 or 600ms -> -200ms off!
    expect(lhMiss.onBeat).toBe(false);
  });

  it('allocates exact 5/10/15-min daily session blocks and rolls consecutive-day streaks cleanly', () => {
    const plan10 = buildDailySessionPlan({
      minutes: 10,
      pieceTitle: 'Prelude in C',
      keyLabel: 'C Major',
      repertoireHint: 'Weakest bars mm.21-24',
    });
    expect(plan10).toHaveLength(4);
    expect(plan10.reduce((sum, b) => sum + b.durationSec, 0)).toBe(600);

    const day1 = new Date(2026, 11, 1, 10, 0, 0).getTime();
    const day2 = new Date(2026, 11, 2, 10, 0, 0).getTime();
    const day5 = new Date(2026, 11, 5, 10, 0, 0).getTime();

    const s0 = {
      dailyStreak: 0,
      lastSessionDate: null,
      todayDate: localDateStamp(day1),
      todayMinutes: 0,
      totalSessions: 0,
    };
    const s1 = applyCompletedDailySession(s0, 10, day1);
    expect(s1.dailyStreak).toBe(1);
    expect(s1.todayMinutes).toBe(10);

    // Same-day extra 5-min session adds minutes without double-incrementing streak
    const s1b = applyCompletedDailySession(s1, 5, day1 + 3600_000);
    expect(s1b.dailyStreak).toBe(1);
    expect(s1b.todayMinutes).toBe(15);

    // Next consecutive day increments streak -> 2
    const s2 = applyCompletedDailySession(s1b, 10, day2);
    expect(s2.dailyStreak).toBe(2);
    expect(s2.todayMinutes).toBe(10);

    // 3-day gap resets streak -> 1
    const s5 = applyCompletedDailySession(s2, 5, day5);
    expect(s5.dailyStreak).toBe(1);
  });
});
