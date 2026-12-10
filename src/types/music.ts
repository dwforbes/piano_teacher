import type { DifficultyReport } from '../engine/difficultyAnalyzer';

export type Hand = 'RH' | 'LH';
export type HandFilter = 'both' | Hand;

export interface TempoEvent {
  beat: number; // quarter-note beat offset from start of piece
  bpm: number; // quarter-note BPM
  measureNumber: number;
  label?: string;
}

export interface NoteEvent {
  id: string;
  measureIndex: number; // 0-based sequential measure index (matches OSMD)
  measureNumber: number; // 1-based display measure number
  /** Beat offset from start of measure in quarter-note beats */
  beatInMeasure: number;
  /** Beat offset from start of piece in quarter-note beats */
  startBeat: number;
  /** Duration of this written note in quarter-note beats */
  durationBeats: number;
  /** Sounding duration including tied continuations in quarter-note beats */
  soundingDurationBeats: number;
  midi: number;
  pitchName: string; // e.g., "C4", "Eb4"
  hand: Hand;
  staff: number; // 1-based staff number within part
  partIndex: number; // 0-based part index
  voiceKey: string; // canonical key e.g. "p0:v1"
  voiceIndex: number; // 1-based normalized voice index (1 = highest voice)
  isTiedContinuation: boolean;
  /** Expressive playback velocity (0.2..1.0) derived from score dynamics (pp..ff) */
  dynamicVelocity?: number;
  /** Explicit score-authored fingering from MusicXML (if present) */
  fingering?: string;
  /** Ergonomic auto-computed piano fingering fallback */
  autoFingering?: string;
}

export interface KeySignatureInfo {
  fifths: number; // -7..+7
  label: string; // e.g., "C minor (3♭)" or "D major (2♯)"
  relativeLabel: string; // e.g., "E♭ major / C minor"
  accidentalSymbol: '♯' | '♭' | '';
  /** Human-readable default note modifications, e.g. ["B → B♭", "E → E♭", "A → A♭"] */
  modifications: Array<{ natural: string; altered: string; midiPitchClass: number }>;
}

export interface MeasureInfo {
  index: number; // 0-based
  number: number; // 1-based display number
  startBeat: number; // in quarter-note beats
  durationBeats: number; // in quarter-note beats
  timeSigBeats: number;
  timeSigBeatType: number;
  tempoBpm: number;
  keyFifths: number;
}

export interface VoiceInfo {
  voiceKey: string;
  voiceIndex: number; // 1-based
  label: string;
  hand: Hand;
  color: string;
  noteCount: number;
  avgMidi: number;
}

export interface ParsedScore {
  id: string;
  title: string;
  composer: string;
  xmlText: string;
  defaultTempoBpm: number;
  /** Piecewise tempo map parsed from per-measure / mid-measure <sound tempo> & metronome markings */
  tempoEvents: TempoEvent[];
  keySignature: KeySignatureInfo;
  difficulty: DifficultyReport;
  measures: MeasureInfo[];
  notes: NoteEvent[];
  voices: VoiceInfo[];
  minMidi: number;
  maxMidi: number;
}

/** A group of simultaneously starting notes (for Wait Mode & cursor stepping) */
export interface ChordSlice {
  index: number;
  measureIndex: number;
  measureNumber: number;
  beatInMeasure: number;
  startBeat: number;
  notes: NoteEvent[];
}

export type PracticeMode = 'wait' | 'rhythm' | 'listen';

export type HintMode = 'always' | 'fade' | 'hesitation' | 'off';

export type ColorMode = 'hand' | 'voice';

export interface LoopRange {
  startMeasure: number; // 1-based inclusive
  endMeasure: number; // 1-based inclusive
}

export interface NoteHitFeedback {
  noteId: string;
  midi: number;
  status: 'hit' | 'early' | 'late' | 'missed';
  offsetMs: number; // negative = early, positive = late
}

export type SheetNoteStatus = 'correct' | 'warn' | 'wrong';
export type SheetHoldStatus = 'short' | 'long';

export interface SheetNoteMark {
  measureNumber: number;
  beatInMeasure: number;
  midi: number;
  status: SheetNoteStatus;
  /** Optional hold/duration feedback badge drawn below the notehead ('short' = cut early, 'long' = held too long) */
  hold?: SheetHoldStatus;
}

export interface SheetPhantomNote {
  id: string;
  measureNumber: number;
  beatInMeasure: number;
  playedMidi: number;
  hand: Hand;
}

export interface TimingBiasPoint {
  measureNumber: number;
  beatInMeasure: number;
  offsetMs: number;
  hand: Hand;
  status: 'hit' | 'early' | 'late' | 'missed';
}

export type MasteryLadderStage =
  | 'lh'
  | 'rh'
  | 'wait_both'
  | 'rhythm_slow'
  | 'rhythm_target'
  | 'mastered';

export interface LoopAttemptSummary {
  timestamp: number;
  mode: PracticeMode;
  rhythmTapOnly?: boolean;
  startMeasure: number;
  endMeasure: number;
  tempoPercent: number;
  bpm: number;
  expectedCount: number;
  hitCount: number;
  missedCount: number;
  wrongNoteCount: number;
  pitchAccuracy: number; // 0-100
  timingScore: number; // 0-100 (100 in wait mode)
  /** Note hold / articulation accuracy (0–100): holding sustained notes & lifting cleanly */
  holdScore: number;
  earlyReleaseCount: number;
  overheldCount: number;
  /** Optional velocity-based Touch / Dynamics score (0–100) — never reduces overall pass score */
  touchScore?: number;
  touchMode?: 'dynamics' | 'evenness';
  touchHint?: string;
  overallScore: number; // 0-100
  avgOffsetMs: number; // signed average offset
  meanAbsOffsetMs: number;
  passed: boolean;
  measureScores: Record<number, number>; // measureNumber -> 0-100
  /** Chronological per-note timing offsets for the Rushing vs. Dragging Timing Bias Strip */
  timingPoints?: TimingBiasPoint[];
}

export interface ColdRunRecord {
  timestamp: number;
  overallScore: number;
  pitchAccuracy: number;
  timingScore: number;
  tempoPercent: number;
  bpm: number;
}

export interface RecordedTakeNote {
  midi: number;
  startSec: number;
  durationSec: number;
  velocity: number;
}

export interface RecordedPedalEvent {
  beat: number;
  timeSec: number;
  down: boolean;
}

export interface RecordedTake {
  scoreId: string;
  startMeasure: number;
  endMeasure: number;
  bpm: number;
  tempoPercent: number;
  durationSec: number;
  userNotes: RecordedTakeNote[];
  referenceNotes: RecordedTakeNote[];
}

export type PedalSegmentStatus = 'clean_syncopated' | 'harmonic_mud' | 'dry_gap' | 'pedal_up';

export interface MeasureMastery {
  measureNumber: number;
  bestWaitScore: number;
  bestRhythmScore: number;
  bestTempoPercent: number;
  attempts: number;
  lastPracticedAt: number;
}

export interface ScoreProgress {
  scoreId: string;
  measures: Record<number, MeasureMastery>;
  coldRuns?: ColdRunRecord[];
}

export interface KeyRangeConfig {
  label: string;
  minMidi: number;
  maxMidi: number;
}

export const KEY_RANGES: Record<'61' | '76' | '88', KeyRangeConfig> = {
  '61': { label: '61-Key (Alesis QX61: C2–C7)', minMidi: 36, maxMidi: 96 },
  '76': { label: '76-Key (E1–G7)', minMidi: 28, maxMidi: 103 },
  '88': { label: '88-Key (A0–C8)', minMidi: 21, maxMidi: 108 },
};

export const VOICE_COLORS = [
  '#38bdf8', // Voice 1 (Soprano) - Sky
  '#a78bfa', // Voice 2 (Alto) - Violet
  '#34d399', // Voice 3 (Tenor 1) - Emerald
  '#fbbf24', // Voice 4 (Tenor 2) - Amber
  '#fb7185', // Voice 5 (Baritone) - Rose
  '#f97316', // Voice 6 (Bass) - Orange
  '#2dd4bf', // Voice 7 - Teal
  '#e879f9', // Voice 8 - Fuchsia
];

export const HAND_COLORS: Record<Hand, string> = {
  RH: '#38bdf8', // Sky Blue
  LH: '#a78bfa', // Violet
};
