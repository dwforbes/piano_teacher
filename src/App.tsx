import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Gamepad2,
  GraduationCap,
  Hand as HandIcon,
  Headphones,
  Keyboard,
  Layers,
  Music,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Sliders,
  Sparkles,
  Upload,
  Usb,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ChordSlice,
  ColorMode,
  Hand,
  HandFilter,
  HintMode,
  KEY_RANGES,
  LoopAttemptSummary,
  NoteEvent,
  ParsedScore,
  PracticeMode,
  RecordedPedalEvent,
  RecordedTake,
  RecordedTakeNote,
  ScoreProgress,
  SheetHoldStatus,
  SheetNoteMark,
  SheetNoteStatus,
  SheetPhantomNote,
} from './types/music';
import {
  buildChordSlices,
  buildSheetXmlWithFingerings,
  extractMusicXmlFromFile,
  getSustainedNotesAtBeat,
  midiToPitchName,
  parseMusicXml,
} from './engine/musicXmlParser';
import {
  MidiDeviceInfo,
  MidiNoteEvent,
  MidiRawSignal,
  MidiStatus,
  midiManager,
} from './engine/midiManager';
import {
  MIDI_ACTION_DEFS,
  MidiActionId,
  MidiBindingsMap,
  isNoteBoundToAction,
  loadMidiBindings,
  matchMidiActions,
  resetMidiBindings,
  saveMidiBindings,
  signalToBindingSpec,
} from './engine/midiBindings';
import {
  INSTRUMENT_OPTIONS,
  SoundInstrumentId,
  audioEngine,
} from './engine/audioEngine';
import {
  ReferencePitchId,
  TEMPERAMENT_MAP,
  TEMPERAMENT_OPTIONS,
  TemperamentId,
} from './engine/temperament';
import {
  RhythmScoringSession,
  VelocitySample,
  buildWaitModeSummary,
  velocityToDynamicLabel,
} from './engine/scoringEngine';
import { TempoMap } from './engine/tempoMap';
import { analyzeDifficulty } from './engine/difficultyAnalyzer';
import { analyzeScoreChords, detectIsMinorKey } from './engine/chordAnalyzer';
import {
  GeneratedExercise,
  SightReadingOptions,
  generateKeyWarmupXml,
  generateSightReadingXml,
  getKeyDisplayLabel,
} from './engine/exerciseGenerator';
import {
  PatternOccurrence,
  RecurringPattern,
  analyzeScoreStructure,
} from './engine/structureAnalyzer';
import {
  clearScoreProgress,
  loadScoreProgress,
  recordAttemptProgress,
  recordColdRun,
  selectReviewDuePhrase,
  selectWeakestPhrase,
} from './engine/progressStore';
import {
  DailyDurationMinutes,
  DailySessionBlock,
  DailySessionStats,
  applyCompletedDailySession,
  loadDailySessionStats,
  saveDailySessionStats,
} from './engine/dailySessionStore';
import {
  RawTakeEvent,
  TakePlaybackMode,
  buildRecordedTakeNotes,
  takePlayer,
} from './engine/takePlayer';
import { loadUserSettings, saveUserSettings } from './engine/settingsStore';
import { STARTER_SCORES, loadStarterScoreXml } from './scores/starterScores';
import { SheetMusicViewer } from './components/SheetMusicViewer';
import { PianoKeyboard } from './components/PianoKeyboard';
import { MasteryHeatmap } from './components/MasteryHeatmap';
import { StructureExplorer } from './components/StructureExplorer';
import { TimingBiasStrip } from './components/TimingBiasStrip';
import { PedalRibbon } from './components/PedalRibbon';
import { TrainingStudio, TrainingTab } from './components/TrainingStudio';
import { FlashDrillsPanel } from './components/FlashDrillsPanel';
import { VoiceLeadingPanel } from './components/VoiceLeadingPanel';
import { HandIndependencePanel } from './components/HandIndependencePanel';
import { DailySessionPanel } from './components/DailySessionPanel';
import { ToolbarPopover, ToolbarToggleRow } from './components/ToolbarPopover';

export function App() {
  // Load persisted studio settings once on boot
  const initialSettings = useMemo(() => loadUserSettings(), []);

  const initialInlineStarter = useMemo(() => {
    const saved = STARTER_SCORES.find((s) => s.id === initialSettings.selectedStarterId);
    if (saved?.xml) return saved;
    return STARTER_SCORES[0];
  }, [initialSettings.selectedStarterId]);

  // ---- Score state ----
  const [selectedStarterId, setSelectedStarterId] = useState<string>(() => {
    const saved = STARTER_SCORES.find((s) => s.id === initialSettings.selectedStarterId);
    return saved ? saved.id : STARTER_SCORES[0].id;
  });
  const [score, setScore] = useState<ParsedScore>(() =>
    parseMusicXml(initialInlineStarter.xml ?? '', initialInlineStarter.id),
  );
  const [loadingScore, setLoadingScore] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<ScoreProgress>(() =>
    loadScoreProgress(initialInlineStarter.id),
  );

  // ---- MIDI & Audio state ----
  const [midiStatus, setMidiStatus] = useState<MidiStatus>('idle');
  const [midiDevices, setMidiDevices] = useState<MidiDeviceInfo[]>([]);
  const [selectedMidiId, setSelectedMidiId] = useState<string | null>(null);
  const [midiSysexEnabled, setMidiSysexEnabled] = useState(false);
  const [midiError, setMidiError] = useState<string | undefined>();
  const [midiBindings, setMidiBindings] = useState<MidiBindingsMap>(() => loadMidiBindings());
  const [showMidiMap, setShowMidiMap] = useState(false);
  const [learningAction, setLearningAction] = useState<MidiActionId | null>(null);
  const [lastRawMidi, setLastRawMidi] = useState<MidiRawSignal | null>(null);
  const [midiActionToast, setMidiActionToast] = useState<string | null>(null);
  const [instrumentId, setInstrumentId] = useState<SoundInstrumentId>(initialSettings.instrumentId);
  const [pendingInstrumentId, setPendingInstrumentId] = useState<SoundInstrumentId | null>(null);
  const instrumentReqGenRef = useRef(0);
  const [volume, setVolume] = useState<number>(initialSettings.volume);
  const lastNonZeroVolumeRef = useRef<number>(
    initialSettings.volume > 0.05 ? initialSettings.volume : 0.75,
  );
  const [temperamentId, setTemperamentId] = useState<TemperamentId>(initialSettings.temperamentId);
  const [referencePitch, setReferencePitch] = useState<ReferencePitchId>(
    initialSettings.referencePitch,
  );
  const [loadingInstrument, setLoadingInstrument] = useState(false);

  // ---- Practice settings ----
  const [mode, setMode] = useState<PracticeMode>(initialSettings.mode);
  const [isPlaying, setIsPlaying] = useState(false);
  const [startMeasure, setStartMeasure] = useState(1);
  const [endMeasure, setEndMeasure] = useState(4);
  const [loopRepeat, setLoopRepeat] = useState(initialSettings.loopRepeat);
  const [focusLoopOnly, setFocusLoopOnly] = useState(initialSettings.focusLoopOnly);
  const [tempoPercent, setTempoPercent] = useState(initialSettings.tempoPercent);
  const [metronomeOn, setMetronomeOn] = useState(initialSettings.metronomeOn);
  const [metronomeSubdivide, setMetronomeSubdivide] = useState(initialSettings.metronomeSubdivide);
  const [metronomeDropout, setMetronomeDropout] = useState(initialSettings.metronomeDropout);
  const [countInOn, setCountInOn] = useState(initialSettings.countInOn);
  const [backingOn, setBackingOn] = useState(initialSettings.backingOn);
  const [autoRampOn, setAutoRampOn] = useState(initialSettings.autoRampOn);
  const [autoWeanHints, setAutoWeanHints] = useState(initialSettings.autoWeanHints);
  const [rhythmTapOnly, setRhythmTapOnly] = useState(initialSettings.rhythmTapOnly);
  const [waitPaced, setWaitPaced] = useState(initialSettings.waitPaced);
  const [enforceSustainHold, setEnforceSustainHold] = useState(initialSettings.enforceSustainHold);
  const [trackTouch, setTrackTouch] = useState(initialSettings.trackTouch);
  const [expressiveTempo, setExpressiveTempo] = useState(initialSettings.expressiveTempo);
  const [streakTarget] = useState(3);

  // ---- Visual & Keyboard settings ----
  const [keyRangeKey, setKeyRangeKey] = useState<'61' | '76' | '88'>(initialSettings.keyRangeKey);
  const [colorMode, setColorMode] = useState<ColorMode>(initialSettings.colorMode);
  const [hintMode, setHintMode] = useState<HintMode>(initialSettings.hintMode);
  const [hintOpacity, setHintOpacity] = useState(initialSettings.hintOpacity);
  const [showNoteLabels, setShowNoteLabels] = useState(initialSettings.showNoteLabels);
  const [showKeySigMarks, setShowKeySigMarks] = useState(initialSettings.showKeySigMarks);
  const [showAutoFingering, setShowAutoFingering] = useState(initialSettings.showAutoFingering);
  const [showScoreFingerings, setShowScoreFingerings] = useState(initialSettings.showScoreFingerings);
  const [showChordHints, setShowChordHints] = useState(initialSettings.showChordHints);
  const [showRomanNumerals, setShowRomanNumerals] = useState(initialSettings.showRomanNumerals);
  const [lookAheadMode, setLookAheadMode] = useState(initialSettings.lookAheadMode);
  const [showIntervalTags, setShowIntervalTags] = useState(initialSettings.showIntervalTags);
  const [showPedalGuide, setShowPedalGuide] = useState(initialSettings.showPedalGuide);
  const [showPianoRoll, setShowPianoRoll] = useState(initialSettings.showPianoRoll);
  const [showTimingBias, setShowTimingBias] = useState(true);
  const [sustainDown, setSustainDown] = useState(false);
  const [pedalEvents, setPedalEvents] = useState<RecordedPedalEvent[]>([]);
  const [lastRecordedTake, setLastRecordedTake] = useState<RecordedTake | null>(null);
  const [takePlaybackMode, setTakePlaybackMode] = useState<TakePlaybackMode>('idle');
  const [isColdRunActive, setIsColdRunActive] = useState(false);
  const isColdRunActiveRef = useRef(false);
  isColdRunActiveRef.current = isColdRunActive;
  const coldRunSavedRef = useRef<{
    startMeasure: number;
    endMeasure: number;
    mode: PracticeMode;
    hintMode: HintMode;
    loopRepeat: boolean;
    tempoPercent: number;
    focusLoopOnly: boolean;
  } | null>(null);
  const rawTakeEventsRef = useRef<RawTakeEvent[]>([]);
  const referenceTakeNotesRef = useRef<RecordedTakeNote[]>([]);
  const pedalEventsRef = useRef<RecordedPedalEvent[]>([]);
  const [showDifficultyDetails, setShowDifficultyDetails] = useState(false);
  const [showStructurePanel, setShowStructurePanel] = useState(false);
  const [showTrainingStudio, setShowTrainingStudio] = useState(false);
  const [trainingTab, setTrainingTab] = useState<TrainingTab>('daily');
  const [dailyStats, setDailyStats] = useState<DailySessionStats>(() => loadDailySessionStats());
  const [activeDailySession, setActiveDailySession] = useState<{
    minutes: DailyDurationMinutes;
    blocks: DailySessionBlock[];
    blockIdx: number;
    remainingSec: number;
  } | null>(null);
  const [flashMidiEvent, setFlashMidiEvent] = useState<{
    midi: number;
    velocity?: number;
    seq: number;
  } | null>(null);
  const [flashMidiRelease, setFlashMidiRelease] = useState<{
    midi: number;
    seq: number;
  } | null>(null);
  const flashMidiSeqRef = useRef(0);
  const flashReleaseSeqRef = useRef(0);
  const isTrainingMidiInteractiveRef = useRef(false);
  isTrainingMidiInteractiveRef.current =
    showTrainingStudio &&
    (trainingTab === 'flash' || trainingTab === 'voice_leading' || trainingTab === 'independence');
  const [activeTraining, setActiveTraining] = useState<{
    kind: 'warmup' | 'sightread';
    subtitle: string;
    sightReadOpts?: SightReadingOptions;
    originalTitle: string;
  } | null>(null);
  const savedRepertoireRef = useRef<{
    score: ParsedScore;
    starterId: string;
    startMeasure: number;
    endMeasure: number;
    handFilter: HandFilter;
    hintMode: HintMode;
    showScoreFingerings: boolean;
  } | null>(null);
  const [pinnedPatternId, setPinnedPatternId] = useState<string | null>(null);
  const [hoveredPatternId, setHoveredPatternId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(initialSettings.zoom);

  // ---- Hand & Voice isolation ----
  const [handFilter, setHandFilter] = useState<HandFilter>(initialSettings.handFilter);
  const activeHands = useMemo<Record<Hand, boolean>>(
    () => ({ RH: handFilter !== 'LH', LH: handFilter !== 'RH' }),
    [handFilter],
  );
  const [activeVoiceKeys, setActiveVoiceKeys] = useState<Set<string>>(
    () => new Set(score.voices.map((v) => v.voiceKey)),
  );

  // ---- Live execution & feedback UI state ----
  const [pressedMidis, setPressedMidis] = useState<Set<number>>(new Set());
  const [pedalHeldMidis, setPedalHeldMidis] = useState<Set<number>>(new Set());
  const pressedMidisRef = useRef<Set<number>>(new Set());
  const pedalHeldMidisRef = useRef<Set<number>>(new Set());
  const sustainDownRef = useRef<boolean>(false);
  const [wrongMidiFlash, setWrongMidiFlash] = useState<Set<number>>(new Set());
  const [correctMidiFlash, setCorrectMidiFlash] = useState<Set<number>>(new Set());
  const [cursorPos, setCursorPos] = useState<{ measure: number; beat: number }>({
    measure: 1,
    beat: 0,
  });
  const [currentSliceIdx, setCurrentSliceIdx] = useState(0);
  const [inspectedSlice, setInspectedSlice] = useState<{
    slice: ChordSlice;
    nextSlice?: ChordSlice;
    sustained: NoteEvent[];
  } | null>(null);
  const [countInDisplay, setCountInDisplay] = useState<number | null>(null);
  const [hesitationRevealed, setHesitationRevealed] = useState(false);
  const [liveTimingNote, setLiveTimingNote] = useState<{
    text: string;
    tone: 'good' | 'warn' | 'bad';
  } | null>(null);
  const [sheetNoteMarks, setSheetNoteMarks] = useState<SheetNoteMark[]>([]);
  const [sheetPhantomNotes, setSheetPhantomNotes] = useState<SheetPhantomNote[]>([]);
  const [lastTouchVel, setLastTouchVel] = useState<{
    vel: number;
    midiVel: number;
    dyn: string;
  } | null>(null);
  const liveTimingTimerRef = useRef<number | null>(null);
  const waitPassFinishedRef = useRef<boolean>(false);
  const [lastSummary, setLastSummary] = useState<LoopAttemptSummary | null>(null);
  const [streak, setStreak] = useState(0);
  const [rampBanner, setRampBanner] = useState<string | null>(null);
  const [loopIteration, setLoopIteration] = useState(0);
  const [noteProgress, setNoteProgress] = useState<{
    progress: number; // 0..1
    phase: 'idle' | 'waiting' | 'holding' | 'rhythm';
    label: string;
    holdingMidis: Set<number>;
    beatLabel: string;
  }>({
    progress: 0,
    phase: 'idle',
    label: '',
    holdingMidis: new Set(),
    beatLabel: '',
  });

  // ---- Derived slices & bounds ----
  const maxMeasureNum = score.measures.length > 0 ? score.measures[score.measures.length - 1].number : 1;
  const effectiveBpm = Math.max(20, Math.round(score.defaultTempoBpm * (tempoPercent / 100)));

  const activeSlices = useMemo(
    () => buildChordSlices(score, startMeasure, endMeasure, activeHands, activeVoiceKeys),
    [score, startMeasure, endMeasure, activeHands, activeVoiceKeys],
  );

  const loopNotesActive = useMemo(
    () =>
      score.notes.filter(
        (n) =>
          !n.isTiedContinuation &&
          n.measureNumber >= startMeasure &&
          n.measureNumber <= endMeasure &&
          activeHands[n.hand] &&
          activeVoiceKeys.has(n.voiceKey),
      ),
    [score, startMeasure, endMeasure, activeHands, activeVoiceKeys],
  );

  const noteById = useMemo(() => {
    const map = new Map<string, NoteEvent>();
    for (const n of score.notes) {
      map.set(n.id, n);
    }
    return map;
  }, [score.notes]);

  // Backing notes only include muted voices within the active hand(s);
  // in Single-Hand mode (RH Only / LH Only), the hidden hand is completely removed from playback.
  const loopNotesBacking = useMemo(
    () =>
      score.notes.filter(
        (n) =>
          !n.isTiedContinuation &&
          n.measureNumber >= startMeasure &&
          n.measureNumber <= endMeasure &&
          activeHands[n.hand] &&
          !activeVoiceKeys.has(n.voiceKey),
      ),
    [score, startMeasure, endMeasure, activeHands, activeVoiceKeys],
  );

  const pianoRollNotes = useMemo(
    () =>
      score.notes.filter(
        (n) => !n.isTiedContinuation && activeHands[n.hand] && activeVoiceKeys.has(n.voiceKey),
      ),
    [score.notes, activeHands, activeVoiceKeys],
  );

  // Build display MusicXML with fingerings injected/stripped above each clef
  // and pruned to a single staff/hand when RH Only or LH Only is selected.
  const sheetXml = useMemo(
    () =>
      buildSheetXmlWithFingerings(score.xmlText, score.notes, {
        showOnScore: showScoreFingerings,
        includeAuto: showAutoFingering,
        handFilter,
      }),
    [score.xmlText, score.notes, showScoreFingerings, showAutoFingering, handFilter],
  );

  // Analyze high-confidence harmonic chord spans across the piece for arched sight-reading hints
  const chordSpans = useMemo(() => analyzeScoreChords(score), [score]);
  const scoreIsMinor = useMemo(() => detectIsMinorKey(score), [score]);

  // Analyze repeating sections (Both/RH/LH) and transposed/cross-hand motifs for learning strategy
  const structureReport = useMemo(() => analyzeScoreStructure(score), [score]);

  const highlightedPattern = useMemo<RecurringPattern | null>(() => {
    const activeId = hoveredPatternId ?? pinnedPatternId;
    if (!activeId) return null;
    return structureReport.patterns.find((p) => p.id === activeId) ?? null;
  }, [hoveredPatternId, pinnedPatternId, structureReport.patterns]);

  // Live practice-adjusted difficulty (reflects your current loop, tempo %, and active hands/voices!)
  const practiceDifficulty = useMemo(
    () =>
      analyzeDifficulty({
        notes: loopNotesActive,
        bpm: effectiveBpm,
        keySignature: score.keySignature,
      }),
    [loopNotesActive, effectiveBpm, score.keySignature],
  );

  // ---- Hot-path refs for MIDI & rAF ----
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const modeRef = useRef(mode);
  modeRef.current = mode;

  const slicesRef = useRef(activeSlices);
  slicesRef.current = activeSlices;

  const sliceIdxRef = useRef(currentSliceIdx);
  sliceIdxRef.current = currentSliceIdx;

  const tempoPercentRef = useRef(tempoPercent);
  tempoPercentRef.current = tempoPercent;

  const autoRampRef = useRef(autoRampOn);
  autoRampRef.current = autoRampOn;

  const autoWeanHintsRef = useRef(autoWeanHints);
  autoWeanHintsRef.current = autoWeanHints;

  const rhythmTapOnlyRef = useRef(rhythmTapOnly);
  rhythmTapOnlyRef.current = rhythmTapOnly;

  const streakRef = useRef(streak);
  streakRef.current = streak;

  const backingOnRef = useRef(backingOn);
  backingOnRef.current = backingOn;

  const hintModeRef = useRef(hintMode);
  hintModeRef.current = hintMode;

  const hintOpacityRef = useRef(hintOpacity);
  hintOpacityRef.current = hintOpacity;

  const waitPacedRef = useRef(waitPaced);
  waitPacedRef.current = waitPaced;

  const enforceSustainHoldRef = useRef(enforceSustainHold);
  enforceSustainHoldRef.current = enforceSustainHold;

  const loopNotesActiveRef = useRef(loopNotesActive);
  loopNotesActiveRef.current = loopNotesActive;

  const loopRepeatRef = useRef(loopRepeat);
  loopRepeatRef.current = loopRepeat;

  const midiBindingsRef = useRef(midiBindings);
  midiBindingsRef.current = midiBindings;

  const learningActionRef = useRef(learningAction);
  learningActionRef.current = learningAction;

  const lastMidiActionTimeRef = useRef<Record<string, number>>({});
  const midiToastTimerRef = useRef<number | null>(null);

  // Monotonic generation counter to guarantee ZERO orphaned rAF loops or audio overlaps
  const playbackGenRef = useRef(0);

  const satisfiedInSliceRef = useRef<Set<number>>(new Set());
  const waitWrongCountRef = useRef(0);
  const waitMeasureWrongRef = useRef<Record<number, number>>({});
  const waitSustainedChecksRef = useRef(0);
  const waitEarlyReleaseCountRef = useRef(0);
  const waitOverheldKeysRef = useRef<Set<string>>(new Set());
  const waitVelocitySamplesRef = useRef<VelocitySample[]>([]);
  const lastPlayedNoteByMidiRef = useRef<Map<number, NoteEvent>>(new Map());
  const waitHoldRef = useRef<{
    completedMidis: Set<number>;
    nextSliceIdx: number;
    startedAtMs: number;
    durationMs: number;
  } | null>(null);
  const recentCompletedRef = useRef<{ midis: Set<number>; atMs: number } | null>(null);
  const waitRafRef = useRef<number | null>(null);
  const rhythmSessionRef = useRef<RhythmScoringSession | null>(null);
  const loopAudioStartSecRef = useRef<number>(0);
  const currentTimedBeatRef = useRef<number | null>(null);
  const inCountInRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const restartLoopFnRef = useRef<((overrideTempoPercent?: number, resumeFromBeat?: number) => void) | null>(null);

  // Helper to show a live timing/wrong-key pill that auto-clears after N beats (default 2 beats)
  const setTimedLiveNote = useCallback(
    (
      next: { text: string; tone: 'good' | 'warn' | 'bad' } | null,
      autoClearBeats?: number,
    ) => {
      if (liveTimingTimerRef.current !== null) {
        window.clearTimeout(liveTimingTimerRef.current);
        liveTimingTimerRef.current = null;
      }
      setLiveTimingNote(next);
      if (!next) return;

      const beatsToHold = autoClearBeats ?? (next.tone === 'bad' || next.tone === 'warn' ? 2 : 0);
      if (beatsToHold > 0) {
        const msPerBeat = 60000 / Math.max(20, effectiveBpm);
        const timeoutMs = Math.min(2800, Math.max(850, Math.round(beatsToHold * msPerBeat)));
        liveTimingTimerRef.current = window.setTimeout(() => {
          liveTimingTimerRef.current = null;
          setLiveTimingNote(null);
        }, timeoutMs);
      }
    },
    [effectiveBpm],
  );

  const clearSheetFeedback = useCallback(() => {
    setSheetNoteMarks([]);
    setSheetPhantomNotes([]);
    waitPassFinishedRef.current = false;
    lastPlayedNoteByMidiRef.current.clear();
  }, []);

  const recordSheetNoteHold = useCallback(
    (measureNumber: number, beatInMeasure: number, midi: number, hold: SheetHoldStatus) => {
      setSheetNoteMarks((prev) => {
        const beatKey = Math.round(beatInMeasure * 24);
        const idx = prev.findIndex(
          (m) =>
            m.measureNumber === measureNumber &&
            Math.round(m.beatInMeasure * 24) === beatKey &&
            m.midi === midi,
        );
        if (idx >= 0) {
          const cur = prev[idx];
          if (cur.hold === hold) return prev;
          const next = prev.slice();
          next[idx] = { ...cur, hold };
          return next;
        }
        return [...prev, { measureNumber, beatInMeasure, midi, status: 'correct', hold }];
      });
    },
    [],
  );

  const noteByIdRef = useRef(noteById);
  noteByIdRef.current = noteById;
  const recordSheetNoteHoldRef = useRef(recordSheetNoteHold);
  recordSheetNoteHoldRef.current = recordSheetNoteHold;

  const recordSheetNoteMark = useCallback(
    (measureNumber: number, beatInMeasure: number, midi: number, status: SheetNoteStatus) => {
      setSheetNoteMarks((prev) => {
        const beatKey = Math.round(beatInMeasure * 24);
        const idx = prev.findIndex(
          (m) =>
            m.measureNumber === measureNumber &&
            Math.round(m.beatInMeasure * 24) === beatKey &&
            m.midi === midi,
        );
        if (idx >= 0) {
          const cur = prev[idx];
          // Preserve 'wrong' if the player already slipped on this note before recovering
          if (cur.status === 'wrong' && status !== 'wrong') return prev;
          if (cur.status === status) return prev;
          const next = prev.slice();
          next[idx] = { ...cur, status };
          return next;
        }
        return [...prev, { measureNumber, beatInMeasure, midi, status }];
      });
    },
    [],
  );

  const recordSheetPhantom = useCallback(
    (measureNumber: number, beatInMeasure: number, playedMidi: number, hand: Hand) => {
      const beatKey = Math.round(beatInMeasure * 24);
      const id = `${measureNumber}:${beatKey}:${playedMidi}:${hand}`;
      setSheetPhantomNotes((prev) => {
        if (prev.some((p) => p.id === id)) return prev;
        // Cap phantoms per pass so SVG stays snappy
        const next = prev.length >= 80 ? prev.slice(prev.length - 79) : prev;
        return [...next, { id, measureNumber, beatInMeasure, playedMidi, hand }];
      });
    },
    [],
  );

  // Helper to flash a MIDI key green or red briefly
  const flashKey = useCallback((midi: number, kind: 'correct' | 'wrong') => {
    const setter = kind === 'correct' ? setCorrectMidiFlash : setWrongMidiFlash;
    setter((prev) => {
      const next = new Set(prev);
      next.add(midi);
      return next;
    });
    window.setTimeout(() => {
      setter((prev) => {
        if (!prev.has(midi)) return prev;
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
    }, kind === 'correct' ? 220 : 320);
  }, []);

  // Load a new ParsedScore and reset loop/voices cleanly
  const applyScore = useCallback((newScore: ParsedScore, starterId?: string) => {
    playbackGenRef.current += 1;
    setIsPlaying(false);
    isPlayingRef.current = false;
    takePlayer.stop(setTakePlaybackMode);
    audioEngine.stopAll();
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (waitRafRef.current !== null) {
      cancelAnimationFrame(waitRafRef.current);
      waitRafRef.current = null;
    }
    waitHoldRef.current = null;
    recentCompletedRef.current = null;

    setScore(newScore);
    if (starterId) setSelectedStarterId(starterId);
    setProgress(loadScoreProgress(newScore.id));
    setHandFilter((prev) => {
      if (prev === 'both') return 'both';
      const hasTarget = newScore.notes.some((n) => n.hand === prev);
      return hasTarget ? prev : 'both';
    });
    setActiveVoiceKeys(new Set(newScore.voices.map((v) => v.voiceKey)));

    const firstNum = newScore.measures[0]?.number ?? 1;
    const fourthIdx = Math.min(newScore.measures.length - 1, 3);
    const fourthNum = newScore.measures[fourthIdx]?.number ?? firstNum;
    setStartMeasure(firstNum);
    setEndMeasure(fourthNum);
    setCursorPos({ measure: firstNum, beat: 0 });
    setCurrentSliceIdx(0);
    setInspectedSlice(null);
    setPinnedPatternId(null);
    setHoveredPatternId(null);
    setLastSummary(null);
    setLastRecordedTake(null);
    pedalEventsRef.current = [];
    setPedalEvents([]);
    setIsColdRunActive(false);
    coldRunSavedRef.current = null;
    setStreak(0);
    setRampBanner(null);
    setLoopIteration(0);
    setUploadError(null);
    setSheetNoteMarks([]);
    setSheetPhantomNotes([]);
    waitPassFinishedRef.current = false;
  }, []);

  const launchGeneratedExercise = useCallback(
    (
      kind: 'warmup' | 'sightread',
      exercise: GeneratedExercise,
      hands: HandFilter,
      sightReadOpts?: SightReadingOptions,
    ) => {
      if (!savedRepertoireRef.current) {
        savedRepertoireRef.current = {
          score,
          starterId: selectedStarterId,
          startMeasure,
          endMeasure,
          handFilter,
          hintMode,
          showScoreFingerings,
        };
      }
      const parsed = parseMusicXml(exercise.xml, exercise.id);
      applyScore(parsed);
      setHandFilter(hands);
      setStartMeasure(1);
      setEndMeasure(Math.max(1, parsed.measures.length));
      if (kind === 'warmup') {
        setShowScoreFingerings(true);
      } else if (hintMode === 'always') {
        setHintMode('hesitation');
      }
      setActiveTraining({
        kind,
        subtitle: exercise.subtitle,
        sightReadOpts,
        originalTitle: savedRepertoireRef.current.score.title,
      });
      setShowTrainingStudio(false);
    },
    [
      score,
      selectedStarterId,
      startMeasure,
      endMeasure,
      handFilter,
      hintMode,
      showScoreFingerings,
      applyScore,
    ],
  );

  const handleNextUnseenSightRead = useCallback(() => {
    if (!activeTraining?.sightReadOpts) return;
    const nextOpts: SightReadingOptions = {
      ...activeTraining.sightReadOpts,
      seed: Math.floor(Math.random() * 1_000_000_000),
    };
    const nextEx = generateSightReadingXml(nextOpts);
    launchGeneratedExercise('sightread', nextEx, nextOpts.hands, nextOpts);
  }, [activeTraining, launchGeneratedExercise]);

  const handleReturnToRepertoire = useCallback(() => {
    const saved = savedRepertoireRef.current;
    if (!saved) {
      setActiveTraining(null);
      return;
    }
    savedRepertoireRef.current = null;
    setActiveTraining(null);
    applyScore(saved.score, saved.starterId);
    setStartMeasure(saved.startMeasure);
    setEndMeasure(saved.endMeasure);
    setHandFilter(saved.handFilter);
    setHintMode(saved.hintMode);
    setShowScoreFingerings(saved.showScoreFingerings);
  }, [applyScore]);

  // Cancel any in-flight Wait Mode beat-hold glide
  const cancelWaitHold = useCallback(() => {
    if (waitRafRef.current !== null) {
      cancelAnimationFrame(waitRafRef.current);
      waitRafRef.current = null;
    }
    waitHoldRef.current = null;
  }, []);

  // Reset wait counters helper
  const resetWaitCounters = useCallback(() => {
    cancelWaitHold();
    satisfiedInSliceRef.current.clear();
    waitWrongCountRef.current = 0;
    waitMeasureWrongRef.current = {};
    waitSustainedChecksRef.current = 0;
    waitEarlyReleaseCountRef.current = 0;
    waitOverheldKeysRef.current.clear();
    waitVelocitySamplesRef.current = [];
    recentCompletedRef.current = null;
    sliceIdxRef.current = 0;
    setCurrentSliceIdx(0);
    setHesitationRevealed(false);
    setNoteProgress({
      progress: 0,
      phase: isPlayingRef.current && modeRef.current === 'wait' ? 'waiting' : 'idle',
      label: '',
      holdingMidis: new Set(),
      beatLabel: '',
    });
    const firstSlice = slicesRef.current[0];
    if (firstSlice) {
      setCursorPos({ measure: firstSlice.measureNumber, beat: firstSlice.beatInMeasure });
    } else {
      setCursorPos({ measure: startMeasure, beat: 0 });
    }
  }, [startMeasure, cancelWaitHold]);

  // Stop playback completely (bumps generation token & silences ALL scheduled + live audio)
  const stopPlayback = useCallback(() => {
    playbackGenRef.current += 1;
    setIsPlaying(false);
    isPlayingRef.current = false;
    setCountInDisplay(null);
    cancelWaitHold();
    takePlayer.stop(setTakePlaybackMode);
    audioEngine.stopAll();
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    rhythmSessionRef.current = null;
    currentTimedBeatRef.current = null;
    inCountInRef.current = false;
    setNoteProgress({
      progress: 0,
      phase: 'idle',
      label: '',
      holdingMidis: new Set(),
      beatLabel: '',
    });
  }, [cancelWaitHold]);

  const activateDailyBlock = useCallback(
    (block: DailySessionBlock) => {
      const baseScore = savedRepertoireRef.current?.score ?? score;
      const baseFifths = baseScore.keySignature.fifths;
      const baseMinor = detectIsMinorKey(baseScore);
      const keyMode = baseMinor ? 'minor' : 'major';

      if (block.kind === 'warmup') {
        const ex = generateKeyWarmupXml({
          keyFifths: baseFifths,
          mode: keyMode,
          kind: 'full',
          octaves: 1,
          hands: 'both',
        });
        launchGeneratedExercise('warmup', ex, 'both');
      } else if (block.kind === 'flash') {
        stopPlayback();
        setTrainingTab('flash');
        setShowTrainingStudio(true);
      } else if (block.kind === 'sightread') {
        const srOpts: SightReadingOptions = {
          keyFifths: baseFifths,
          mode: keyMode,
          level: 2,
          bars: 4,
          timeSig: '4/4',
          hands: 'both',
          seed: Math.floor(Math.random() * 1_000_000_000),
        };
        const ex = generateSightReadingXml(srOpts);
        launchGeneratedExercise('sightread', ex, 'both', srOpts);
      } else {
        setShowTrainingStudio(false);
        if (savedRepertoireRef.current) {
          handleReturnToRepertoire();
        }
        const repProg = loadScoreProgress(baseScore.id);
        const due = selectReviewDuePhrase(baseScore.measures, repProg);
        const weak = selectWeakestPhrase(baseScore.measures, repProg, 3);
        if (due) {
          setStartMeasure(due.startMeasure);
          setEndMeasure(due.endMeasure);
        } else if (weak) {
          setStartMeasure(weak.startMeasure);
          setEndMeasure(weak.endMeasure);
        }
      }
    },
    [score, launchGeneratedExercise, stopPlayback, handleReturnToRepertoire],
  );

  const handleStartDailySession = useCallback(
    (minutes: DailyDurationMinutes, blocks: DailySessionBlock[]) => {
      if (blocks.length === 0) return;
      setActiveDailySession({
        minutes,
        blocks,
        blockIdx: 0,
        remainingSec: blocks[0].durationSec,
      });
      activateDailyBlock(blocks[0]);
    },
    [activateDailyBlock],
  );

  const finishDailySession = useCallback(
    (minutes: DailyDurationMinutes) => {
      setActiveDailySession(null);
      setDailyStats((prev) => {
        const updated = applyCompletedDailySession(prev, minutes);
        saveDailySessionStats(updated);
        setRampBanner(
          `Daily ${minutes}-Min Session Complete! Streak: ${updated.dailyStreak} day${updated.dailyStreak === 1 ? '' : 's'}!`,
        );
        window.setTimeout(() => setRampBanner(null), 5000);
        return updated;
      });
    },
    [],
  );

  const handleAdvanceDailyBlock = useCallback(() => {
    setActiveDailySession((prev) => {
      if (!prev) return null;
      const nextIdx = prev.blockIdx + 1;
      if (nextIdx >= prev.blocks.length) {
        window.setTimeout(() => finishDailySession(prev.minutes), 0);
        return null;
      }
      const nextBlock = prev.blocks[nextIdx];
      window.setTimeout(() => activateDailyBlock(nextBlock), 0);
      return {
        ...prev,
        blockIdx: nextIdx,
        remainingSec: nextBlock.durationSec,
      };
    });
  }, [activateDailyBlock, finishDailySession]);

  // 1-second countdown timer for active Daily Session
  useEffect(() => {
    if (!activeDailySession) return;
    const id = window.setInterval(() => {
      setActiveDailySession((prev) => {
        if (!prev) return null;
        if (prev.remainingSec > 1) {
          return { ...prev, remainingSec: prev.remainingSec - 1 };
        }
        const nextIdx = prev.blockIdx + 1;
        if (nextIdx >= prev.blocks.length) {
          window.setTimeout(() => finishDailySession(prev.minutes), 0);
          return null;
        }
        const nextBlock = prev.blocks[nextIdx];
        window.setTimeout(() => activateDailyBlock(nextBlock), 0);
        return {
          ...prev,
          blockIdx: nextIdx,
          remainingSec: nextBlock.durationSec,
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeDailySession !== null, activateDailyBlock, finishDailySession]);

  // Hard cleanup on unmount / HMR reload so no audio or rAF loop is ever orphaned
  useEffect(() => {
    return () => {
      playbackGenRef.current += 1;
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
      if (waitRafRef.current !== null) cancelAnimationFrame(waitRafRef.current);
      if (liveTimingTimerRef.current !== null) window.clearTimeout(liveTimingTimerRef.current);
      audioEngine.stopAll();
    };
  }, []);

  // Persist user studio preferences automatically to localStorage
  useEffect(() => {
    saveUserSettings({
      instrumentId,
      volume,
      temperamentId,
      referencePitch,
      mode,
      handFilter,
      loopRepeat,
      focusLoopOnly,
      tempoPercent,
      metronomeOn,
      metronomeSubdivide,
      metronomeDropout,
      countInOn,
      backingOn,
      autoRampOn,
      autoWeanHints,
      rhythmTapOnly,
      waitPaced,
      enforceSustainHold,
      trackTouch,
      expressiveTempo,
      keyRangeKey,
      colorMode,
      hintMode,
      hintOpacity,
      showNoteLabels,
      showKeySigMarks,
      showAutoFingering,
      showScoreFingerings,
      showChordHints,
      showRomanNumerals,
      lookAheadMode,
      showIntervalTags,
      showPedalGuide,
      showPianoRoll,
      zoom,
      selectedStarterId: selectedStarterId === 'custom' ? initialSettings.selectedStarterId : selectedStarterId,
    });
  }, [
    instrumentId,
    volume,
    temperamentId,
    referencePitch,
    mode,
    handFilter,
    loopRepeat,
    focusLoopOnly,
    tempoPercent,
    metronomeOn,
    metronomeSubdivide,
    metronomeDropout,
    countInOn,
    backingOn,
    autoRampOn,
    autoWeanHints,
    rhythmTapOnly,
    waitPaced,
    enforceSustainHold,
    trackTouch,
    expressiveTempo,
    keyRangeKey,
    colorMode,
    hintMode,
    hintOpacity,
    showNoteLabels,
    showKeySigMarks,
    showAutoFingering,
    showScoreFingerings,
    showChordHints,
    showRomanNumerals,
    lookAheadMode,
    showIntervalTags,
    showPedalGuide,
    showPianoRoll,
    zoom,
    selectedStarterId,
    initialSettings.selectedStarterId,
  ]);

  // Keep audio engine synchronized with the selected volume, temperament & concert pitch
  useEffect(() => {
    audioEngine.setVolume(volume);
    if (volume > 0.02) {
      lastNonZeroVolumeRef.current = volume;
    }
  }, [volume]);

  useEffect(() => {
    audioEngine.setTemperament(temperamentId);
    audioEngine.setReferencePitch(referencePitch);
  }, [temperamentId, referencePitch]);

  // Restore saved instrument voice (e.g. Concert Grand Piano / Harpsichord) on mount
  useEffect(() => {
    if (initialSettings.instrumentId === 'synth_piano') return;
    let cancelled = false;
    const reqGen = ++instrumentReqGenRef.current;
    setPendingInstrumentId(initialSettings.instrumentId);
    setLoadingInstrument(true);
    void audioEngine.setInstrument(initialSettings.instrumentId).then((ok) => {
      if (cancelled || reqGen !== instrumentReqGenRef.current) return;
      setPendingInstrumentId(null);
      setLoadingInstrument(false);
      if (ok) {
        if (isPlayingRef.current && modeRef.current === 'listen' && !inCountInRef.current) {
          const beatNow = currentTimedBeatRef.current ?? undefined;
          restartLoopFnRef.current?.(tempoPercentRef.current, beatNow);
        }
      } else {
        setInstrumentId('synth_piano');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialSettings.instrumentId]);

  // Restore saved URL-backed piece (e.g., Ricercar a 6, Moonlight Sonata) on mount
  useEffect(() => {
    const saved = STARTER_SCORES.find((s) => s.id === initialSettings.selectedStarterId);
    if (!saved || saved.xml || !saved.url) return;
    let cancelled = false;
    setLoadingScore(true);
    void loadStarterScoreXml(saved)
      .then((xml) => {
        if (cancelled) return;
        const parsed = parseMusicXml(xml, saved.id);
        applyScore(parsed, saved.id);
      })
      .catch(() => {
        if (!cancelled) setSelectedStarterId(STARTER_SCORES[0].id);
      })
      .finally(() => {
        if (!cancelled) setLoadingScore(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialSettings.selectedStarterId, applyScore]);

  // Handle completing a loop iteration (Wait or Rhythm)
  const handleLoopComplete = useCallback(
    (summary: LoopAttemptSummary) => {
      setLastSummary(summary);
      if (summary.timingPoints && summary.timingPoints.length > 0) {
        setShowTimingBias(true);
      }
      setLoopIteration((n) => n + 1);
      let updatedProgress = recordAttemptProgress(score.id, summary);
      if (isColdRunActiveRef.current && summary.mode === 'rhythm') {
        updatedProgress = recordColdRun(score.id, {
          timestamp: Date.now(),
          overallScore: summary.overallScore,
          pitchAccuracy: summary.pitchAccuracy,
          timingScore: summary.timingScore,
          tempoPercent: summary.tempoPercent,
          bpm: summary.bpm,
        });
        const saved = coldRunSavedRef.current;
        coldRunSavedRef.current = null;
        setIsColdRunActive(false);
        if (saved) {
          setStartMeasure(saved.startMeasure);
          setEndMeasure(saved.endMeasure);
          setMode(saved.mode);
          setHintMode(saved.hintMode);
          setLoopRepeat(saved.loopRepeat);
          setTempoPercent(saved.tempoPercent);
          setFocusLoopOnly(saved.focusLoopOnly);
        }
        setRampBanner(
          `Cold Run Complete: ${summary.overallScore}% (Pitch ${summary.pitchAccuracy}% · Timing ${summary.timingScore}% @ ${summary.tempoPercent}%)`,
        );
        window.setTimeout(() => setRampBanner(null), 5000);
      }
      setProgress(updatedProgress);

      const bannerParts: string[] = [];
      let nextTempoOverride: number | undefined;

      if (summary.passed) {
        const nextStreak = streakRef.current + 1;

        // Auto-Wean Hints: progressively reduce visual crutches after passing loops
        if (autoWeanHintsRef.current) {
          if (hintModeRef.current === 'always') {
            setHintMode('fade');
            setHintOpacity(0.55);
            bannerParts.push('Auto-Wean: Hints faded to 55%');
          } else if (hintModeRef.current === 'fade' && hintOpacityRef.current > 0.35) {
            setHintMode('hesitation');
            bannerParts.push('Auto-Wean: Hints now On Hesitation only');
          } else if (hintModeRef.current === 'hesitation') {
            setHintMode('off');
            bannerParts.push('Auto-Wean: Pure Sight-Reading (Hints Off)!');
          }
        }

        if (
          summary.mode === 'rhythm' &&
          autoRampRef.current &&
          nextStreak >= streakTarget &&
          tempoPercentRef.current < 100
        ) {
          const nextTempo = Math.min(100, tempoPercentRef.current + 5);
          setStreak(0);
          streakRef.current = 0;
          setTempoPercent(nextTempo);
          tempoPercentRef.current = nextTempo;
          bannerParts.unshift(`Streak ${streakTarget}/${streakTarget}! Auto-ramped tempo → ${nextTempo}%`);
          nextTempoOverride = nextTempo;
        } else {
          setStreak(nextStreak);
          streakRef.current = nextStreak;
        }
      } else {
        setStreak(0);
        streakRef.current = 0;
      }

      if (bannerParts.length > 0) {
        setRampBanner(bannerParts.join(' · '));
        window.setTimeout(() => setRampBanner(null), 4200);
      }

      return nextTempoOverride;
    },
    [score.id, streakTarget],
  );

  // Start (or live-resync mid-bar) a timed loop pass for Rhythm or Listen mode
  const startTimedPass = useCallback(
    (overrideTempoPercent?: number, resumeFromBeat?: number) => {
      const passGen = ++playbackGenRef.current;
      const ctx = audioEngine.ensureContext();
      audioEngine.stopScheduledNotes();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }

      const startM = score.measures.find((m) => m.number === startMeasure) ?? score.measures[0];
      const endM =
        score.measures.find((m) => m.number === endMeasure) ??
        score.measures[score.measures.length - 1];
      if (!startM || !endM) return;

      const tPct = overrideTempoPercent ?? tempoPercentRef.current;
      const tempoScale = tPct / 100;
      const loopStartBeat = startM.startBeat;
      const loopEndBeat = endM.startBeat + endM.durationBeats;

      const isResuming =
        resumeFromBeat !== undefined &&
        resumeFromBeat > loopStartBeat + 0.01 &&
        resumeFromBeat < loopEndBeat - 0.05;
      const effectiveStartBeat = isResuming ? resumeFromBeat : loopStartBeat;

      const tempoMap = new TempoMap({
        loopStartBeat,
        defaultBpm: score.defaultTempoBpm,
        tempoScale,
        tempoEvents: score.tempoEvents,
        useVariableTempo: expressiveTempo,
      });

      const bpm = Math.max(20, Math.round(tempoMap.bpmAtBeat(effectiveStartBeat)));
      const startSecPerBeat = 60 / bpm;
      const loopDurationSec = Math.max(0.5, tempoMap.beatToSeconds(loopEndBeat));

      const countInStepBeats = 4 / startM.timeSigBeatType;
      const countInStepSec = countInStepBeats * startSecPerBeat;
      // Give at least 2 full bars of count-in for short meters (2/4, 2/2, 3/8) so tempo is easy to lock onto
      const countInBars =
        startM.timeSigBeats <= 2 || (startM.timeSigBeats === 3 && startM.timeSigBeatType === 8)
          ? 2
          : 1;
      const countInClicks =
        !isResuming && countInOn && modeRef.current === 'rhythm'
          ? startM.timeSigBeats * countInBars
          : 0;
      const countInQuarterBeats = countInClicks * countInStepBeats;
      const countInTotalSec = countInQuarterBeats * startSecPerBeat;
      const subdivideCountIn = metronomeSubdivide || countInStepSec >= 0.62;
      const leadDelaySec = isResuming ? 0.03 : 0.1;
      const resumeOffsetSec = isResuming ? tempoMap.beatToSeconds(effectiveStartBeat) : 0;
      const loopAudioStartSec =
        ctx.currentTime + leadDelaySec + countInTotalSec - resumeOffsetSec;
      loopAudioStartSecRef.current = loopAudioStartSec;

      // Schedule count-in metronome clicks aligned to actual time signature beat unit,
      // plus soft off-beat "&" subdivision ticks on slow tempos (or when & Ticks is enabled)
      for (let b = 0; b < countInClicks; b++) {
        const clickTime = ctx.currentTime + leadDelaySec + b * countInStepSec;
        const isDownbeat = b % startM.timeSigBeats === 0;
        audioEngine.playMetronomeClick(isDownbeat ? 'accent' : 'beat', clickTime);
        if (subdivideCountIn) {
          audioEngine.playMetronomeClick('sub', clickTime + countInStepSec / 2);
        }
      }

      // Schedule loop metronome clicks following the expressive TempoMap across measures
      if (metronomeOn) {
        for (const m of score.measures) {
          if (m.number < startMeasure || m.number > endMeasure) continue;
          // Drop-Out Metronome: alternate 1 bar audible, 1 bar silent to build internal pulse
          if (metronomeDropout && (m.number - startMeasure) % 2 === 1) continue;
          const beatStep = 4 / m.timeSigBeatType;
          for (let b = 0; b < m.timeSigBeats; b++) {
            const absBeat = m.startBeat + b * beatStep;
            if (absBeat < effectiveStartBeat - 0.01 || absBeat >= loopEndBeat - 1e-4) continue;
            const clickTime = loopAudioStartSec + tempoMap.beatToSeconds(absBeat);
            audioEngine.playMetronomeClick(b === 0 ? 'accent' : 'beat', clickTime);
            if (metronomeSubdivide) {
              const subBeat = absBeat + beatStep / 2;
              if (subBeat < loopEndBeat - 1e-4) {
                const subTime = loopAudioStartSec + tempoMap.beatToSeconds(subBeat);
                audioEngine.playMetronomeClick('sub', subTime);
              }
            }
          }
        }
      }

      // Schedule playback notes using TempoMap + expressive score dynamics (pp..ff):
      // - Listen mode: play ALL notes in loop (active louder, inactive softer)
      // - Rhythm mode: play backing (inactive hand/voice) notes if backingOn
      const scheduleNoteWithDynamics = (n: NoteEvent, gainScale: number) => {
        if (n.startBeat < effectiveStartBeat - 0.01) return;
        const t = loopAudioStartSec + tempoMap.beatToSeconds(n.startBeat);
        const endT =
          loopAudioStartSec + tempoMap.beatToSeconds(n.startBeat + n.soundingDurationBeats);
        const dur = Math.max(0.08, (endT - t) * 0.94);
        const vel = Math.min(0.98, Math.max(0.18, (n.dynamicVelocity ?? 0.68) * gainScale));
        audioEngine.scheduleNote(n.midi, t, dur, vel);
      };

      if (modeRef.current === 'listen') {
        for (const n of loopNotesActive) {
          scheduleNoteWithDynamics(n, 1.0);
        }
        if (backingOnRef.current) {
          for (const n of loopNotesBacking) {
            scheduleNoteWithDynamics(n, 0.65);
          }
        }
      } else if (modeRef.current === 'rhythm' && backingOnRef.current) {
        for (const n of loopNotesBacking) {
          scheduleNoteWithDynamics(n, 0.72);
        }
      }

      // Initialize rhythm scoring session with variable TempoMap support
      if (modeRef.current === 'rhythm') {
        const remainingNotes = isResuming
          ? loopNotesActive.filter((n) => n.startBeat >= effectiveStartBeat - 0.01)
          : loopNotesActive;
        rhythmSessionRef.current = new RhythmScoringSession({
          notes: remainingNotes,
          loopStartBeat,
          bpm,
          tempoPercent: tPct,
          startMeasure,
          endMeasure,
          beatToSeconds: (beat) => tempoMap.beatToSeconds(beat),
          rhythmTapOnly: rhythmTapOnlyRef.current,
          handFilter,
          splitMidi: 60,
        });
        if (!isResuming) {
          rawTakeEventsRef.current = [];
          pedalEventsRef.current = sustainDownRef.current
            ? [{ beat: loopStartBeat, timeSec: 0, down: true }]
            : [];
          setPedalEvents(pedalEventsRef.current.slice());
          referenceTakeNotesRef.current = loopNotesActive.map((n) => {
            const startSec = tempoMap.beatToSeconds(n.startBeat);
            const endSec = tempoMap.beatToSeconds(n.startBeat + n.soundingDurationBeats);
            return {
              midi: n.midi,
              startSec,
              durationSec: Math.max(0.08, (endSec - startSec) * 0.94),
              velocity: Math.min(0.96, Math.max(0.22, n.dynamicVelocity ?? 0.68)),
            };
          });
        }
      } else {
        rhythmSessionRef.current = null;
      }

      if (!isResuming) {
        clearSheetFeedback();
        setCursorPos({ measure: startMeasure, beat: 0 });
        setCurrentSliceIdx(0);
        sliceIdxRef.current = 0;
      }

      const tick = () => {
        if (!isPlayingRef.current || passGen !== playbackGenRef.current) return;
        const nowSec = audioEngine.getCurrentTime();
        const elapsedSec = nowSec - loopAudioStartSec;

        if (elapsedSec < 0) {
          inCountInRef.current = true;
          currentTimedBeatRef.current = loopStartBeat;
          const clicksRemaining = Math.max(1, Math.ceil(-elapsedSec / Math.max(0.05, countInStepSec)));
          const countInElapsedSec = Math.max(0, countInTotalSec + elapsedSec);
          const beatFloat = countInElapsedSec / Math.max(0.05, countInStepSec);
          const beatInBar = (Math.floor(beatFloat) % startM.timeSigBeats) + 1;
          const isOffBeat = subdivideCountIn && beatFloat - Math.floor(beatFloat) >= 0.5;
          const countFrac =
            countInTotalSec > 0.05 ? Math.min(1, Math.max(0, countInElapsedSec / countInTotalSec)) : 0;
          setCountInDisplay(clicksRemaining);
          setNoteProgress({
            progress: countFrac,
            phase: 'rhythm',
            label: `Count-in: ${beatInBar}${isOffBeat ? ' &' : ''} (${clicksRemaining} left)`,
            holdingMidis: new Set(),
            beatLabel: `m.${startMeasure}`,
          });
          rafIdRef.current = requestAnimationFrame(tick);
          return;
        }

        inCountInRef.current = false;
        setCountInDisplay(null);
        const currentBeat = tempoMap.secondsToBeat(elapsedSec);
        currentTimedBeatRef.current = currentBeat;

        // Locate measure and beatInMeasure for OSMD cursor
        let curMeasure = startM;
        for (const m of score.measures) {
          if (m.number < startMeasure || m.number > endMeasure) continue;
          if (currentBeat >= m.startBeat - 1e-4) {
            curMeasure = m;
          } else {
            break;
          }
        }
        const beatInMeasure = Math.max(0, currentBeat - curMeasure.startBeat);
        setCursorPos({ measure: curMeasure.number, beat: beatInMeasure });

        // Smooth visual measure/beat progress bar
        const beatUnit = 4 / curMeasure.timeSigBeatType;
        const beatNum = Math.min(
          curMeasure.timeSigBeats,
          Math.floor(beatInMeasure / beatUnit) + 1,
        );
        const measureFrac = Math.min(1, Math.max(0, beatInMeasure / Math.max(0.25, curMeasure.durationBeats)));
        setNoteProgress({
          progress: measureFrac,
          phase: 'rhythm',
          label: `m.${curMeasure.number} · Beat ${beatNum}/${curMeasure.timeSigBeats}`,
          holdingMidis: new Set(),
          beatLabel: `Loop ${Math.round(Math.min(1, elapsedSec / Math.max(0.1, loopDurationSec)) * 100)}%`,
        });

        // Highlight the exact currently playing slice on the keyboard (tiny 0.02-beat tolerance)
        const slices = slicesRef.current;
        if (slices.length > 0) {
          const lookBeat = currentBeat + 0.02;
          let idx = 0;
          for (let i = 0; i < slices.length; i++) {
            if (slices[i].startBeat <= lookBeat) {
              idx = i;
            } else {
              break;
            }
          }
          if (idx !== sliceIdxRef.current) {
            sliceIdxRef.current = idx;
            setCurrentSliceIdx(idx);
          }
        }

        // Collect missed notes & live overheld notes in rhythm mode
        if (modeRef.current === 'rhythm' && rhythmSessionRef.current) {
          const newlyMissed = rhythmSessionRef.current.collectNewlyMissed(elapsedSec * 1000);
          if (newlyMissed.length > 0) {
            setTimedLiveNote({ text: `Missed ${midiToPitchName(newlyMissed[0].midi)}`, tone: 'bad' }, 2);
            for (const mFb of newlyMissed) {
              const ev = noteById.get(mFb.noteId);
              if (ev) {
                recordSheetNoteMark(ev.measureNumber, ev.beatInMeasure, ev.midi, 'wrong');
              }
            }
          }
          const newlyOverheld = rhythmSessionRef.current.collectNewlyOverheld(elapsedSec * 1000);
          for (const oh of newlyOverheld) {
            const ev = noteById.get(oh.noteId);
            if (ev) {
              recordSheetNoteHold(ev.measureNumber, ev.beatInMeasure, ev.midi, 'long');
            }
          }
        }

        // End of pass -> finalize, then either loop seamlessly or stop cleanly for review
        const rhythmWinMs = rhythmSessionRef.current?.getWindow().maxWindowMs ?? 240;
        const endGraceSec =
          modeRef.current === 'rhythm'
            ? Math.max(0.28, Math.min(0.52, (rhythmWinMs + 40) / 1000))
            : 0.08;
        if (elapsedSec >= loopDurationSec + endGraceSec) {
          if (passGen !== playbackGenRef.current) return;
          let nextTempoOverride: number | undefined;
          let finishedSummary: LoopAttemptSummary | null = null;
          if (modeRef.current === 'rhythm' && rhythmSessionRef.current) {
            // Paint any remaining unmatched notes at the tail of the final bar before finalizing
            const tailMissed = rhythmSessionRef.current.collectNewlyMissed(Number.POSITIVE_INFINITY);
            for (const mFb of tailMissed) {
              const ev = noteById.get(mFb.noteId);
              if (ev) {
                recordSheetNoteMark(ev.measureNumber, ev.beatInMeasure, ev.midi, 'wrong');
              }
            }
            finishedSummary = rhythmSessionRef.current.finalize(90, loopDurationSec * 1000);
            if (!rhythmTapOnlyRef.current && rawTakeEventsRef.current.length > 0) {
              const userNotes = buildRecordedTakeNotes(rawTakeEventsRef.current, loopDurationSec);
              setLastRecordedTake({
                scoreId: score.id,
                startMeasure,
                endMeasure,
                bpm,
                tempoPercent: tPct,
                durationSec: loopDurationSec,
                userNotes,
                referenceNotes: referenceTakeNotesRef.current,
              });
            }
            nextTempoOverride = handleLoopComplete(finishedSummary);
          } else {
            setLoopIteration((n) => n + 1);
          }

          if (loopRepeatRef.current) {
            // Loop seamlessly when Repeat Loop is toggled ON
            restartLoopFnRef.current?.(nextTempoOverride);
            return;
          }

          // Single-pass finish: stop cleanly WITHOUT clearing sheet marks so you can inspect your score!
          playbackGenRef.current += 1;
          setIsPlaying(false);
          isPlayingRef.current = false;
          setCountInDisplay(null);
          audioEngine.stopScheduledNotes();
          if (rafIdRef.current !== null) {
            cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = null;
          }
          rhythmSessionRef.current = null;
          currentTimedBeatRef.current = null;
          inCountInRef.current = false;

          if (finishedSummary) {
            setNoteProgress({
              progress: 1,
              phase: 'idle',
              label: finishedSummary.rhythmTapOnly
                ? `Rhythm Tap Done: ${finishedSummary.overallScore}% (Hits ${finishedSummary.pitchAccuracy}% · Time ${finishedSummary.timingScore}% · ${finishedSummary.avgOffsetMs >= 0 ? '+' : ''}${finishedSummary.avgOffsetMs}ms) — Space to play again`
                : `Done: ${finishedSummary.overallScore}% (Pitch ${finishedSummary.pitchAccuracy}% · Time ${finishedSummary.timingScore}% · Hold ${finishedSummary.holdScore}%) — Space to play again`,
              holdingMidis: new Set(),
              beatLabel: `mm.${startMeasure}–${endMeasure}`,
            });
            setTimedLiveNote(
              {
                text: finishedSummary.rhythmTapOnly
                  ? `Rhythm Tap: ${finishedSummary.overallScore}% (Time ${finishedSummary.timingScore}% · ${finishedSummary.avgOffsetMs >= 0 ? '+' : ''}${finishedSummary.avgOffsetMs}ms)`
                  : `Pass done: ${finishedSummary.overallScore}% (Pitch ${finishedSummary.pitchAccuracy}% · Time ${finishedSummary.timingScore}%)`,
                tone: finishedSummary.passed ? 'good' : 'warn',
              },
              6,
            );
          } else {
            setNoteProgress({
              progress: 1,
              phase: 'idle',
              label: 'Preview complete — Space to play again',
              holdingMidis: new Set(),
              beatLabel: `mm.${startMeasure}–${endMeasure}`,
            });
          }
          return;
        }

        rafIdRef.current = requestAnimationFrame(tick);
      };

      rafIdRef.current = requestAnimationFrame(tick);
    },
    [
      score,
      startMeasure,
      endMeasure,
      countInOn,
      metronomeOn,
      metronomeSubdivide,
      metronomeDropout,
      handFilter,
      rhythmTapOnly,
      loopNotesActive,
      loopNotesBacking,
      handleLoopComplete,
      expressiveTempo,
      clearSheetFeedback,
      noteById,
      recordSheetNoteMark,
      recordSheetNoteHold,
      setTimedLiveNote,
    ],
  );

  restartLoopFnRef.current = startTimedPass;

  // Toggle Play / Pause
  const togglePlay = useCallback(() => {
    audioEngine.ensureContext();
    if (isPlayingRef.current) {
      stopPlayback();
      return;
    }

    takePlayer.stop(setTakePlaybackMode);
    setIsPlaying(true);
    isPlayingRef.current = true;
    setInspectedSlice(null);
    setTimedLiveNote(null);
    clearSheetFeedback();

    if (modeRef.current === 'wait') {
      resetWaitCounters();
    } else {
      startTimedPass();
    }
  }, [stopPlayback, resetWaitCounters, startTimedPass, setTimedLiveNote, clearSheetFeedback]);

  // Restart current loop cleanly
  const restartLoop = useCallback(() => {
    audioEngine.ensureContext();
    setInspectedSlice(null);
    setTimedLiveNote(null);
    clearSheetFeedback();
    if (modeRef.current === 'wait') {
      resetWaitCounters();
      if (!isPlayingRef.current) {
        takePlayer.stop(setTakePlaybackMode);
    setIsPlaying(true);
        isPlayingRef.current = true;
      }
    } else {
      takePlayer.stop(setTakePlaybackMode);
    setIsPlaying(true);
      isPlayingRef.current = true;
      startTimedPass();
    }
  }, [resetWaitCounters, startTimedPass, setTimedLiveNote, clearSheetFeedback]);

  // Live-resync Listen / Rhythm playback IN PLACE whenever Tempo %, Metronome,
  // Backing Voices, or Expressive Tempo changes while playing!
  useEffect(() => {
    if (!isPlayingRef.current || modeRef.current === 'wait' || inCountInRef.current) return;
    const timer = window.setTimeout(() => {
      if (!isPlayingRef.current || modeRef.current === 'wait' || inCountInRef.current) return;
      const beatNow = currentTimedBeatRef.current ?? undefined;
      restartLoopFnRef.current?.(tempoPercentRef.current, beatNow);
    }, 55);
    return () => window.clearTimeout(timer);
  }, [
    tempoPercent,
    metronomeOn,
    metronomeSubdivide,
    metronomeDropout,
    backingOn,
    expressiveTempo,
    temperamentId,
    referencePitch,
  ]);

  // Steady reference metronome pulse during Wait Mode (no count-in, never drags the player forward)
  useEffect(() => {
    if (!isPlaying || mode !== 'wait' || !metronomeOn) return;

    const ctx = audioEngine.ensureContext();
    const startM = score.measures.find((m) => m.number === startMeasure) ?? score.measures[0];
    const beatsPerBar = Math.max(1, startM?.timeSigBeats ?? 4);
    const beatType = startM?.timeSigBeatType ?? 4;
    const beatStepSec = (60 / Math.max(20, effectiveBpm)) * (4 / beatType);

    const LOOKAHEAD_SEC = 0.14;
    let nextBeatSec = ctx.currentTime + 0.04;
    let beatIdx = 0;
    const pendingCancels: Array<{ time: number; cancel: () => void }> = [];

    const scheduleAhead = () => {
      const now = ctx.currentTime;
      // Prune already-elapsed tick handles so memory stays bounded during long Wait sessions
      while (pendingCancels.length > 0 && pendingCancels[0].time < now - 0.1) {
        pendingCancels.shift();
      }
      // If the tab slept in the background, snap cleanly forward instead of firing a burst
      if (nextBeatSec < now - beatStepSec) {
        nextBeatSec = now + 0.04;
      }

      while (nextBeatSec < now + LOOKAHEAD_SEC) {
        const barIdx = Math.floor(beatIdx / beatsPerBar);
        const isSilentBar = metronomeDropout && barIdx % 2 === 1;
        if (!isSilentBar) {
          const isDownbeat = beatIdx % beatsPerBar === 0;
          const cancelMain = audioEngine.playMetronomeClick(
            isDownbeat ? 'accent' : 'beat',
            nextBeatSec,
            false,
          );
          pendingCancels.push({ time: nextBeatSec, cancel: cancelMain });

          if (metronomeSubdivide) {
            const subTime = nextBeatSec + beatStepSec / 2;
            const cancelSub = audioEngine.playMetronomeClick('sub', subTime, false);
            pendingCancels.push({ time: subTime, cancel: cancelSub });
          }
        }

        nextBeatSec += beatStepSec;
        beatIdx++;
      }
    };

    scheduleAhead();
    const timer = window.setInterval(scheduleAhead, 45);

    return () => {
      window.clearInterval(timer);
      for (const item of pendingCancels) {
        item.cancel();
      }
      pendingCancels.length = 0;
    };
  }, [
    isPlaying,
    mode,
    metronomeOn,
    metronomeSubdivide,
    metronomeDropout,
    effectiveBpm,
    score.measures,
    startMeasure,
  ]);

  // Stop if loop range, mode, or active voice filters change while playing
  useEffect(() => {
    if (isPlayingRef.current) {
      stopPlayback();
    }
    resetWaitCounters();
    clearSheetFeedback();
    setTimedLiveNote(null);
  }, [startMeasure, endMeasure, mode, activeHands, activeVoiceKeys, score.id]);

  // Hesitation timer for Wait Mode when hintMode === 'hesitation'
  useEffect(() => {
    if (!isPlaying || mode !== 'wait' || hintMode !== 'hesitation') {
      setHesitationRevealed(false);
      return;
    }
    setHesitationRevealed(false);
    const id = window.setTimeout(() => {
      setHesitationRevealed(true);
    }, 2400);
    return () => window.clearTimeout(id);
  }, [isPlaying, mode, hintMode, currentSliceIdx, loopIteration]);

  // Commit advancing Wait Mode to `nextIdx` (or wrapping the completed loop cleanly)
  const commitWaitAdvance = useCallback(
    (nextIdx: number) => {
      cancelWaitHold();
      const slices = slicesRef.current;
      if (slices.length === 0) return;

      if (nextIdx >= slices.length) {
        const measureExp: Record<number, number> = {};
        let totalExp = 0;
        for (const sl of slices) {
          totalExp += sl.notes.length;
          measureExp[sl.measureNumber] =
            (measureExp[sl.measureNumber] ?? 0) + sl.notes.length;
        }
        const summary = buildWaitModeSummary({
          startMeasure,
          endMeasure,
          tempoPercent: tempoPercentRef.current,
          bpm: effectiveBpm,
          expectedCount: totalExp,
          wrongNoteCount: waitWrongCountRef.current,
          measureExpectedCounts: measureExp,
          measureWrongCounts: waitMeasureWrongRef.current,
          sustainedChecks: waitSustainedChecksRef.current,
          earlyReleaseCount: waitEarlyReleaseCountRef.current,
          overheldCount: waitOverheldKeysRef.current.size,
          velocitySamples: waitVelocitySamplesRef.current,
        });
        handleLoopComplete(summary);
        waitWrongCountRef.current = 0;
        waitMeasureWrongRef.current = {};
        waitSustainedChecksRef.current = 0;
        waitEarlyReleaseCountRef.current = 0;
        waitOverheldKeysRef.current.clear();
        waitVelocitySamplesRef.current = [];
        sliceIdxRef.current = 0;
        setCurrentSliceIdx(0);
        setCursorPos({
          measure: slices[0].measureNumber,
          beat: slices[0].beatInMeasure,
        });
        waitPassFinishedRef.current = true;
        if (loopRepeatRef.current) {
          setNoteProgress({
            progress: 0,
            phase: 'waiting',
            label: `Loop done (Pitch ${summary.pitchAccuracy}% · Hold ${summary.holdScore}%) — ready for m.${slices[0].measureNumber}`,
            holdingMidis: new Set(),
            beatLabel: `m.${slices[0].measureNumber}`,
          });
          setTimedLiveNote(
            {
              text: `Loop done! Pitch ${summary.pitchAccuracy}% · Hold ${summary.holdScore}%`,
              tone: summary.passed ? 'good' : 'warn',
            },
            4,
          );
        } else {
          // Single-pass finish: stop cleanly while keeping sheet accuracy marks visible for review
          playbackGenRef.current += 1;
          setIsPlaying(false);
          isPlayingRef.current = false;
          setNoteProgress({
            progress: 1,
            phase: 'idle',
            label: `Done: Pitch ${summary.pitchAccuracy}% · Hold ${summary.holdScore}% — Space to play again`,
            holdingMidis: new Set(),
            beatLabel: `mm.${startMeasure}–${endMeasure}`,
          });
          setTimedLiveNote(
            {
              text: `Pass done! Pitch ${summary.pitchAccuracy}% · Hold ${summary.holdScore}%`,
              tone: summary.passed ? 'good' : 'warn',
            },
            6,
          );
        }
      } else {
        sliceIdxRef.current = nextIdx;
        setCurrentSliceIdx(nextIdx);
        setCursorPos({
          measure: slices[nextIdx].measureNumber,
          beat: slices[nextIdx].beatInMeasure,
        });
        setNoteProgress({
          progress: 0,
          phase: 'waiting',
          label: `Play ${slices[nextIdx].notes.map((n) => n.pitchName).join(' + ')}`,
          holdingMidis: new Set(),
          beatLabel: `m.${slices[nextIdx].measureNumber}`,
        });
      }
    },
    [cancelWaitHold, startMeasure, endMeasure, effectiveBpm, handleLoopComplete],
  );

  // ---- Incoming NoteOn / NoteOff handler (shared by Web MIDI & Virtual Keyboard) ----
  const handleNoteInput = useCallback(
    (midi: number, type: 'noteon' | 'noteoff', velocity = 0.78) => {
      const isMidiSounding = (m: number) =>
        pressedMidisRef.current.has(m) || pedalHeldMidisRef.current.has(m);

      const isRhythmTapActive =
        isPlayingRef.current && modeRef.current === 'rhythm' && rhythmTapOnlyRef.current;
      const tappedHand: Hand = handFilter !== 'both' ? handFilter : midi < 60 ? 'LH' : 'RH';

      if (type === 'noteon') {
        if (isRhythmTapActive) {
          audioEngine.playRhythmTapCue(tappedHand, velocity);
        } else {
          audioEngine.noteOn(midi, velocity);
        }
        setLastTouchVel({
          vel: velocity,
          midiVel: Math.round(Math.max(1, Math.min(127, velocity * 127))),
          dyn: velocityToDynamicLabel(velocity),
        });
        pressedMidisRef.current.add(midi);
        setPressedMidis((prev) => {
          const next = new Set(prev);
          next.add(midi);
          return next;
        });
        if (pedalHeldMidisRef.current.has(midi)) {
          pedalHeldMidisRef.current.delete(midi);
          setPedalHeldMidis((prev) => {
            if (!prev.has(midi)) return prev;
            const next = new Set(prev);
            next.delete(midi);
            return next;
          });
        }

        // Route live MIDI / virtual key presses directly to interactive Training Studio labs when open
        if (isTrainingMidiInteractiveRef.current) {
          const nextSeq = ++flashMidiSeqRef.current;
          setFlashMidiEvent({ midi, velocity, seq: nextSeq });
          return;
        }

        if (!isPlayingRef.current) return;

        // WAIT MODE EVALUATION
        if (modeRef.current === 'wait') {
          const slices = slicesRef.current;
          const nowMs = performance.now();

          // If we are currently gliding/holding on a just-completed note/beat:
          const hold = waitHoldRef.current;
          if (hold) {
            const elapsedHold = nowMs - hold.startedAtMs;
            const targetIdx = hold.nextSliceIdx < slices.length ? hold.nextSliceIdx : 0;
            const upcomingSlice = slices[targetIdx];
            const upcomingMidis = upcomingSlice
              ? new Set(upcomingSlice.notes.map((n) => n.midi))
              : new Set<number>();

            // If player intentionally plays the next note early, accept smoothly!
            // (Slightly higher debounce for identical repeated pitch vs distinct pitch)
            const isRepeatedPitch = hold.completedMidis.has(midi);
            const earlyAcceptMinMs = isRepeatedPitch ? 110 : 55;
            if (upcomingMidis.has(midi) && elapsedHold >= earlyAcceptMinMs) {
              commitWaitAdvance(hold.nextSliceIdx);
              // Fall through into normal evaluation for the newly active slice!
            } else if (hold.completedMidis.has(midi) || elapsedHold < 240) {
              // Benign overlap / bounce from the beat you just finished — never yell "Wrong key!"
              return;
            } else {
              // Genuinely wrong note pressed during the hold window
              flashKey(midi, 'wrong');
              setTimedLiveNote(
                {
                  text: `Holding beat — wait for ${upcomingSlice ? upcomingSlice.notes.map((n) => n.pitchName).join('+') : 'next beat'}`,
                  tone: 'warn',
                },
                2,
              );
              return;
            }
          }

          const idx = sliceIdxRef.current;
          const slice = slices[idx];
          if (!slice) return;

          // When starting a fresh loop pass after finishing the previous pass, clear old pass marks
          if (waitPassFinishedRef.current && idx === 0 && satisfiedInSliceRef.current.size === 0) {
            clearSheetFeedback();
          }

          const requiredMidis = new Set(slice.notes.map((n) => n.midi));
          const sustainedForSlice = getSustainedNotesAtBeat(
            loopNotesActiveRef.current,
            slice.startBeat,
            requiredMidis,
          );
          const sustainedMidis = new Set(sustainedForSlice.map((n) => n.midi));
          const isRestoringSustainedHold =
            enforceSustainHoldRef.current && sustainedMidis.has(midi);

          if (requiredMidis.has(midi) || isRestoringSustainedHold) {
            if (requiredMidis.has(midi)) {
              satisfiedInSliceRef.current.add(midi);
              recordSheetNoteMark(slice.measureNumber, slice.beatInMeasure, midi, 'correct');
              const playedEv = slice.notes.find((n) => n.midi === midi);
              if (playedEv) {
                lastPlayedNoteByMidiRef.current.set(midi, playedEv);
                waitVelocitySamplesRef.current.push({
                  actualVel: velocity,
                  targetVel: playedEv.dynamicVelocity ?? 0.68,
                  hand: playedEv.hand,
                });
              }
            }
            flashKey(midi, 'correct');
            // Clear any lingering wrong-key warning immediately upon playing a correct note
            setTimedLiveNote(null);

            // Check if all required attack notes in this chord slice have been struck
            let allDone = true;
            for (const req of requiredMidis) {
              if (!satisfiedInSliceRef.current.has(req)) {
                allDone = false;
                break;
              }
            }

            // If Hold Check is ON, also verify all sustained notes from earlier beats are still held (or pedaled)
            if (allDone && sustainedForSlice.length > 0) {
              const missingHolds = sustainedForSlice.filter((sn) => !isMidiSounding(sn.midi));
              for (const mh of missingHolds) {
                recordSheetNoteHold(mh.measureNumber, mh.beatInMeasure, mh.midi, 'short');
              }
              if (enforceSustainHoldRef.current && missingHolds.length > 0) {
                waitEarlyReleaseCountRef.current += missingHolds.length;
                setTimedLiveNote(
                  {
                    text: `Keep holding ${missingHolds.map((n) => n.pitchName).join(' + ')} to continue`,
                    tone: 'warn',
                  },
                  2,
                );
                return;
              }
              waitSustainedChecksRef.current += sustainedForSlice.length;
              if (!enforceSustainHoldRef.current && missingHolds.length > 0) {
                waitEarlyReleaseCountRef.current += missingHolds.length;
              }
            }

            if (allDone) {
              // Play any backing notes aligned with this slice for harmonic context
              if (backingOnRef.current) {
                const backingAligned = loopNotesBacking.filter(
                  (bn) => Math.abs(bn.startBeat - slice.startBeat) < 0.05,
                );
                const secPerBeat = 60 / Math.max(20, effectiveBpm);
                const nowSec = audioEngine.getCurrentTime();
                for (const bn of backingAligned) {
                  audioEngine.scheduleNote(
                    bn.midi,
                    nowSec,
                    Math.max(0.12, bn.soundingDurationBeats * secPerBeat * 0.85),
                    0.42,
                  );
                }
              }

              recentCompletedRef.current = {
                midis: new Set(requiredMidis),
                atMs: performance.now(),
              };
              satisfiedInSliceRef.current.clear();

              const nextIdx = idx + 1;

              if (!waitPacedRef.current) {
                commitWaitAdvance(nextIdx);
                return;
              }

              // Compute rhythmic gap in quarter beats to the next slice (or end of loop)
              const endM =
                score.measures.find((m) => m.number === endMeasure) ??
                score.measures[score.measures.length - 1];
              const loopEndBeat = endM ? endM.startBeat + endM.durationBeats : slice.startBeat + 1;
              const beatsGap =
                nextIdx < slices.length
                  ? Math.max(0.25, slices[nextIdx].startBeat - slice.startBeat)
                  : Math.max(0.5, loopEndBeat - slice.startBeat);

              const msPerBeat = 60000 / Math.max(20, effectiveBpm);
              const durationMs = Math.min(2000, Math.max(200, beatsGap * msPerBeat));
              const startedAtMs = performance.now();
              const holdGen = playbackGenRef.current;
              const heldSet = new Set(requiredMidis);
              const heldNames = slice.notes.map((n) => n.pitchName).join(' + ');
              const beatFmt = Number.isInteger(beatsGap) ? `${beatsGap}` : beatsGap.toFixed(2).replace(/\.?0+$/, '');

              waitHoldRef.current = {
                completedMidis: heldSet,
                nextSliceIdx: nextIdx,
                startedAtMs,
                durationMs,
              };

              const animateHold = () => {
                if (!isPlayingRef.current || holdGen !== playbackGenRef.current || !waitHoldRef.current) {
                  return;
                }
                const elapsed = performance.now() - startedAtMs;
                const frac = Math.min(1, elapsed / durationMs);
                setNoteProgress({
                  progress: frac,
                  phase: 'holding',
                  label: `Holding ${heldNames} (${beatFmt} ${beatsGap === 1 ? 'beat' : 'beats'})`,
                  holdingMidis: heldSet,
                  beatLabel: `m.${slice.measureNumber}`,
                });
                if (frac >= 1) {
                  commitWaitAdvance(nextIdx);
                  return;
                }
                waitRafRef.current = requestAnimationFrame(animateHold);
              };

              waitRafRef.current = requestAnimationFrame(animateHold);
            }
          } else {
            // Ignore benign bounce/overlap from the chord you JUST finished (<240ms ago)
            const recent = recentCompletedRef.current;
            if (recent && recent.midis.has(midi) && nowMs - recent.atMs < 240) {
              return;
            }

            // Genuine wrong note in Wait Mode
            waitWrongCountRef.current += 1;
            waitMeasureWrongRef.current[slice.measureNumber] =
              (waitMeasureWrongRef.current[slice.measureNumber] ?? 0) + 1;
            flashKey(midi, 'wrong');
            setTimedLiveNote(
              {
                text: `Wrong key (${midiToPitchName(midi)})`,
                tone: 'bad',
              },
              2,
            );

            // Color unsatisfied expected notes at this beat crimson & draw the phantom note played instead
            let closestHand: Hand = handFilter !== 'both' ? handFilter : midi >= 60 ? 'RH' : 'LH';
            let bestDist = Infinity;
            for (const expNote of slice.notes) {
              if (!satisfiedInSliceRef.current.has(expNote.midi)) {
                recordSheetNoteMark(expNote.measureNumber, expNote.beatInMeasure, expNote.midi, 'wrong');
              }
              const dist = Math.abs(expNote.midi - midi);
              if (dist < bestDist) {
                bestDist = dist;
                closestHand = handFilter !== 'both' ? handFilter : expNote.hand;
              }
            }
            recordSheetPhantom(slice.measureNumber, slice.beatInMeasure, midi, closestHand);

            if (hintModeRef.current === 'hesitation') {
              setHesitationRevealed(true);
            }
          }
          return;
        }

        // RHYTHM MODE EVALUATION
        if (modeRef.current === 'rhythm' && rhythmSessionRef.current) {
          const elapsedMs = (audioEngine.getCurrentTime() - loopAudioStartSecRef.current) * 1000;
          const rhythmWin = rhythmSessionRef.current.getWindow();
          // Ignore warm-up key taps during early count-in before Beat 1's window opens
          if (elapsedMs < -rhythmWin.maxWindowMs) {
            return;
          }
          if (!rhythmTapOnlyRef.current) {
            rawTakeEventsRef.current.push({
              type: 'noteon',
              timeSec: Math.max(0, elapsedMs / 1000),
              midi,
              velocity,
            });
          }
          const fb = rhythmSessionRef.current.recordNoteOn(midi, elapsedMs, velocity);
          if (fb) {
            flashKey(midi, 'correct');
            const rounded = Math.round(fb.offsetMs);
            const sign = rounded >= 0 ? '+' : '';
            const matchedNote = noteById.get(fb.noteId);
            if (fb.status === 'hit') {
              setTimedLiveNote(
                {
                  text: rhythmTapOnlyRef.current
                    ? `Tap ${tappedHand} Perfect (${sign}${rounded}ms)`
                    : `Perfect (${sign}${rounded}ms)`,
                  tone: 'good',
                },
                2,
              );
              if (matchedNote) {
                recordSheetNoteMark(matchedNote.measureNumber, matchedNote.beatInMeasure, matchedNote.midi, 'correct');
              }
            } else {
              setTimedLiveNote(
                {
                  text: `${fb.status === 'early' ? 'Early' : 'Late'} (${sign}${rounded}ms)`,
                  tone: 'warn',
                },
                2,
              );
              if (matchedNote) {
                recordSheetNoteMark(matchedNote.measureNumber, matchedNote.beatInMeasure, matchedNote.midi, 'warn');
              }
            }
          } else {
            flashKey(midi, 'wrong');
            if (rhythmTapOnlyRef.current) {
              setTimedLiveNote({ text: `Extra ${tappedHand} tap`, tone: 'bad' }, 2);
            } else {
              setTimedLiveNote(
                {
                  text: `Extra/Wrong (${midiToPitchName(midi)})`,
                  tone: 'bad',
                },
                2,
              );
              // Place a phantom note right at the current rhythmic position on the closest hand's staff
              const beatNow = currentTimedBeatRef.current;
              if (beatNow !== null && !inCountInRef.current) {
                let curM = score.measures.find((m) => m.number === startMeasure) ?? score.measures[0];
                for (const m of score.measures) {
                  if (m.number < startMeasure || m.number > endMeasure) continue;
                  if (beatNow >= m.startBeat - 1e-4) curM = m;
                  else break;
                }
                if (curM) {
                  const beatInM = Math.max(0, beatNow - curM.startBeat);
                  const phantomHand: Hand = handFilter !== 'both' ? handFilter : midi >= 60 ? 'RH' : 'LH';
                  recordSheetPhantom(curM.number, beatInM, midi, phantomHand);
                }
              }
            }
          }
        }
      } else {
        if (!isRhythmTapActive) {
          audioEngine.noteOff(midi);
        }
        pressedMidisRef.current.delete(midi);
        setPressedMidis((prev) => {
          if (!prev.has(midi)) return prev;
          const next = new Set(prev);
          next.delete(midi);
          return next;
        });

        if (isTrainingMidiInteractiveRef.current) {
          const nextSeq = ++flashReleaseSeqRef.current;
          setFlashMidiRelease({ midi, seq: nextSeq });
          return;
        }

        // Record NoteOff in Rhythm Mode for note hold / articulation scoring & score badges
        if (isPlayingRef.current && modeRef.current === 'rhythm' && rhythmSessionRef.current) {
          const elapsedMs = (audioEngine.getCurrentTime() - loopAudioStartSecRef.current) * 1000;
          if (!rhythmTapOnlyRef.current) {
            rawTakeEventsRef.current.push({
              type: 'noteoff',
              timeSec: Math.max(0, elapsedMs / 1000),
              midi,
            });
          }
          const holdFb = rhythmSessionRef.current.recordNoteOff(midi, elapsedMs);
          if (holdFb && holdFb.kind !== 'clean') {
            const ev = noteById.get(holdFb.noteId);
            if (ev) {
              recordSheetNoteHold(
                ev.measureNumber,
                ev.beatInMeasure,
                ev.midi,
                holdFb.kind === 'early' ? 'short' : 'long',
              );
            }
          }
        }

        // If damper pedal (CC64) is down, the string keeps sustaining
        if (sustainDownRef.current) {
          pedalHeldMidisRef.current.add(midi);
          setPedalHeldMidis((prev) => {
            if (prev.has(midi)) return prev;
            const next = new Set(prev);
            next.add(midi);
            return next;
          });
        } else if (
          enforceSustainHoldRef.current &&
          isPlayingRef.current &&
          (modeRef.current === 'wait' || modeRef.current === 'rhythm')
        ) {
          // Gentle early-release check when a sustained note still has > 0.15 beats remaining
          const checkBeat =
            modeRef.current === 'wait'
              ? slicesRef.current[sliceIdxRef.current]?.startBeat
              : currentTimedBeatRef.current;
          if (typeof checkBeat === 'number') {
            const stillSustaining = getSustainedNotesAtBeat(
              loopNotesActiveRef.current,
              checkBeat,
              undefined,
              0.15,
            );
            if (stillSustaining.some((sn) => sn.midi === midi)) {
              setTimedLiveNote({ text: `Keep holding ${midiToPitchName(midi)}!`, tone: 'warn' }, 2);
            }
          }
        }
      }
    },
    [
      flashKey,
      loopNotesBacking,
      effectiveBpm,
      endMeasure,
      score.measures,
      commitWaitAdvance,
      handFilter,
      startMeasure,
      noteById,
      setTimedLiveNote,
      clearSheetFeedback,
      recordSheetNoteMark,
      recordSheetNoteHold,
      recordSheetPhantom,
    ],
  );

  // Keep latest note input callback & transport actions in refs for Web MIDI listener
  const handleNoteInputRef = useRef(handleNoteInput);
  handleNoteInputRef.current = handleNoteInput;

  const showMidiToast = useCallback((msg: string) => {
    setMidiActionToast(msg);
    if (midiToastTimerRef.current !== null) {
      window.clearTimeout(midiToastTimerRef.current);
    }
    midiToastTimerRef.current = window.setTimeout(() => {
      setMidiActionToast(null);
    }, 1800);
  }, []);

  const executeMidiActionRef = useRef<(action: MidiActionId, value: number) => void>(() => {});
  executeMidiActionRef.current = (action: MidiActionId, value: number) => {
    // Debounce discrete buttons (140ms) to avoid switch bounce
    const isContinuous =
      action === 'tempoKnob' || action === 'hintOpacityKnob' || action === 'volumeKnob';
    const now = performance.now();
    if (!isContinuous) {
      const prev = lastMidiActionTimeRef.current[action] ?? 0;
      if (now - prev < 140) return;
      lastMidiActionTimeRef.current[action] = now;
    }

    switch (action) {
      case 'playPause':
        togglePlay();
        showMidiToast(isPlayingRef.current ? 'MIDI: Started' : 'MIDI: Stopped');
        break;
      case 'stop':
        stopPlayback();
        showMidiToast('MIDI: Stop');
        break;
      case 'prevPhrase':
        shiftLoop(-1);
        showMidiToast('MIDI: Back (Prev Loop)');
        break;
      case 'nextPhrase':
        shiftLoop(1);
        showMidiToast('MIDI: Forward (Next Loop)');
        break;
      case 'toggleLoop': {
        const nextLoop = !loopRepeatRef.current;
        setLoopRepeat(nextLoop);
        showMidiToast(nextLoop ? 'MIDI: Loop ON' : 'MIDI: Loop OFF');
        break;
      }
      case 'restartLoop':
        restartLoop();
        showMidiToast('MIDI: Restart Phrase');
        break;
      case 'cycleMode': {
        const order: PracticeMode[] = ['wait', 'rhythm', 'listen'];
        const nextMode = order[(order.indexOf(modeRef.current) + 1) % order.length];
        setMode(nextMode);
        showMidiToast(`MIDI: Mode → ${nextMode.toUpperCase()}`);
        break;
      }
      case 'toggleFocusLoop':
        setFocusLoopOnly((v) => !v);
        showMidiToast('MIDI: Toggled Focus Loop');
        break;
      case 'toggleMetronome':
        setMetronomeOn((v) => !v);
        showMidiToast('MIDI: Toggled Metronome');
        break;
      case 'tempoDown':
        setTempoPercent((t) => {
          const next = Math.max(25, t - 5);
          showMidiToast(`MIDI: Tempo ${next}%`);
          return next;
        });
        break;
      case 'tempoUp':
        setTempoPercent((t) => {
          const next = Math.min(120, t + 5);
          showMidiToast(`MIDI: Tempo ${next}%`);
          return next;
        });
        break;
      case 'tempoKnob': {
        const pct = Math.round((25 + (value / 127) * 95) / 5) * 5;
        setTempoPercent(Math.max(25, Math.min(120, pct)));
        break;
      }
      case 'hintOpacityKnob': {
        const op = Math.round((value / 127) * 20) / 20;
        setHintMode('fade');
        setHintOpacity(Math.max(0, Math.min(1, op)));
        break;
      }
      case 'volumeKnob': {
        const nextVol = Math.round((value / 127) * 100) / 100;
        setVolume(Math.max(0, Math.min(1, nextVol)));
        break;
      }
    }
  };

  // Initialize Web MIDI once
  useEffect(() => {
    void midiManager.init();

    const unsubState = midiManager.onStateChange((st) => {
      setMidiStatus(st.status);
      setMidiDevices(st.devices);
      setSelectedMidiId(st.selectedDeviceId);
      setMidiSysexEnabled(st.sysexEnabled);
      setMidiError(st.error);
    });

    const unsubRaw = midiManager.onRawSignal((sig) => {
      setLastRawMidi(sig);

      // MIDI Learn capture mode
      const learning = learningActionRef.current;
      if (learning) {
        const def = MIDI_ACTION_DEFS.find((d) => d.id === learning);
        // Ignore button-release CC 0 during discrete learn, and require CC for continuous knobs
        if (def?.continuous && sig.kind !== 'cc') return;
        if (!def?.continuous && sig.kind === 'cc' && sig.value < 64) return;

        const spec = signalToBindingSpec(sig);
        setMidiBindings((prev) => {
          const next: MidiBindingsMap = { ...prev, [learning]: [spec] };
          saveMidiBindings(next);
          return next;
        });
        setLearningAction(null);
        learningActionRef.current = null;
        showMidiToast(`Mapped ${def?.label ?? learning} → ${spec.label}`);
        return;
      }

      // Normal hardware transport & knob dispatch
      const hits = matchMidiActions(sig, midiBindingsRef.current);
      for (const h of hits) {
        executeMidiActionRef.current(h.action, h.value);
      }
    });

    const unsubNote = midiManager.onNote((ev: MidiNoteEvent) => {
      // Do not play piano sound or score a note if we're in MIDI Learn or if this pad/note is bound to a control
      if (learningActionRef.current !== null) return;
      if (isNoteBoundToAction(ev.channel, ev.midi, midiBindingsRef.current)) return;
      handleNoteInputRef.current(ev.midi, ev.type, ev.velocity);
    });

    const unsubCC = midiManager.onControl((ev) => {
      if (ev.controller === 64) {
        const down = ev.value >= 64;
        audioEngine.setSustain(down);
        sustainDownRef.current = down;
        setSustainDown(down);
        if (down) {
          // Auto-reveal the Syncopated Pedal Ribbon the moment a real CC64 pedal is pressed
          setShowPedalGuide(true);
        }
        if (isPlayingRef.current && modeRef.current === 'rhythm' && rhythmSessionRef.current) {
          const elapsedMs = (audioEngine.getCurrentTime() - loopAudioStartSecRef.current) * 1000;
          rawTakeEventsRef.current.push({
            type: 'sustain',
            timeSec: Math.max(0, elapsedMs / 1000),
            sustainDown: down,
          });
          if (currentTimedBeatRef.current !== null && !inCountInRef.current) {
            const pEv: RecordedPedalEvent = {
              beat: currentTimedBeatRef.current,
              timeSec: Math.max(0, elapsedMs / 1000),
              down,
            };
            pedalEventsRef.current = [...pedalEventsRef.current, pEv];
            setPedalEvents(pedalEventsRef.current);
          }
          const closedHolds = rhythmSessionRef.current.recordSustain(down, elapsedMs);
          for (const holdFb of closedHolds) {
            if (holdFb.kind === 'clean') continue;
            const ev = noteByIdRef.current.get(holdFb.noteId);
            if (ev) {
              recordSheetNoteHoldRef.current(
                ev.measureNumber,
                ev.beatInMeasure,
                ev.midi,
                holdFb.kind === 'early' ? 'short' : 'long',
              );
            }
          }
        }
        if (!down && pedalHeldMidisRef.current.size > 0) {
          pedalHeldMidisRef.current.clear();
          setPedalHeldMidis(new Set());
        }
      }
    });

    return () => {
      unsubState();
      unsubRaw();
      unsubNote();
      unsubCC();
    };
  }, [showMidiToast]);

  // Global keyboard shortcuts (Space, R, [, ], 1/2/3)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopRepeat((v) => !v);
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        restartLoop();
      } else if (e.key === '[') {
        e.preventDefault();
        shiftLoop(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        shiftLoop(1);
      } else if (e.key === '1') {
        setMode('wait');
      } else if (e.key === '2') {
        setMode('rhythm');
      } else if (e.key === '3') {
        setMode('listen');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Shift loop window forward/backward by its current span
  const shiftLoop = (dir: -1 | 1) => {
    const span = Math.max(1, endMeasure - startMeasure + 1);
    const firstM = score.measures[0]?.number ?? 1;
    const lastM = maxMeasureNum;
    let nextStart = startMeasure + dir * span;
    let nextEnd = nextStart + span - 1;

    if (nextStart < firstM) {
      nextStart = firstM;
      nextEnd = Math.min(lastM, firstM + span - 1);
    }
    if (nextEnd > lastM) {
      nextEnd = lastM;
      nextStart = Math.max(firstM, lastM - span + 1);
    }
    setStartMeasure(nextStart);
    setEndMeasure(nextEnd);
  };

  // Handle MusicXML / MXL file upload
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const xml = await extractMusicXmlFromFile(file);
      const parsed = parseMusicXml(xml);
      savedRepertoireRef.current = null;
      setActiveTraining(null);
      setSelectedStarterId('custom');
      applyScore(parsed);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to parse MusicXML file');
    } finally {
      e.target.value = '';
    }
  };

  // Switch instrument voice (offline synth or cached smplr sampled instrument).
  // Takes effect immediately (or as soon as samples finish loading) even mid-playback!
  const handleInstrumentChange = async (nextId: SoundInstrumentId) => {
    const reqGen = ++instrumentReqGenRef.current;
    const alreadyLoaded = audioEngine.isInstrumentLoaded(nextId);
    if (!alreadyLoaded) {
      setPendingInstrumentId(nextId);
      setLoadingInstrument(true);
    }

    const ok = await audioEngine.setInstrument(nextId);
    // Ignore stale completions if the user picked another instrument while this one downloaded
    if (reqGen !== instrumentReqGenRef.current) return;

    setPendingInstrumentId(null);
    setLoadingInstrument(false);

    if (ok) {
      setInstrumentId(nextId);
      // If Listen mode (or Rhythm mode with active backing voices) is currently playing,
      // seamlessly reschedule remaining notes in place on the new instrument without restarting!
      if (isPlayingRef.current && modeRef.current !== 'wait') {
        const needsReschedule =
          modeRef.current === 'listen' ||
          (modeRef.current === 'rhythm' && backingOnRef.current && loopNotesBacking.length > 0);
        if (needsReschedule) {
          const beatNow = inCountInRef.current
            ? undefined
            : (currentTimedBeatRef.current ?? undefined);
          restartLoopFnRef.current?.(tempoPercentRef.current, beatNow);
        }
      }
    } else {
      setUploadError(
        `Could not download samples for "${nextId}" (check internet connection). Staying on current sound.`,
      );
    }
  };

  // Switch between Both Hands, RH Only, or LH Only (removes the other hand from score & playback)
  const selectHandFilter = (next: HandFilter) => {
    setHandFilter(next);
    // Ensure all voices belonging to the newly selected hand(s) are enabled
    setActiveVoiceKeys((prev) => {
      const updated = new Set(prev);
      for (const v of score.voices) {
        if (next === 'both' || v.hand === next) {
          updated.add(v.voiceKey);
        }
      }
      return updated;
    });
  };

  // Toggle Left Hand or Right Hand on the unified [ LH | RH ] split pill.
  // Deselecting one switches to the other; deselecting the last remaining hand re-enables both!
  const toggleHandSide = (side: Hand) => {
    const nextLh = side === 'LH' ? !activeHands.LH : activeHands.LH;
    const nextRh = side === 'RH' ? !activeHands.RH : activeHands.RH;
    if (!nextLh && !nextRh) {
      selectHandFilter('both');
    } else if (nextLh && nextRh) {
      selectHandFilter('both');
    } else {
      selectHandFilter(nextLh ? 'LH' : 'RH');
    }
  };

  // Toggle individual voice isolation (within visible hand(s))
  const visibleVoices = useMemo(
    () => score.voices.filter((v) => activeHands[v.hand]),
    [score.voices, activeHands],
  );

  const toggleVoice = (voiceKey: string) => {
    setActiveVoiceKeys((prev) => {
      const next = new Set(prev);
      if (next.has(voiceKey)) {
        const remainingVisible = visibleVoices.filter(
          (v) => v.voiceKey !== voiceKey && next.has(v.voiceKey),
        );
        if (remainingVisible.length >= 1) next.delete(voiceKey);
      } else {
        next.add(voiceKey);
      }
      return next;
    });
  };

  const soloVoice = (voiceKey: string) => {
    setActiveVoiceKeys(new Set([voiceKey]));
  };

  const enableAllVoices = () => {
    setActiveVoiceKeys((prev) => {
      const next = new Set(prev);
      for (const v of visibleVoices) next.add(v.voiceKey);
      return next;
    });
  };

  // Heatmap click handler
  const handleHeatmapSelect = (mNum: number, extendRange: boolean) => {
    if (extendRange) {
      if (mNum < startMeasure) {
        setStartMeasure(mNum);
      } else {
        setEndMeasure(mNum);
      }
    } else {
      const span = Math.min(4, Math.max(1, endMeasure - startMeasure + 1));
      setStartMeasure(mNum);
      setEndMeasure(Math.min(maxMeasureNum, mNum + span - 1));
    }
  };

  // Cold Run readiness check: full piece, hints off, single pass at 100% tempo (restores on exit)
  const handleToggleColdRun = useCallback(() => {
    stopPlayback();
    if (isColdRunActiveRef.current) {
      const saved = coldRunSavedRef.current;
      coldRunSavedRef.current = null;
      setIsColdRunActive(false);
      if (saved) {
        setStartMeasure(saved.startMeasure);
        setEndMeasure(saved.endMeasure);
        setMode(saved.mode);
        setHintMode(saved.hintMode);
        setLoopRepeat(saved.loopRepeat);
        setTempoPercent(saved.tempoPercent);
        setFocusLoopOnly(saved.focusLoopOnly);
      }
      return;
    }

    coldRunSavedRef.current = {
      startMeasure,
      endMeasure,
      mode,
      hintMode,
      loopRepeat,
      tempoPercent,
      focusLoopOnly,
    };
    const firstNum = score.measures[0]?.number ?? 1;
    setStartMeasure(firstNum);
    setEndMeasure(maxMeasureNum);
    setMode('rhythm');
    setRhythmTapOnly(false);
    setHintMode('off');
    setLoopRepeat(false);
    setTempoPercent(100);
    setFocusLoopOnly(false);
    setIsColdRunActive(true);
    setRampBanner(
      `Cold Run Ready (mm.${firstNum}–${maxMeasureNum} · Hints OFF · 100% Tempo) — press Play / Space to test readiness!`,
    );
    window.setTimeout(() => setRampBanner(null), 5000);
  }, [
    stopPlayback,
    startMeasure,
    endMeasure,
    mode,
    hintMode,
    loopRepeat,
    tempoPercent,
    focusLoopOnly,
    score.measures,
    maxMeasureNum,
  ]);

  // Weakest-Bars Smart Queue: jump straight to lowest-mastery 2-4 bar phrase (+ 1-bar lead-in)
  const handlePracticeWeakest = useCallback(
    (weakStart: number, weakEnd: number, reason: string) => {
      stopPlayback();
      setStartMeasure(weakStart);
      setEndMeasure(weakEnd);
      setCursorPos({ measure: weakStart, beat: 0 });
      setRampBanner(`Smart Queue: ${reason}`);
      window.setTimeout(() => setRampBanner(null), 4200);
    },
    [stopPlayback],
  );

  // Guided Mastery Ladder step click: configure hand, mode, and tempo for the chosen milestone
  const handleSelectLadderStep = useCallback(
    (stepId: 'lh' | 'rh' | 'wait_both' | 'rhythm_slow' | 'rhythm_target') => {
      stopPlayback();
      if (stepId === 'lh') {
        selectHandFilter('LH');
        setMode('wait');
        setRampBanner('Mastery Ladder · Step 1: Left Hand Only in Wait Mode');
      } else if (stepId === 'rh') {
        selectHandFilter('RH');
        setMode('wait');
        setRampBanner('Mastery Ladder · Step 2: Right Hand Only in Wait Mode');
      } else if (stepId === 'wait_both') {
        selectHandFilter('both');
        setMode('wait');
        setRampBanner('Mastery Ladder · Step 3: Hands Together in Wait Mode');
      } else if (stepId === 'rhythm_slow') {
        selectHandFilter('both');
        setMode('rhythm');
        setRhythmTapOnly(false);
        setTempoPercent(60);
        setRampBanner('Mastery Ladder · Step 4: Rhythm Mode at 60% Tempo');
      } else {
        selectHandFilter('both');
        setMode('rhythm');
        setRhythmTapOnly(false);
        setTempoPercent(90);
        setRampBanner('Mastery Ladder · Step 5: Rhythm Mode at 90% Target Tempo');
      }
      window.setTimeout(() => setRampBanner(null), 3800);
    },
    [stopPlayback, selectHandFilter],
  );

  // Structure Explorer occurrence click: loop that occurrence, jump cursor there, and pin sibling highlights
  const handleSelectStructureOccurrence = useCallback(
    (pattern: RecurringPattern, occ: PatternOccurrence) => {
      stopPlayback();
      setInspectedSlice(null);
      setStartMeasure(occ.startMeasure);
      setEndMeasure(occ.endMeasure);
      setCursorPos({
        measure: occ.startMeasure,
        beat: occ.startBeatInMeasure ?? 0,
      });
      setPinnedPatternId(pattern.id);
    },
    [stopPlayback],
  );

  // Click any note on the rendered sheet music to jump the play marker there & highlight its keys
  const handleSheetSeek = useCallback(
    (measureNumber: number, beatInMeasure: number) => {
      cancelWaitHold();
      satisfiedInSliceRef.current.clear();
      waitPassFinishedRef.current = false;

      // Case 1: Clicked inside the active loop range -> snap active slice & cursor directly
      const inRange =
        measureNumber >= startMeasure &&
        measureNumber <= endMeasure &&
        activeSlices.length > 0;

      if (inRange) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < activeSlices.length; i++) {
          const sl = activeSlices[i];
          const mDiff = Math.abs(sl.measureNumber - measureNumber);
          const bDiff = Math.abs(sl.beatInMeasure - beatInMeasure);
          const dist = mDiff * 100 + bDiff;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        const target = activeSlices[bestIdx];
        if (!target) return;

        setInspectedSlice(null);
        sliceIdxRef.current = bestIdx;
        setCurrentSliceIdx(bestIdx);
        setCursorPos({ measure: target.measureNumber, beat: target.beatInMeasure });
        setNoteProgress({
          progress: 0,
          phase: isPlayingRef.current && modeRef.current === 'wait' ? 'waiting' : 'idle',
          label: `m.${target.measureNumber} — ${target.notes.map((n) => n.pitchName).join(' + ')}`,
          holdingMidis: new Set(),
          beatLabel: `m.${target.measureNumber} · beat ${(target.beatInMeasure + 1).toFixed(1).replace(/\.0$/, '')}`,
        });

        if (isPlayingRef.current && modeRef.current !== 'wait') {
          restartLoopFnRef.current?.(tempoPercentRef.current, target.startBeat);
        }
        return;
      }

      // Case 2: Clicked outside the active loop range (Full Score view) -> preview those exact keys without altering the loop
      const measureSlices = buildChordSlices(
        score,
        measureNumber,
        measureNumber,
        activeHands,
        activeVoiceKeys,
      );
      if (measureSlices.length === 0) {
        setCursorPos({ measure: measureNumber, beat: beatInMeasure });
        return;
      }

      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < measureSlices.length; i++) {
        const dist = Math.abs(measureSlices[i].beatInMeasure - beatInMeasure);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      const target = measureSlices[bestIdx];
      const attackMidis = new Set(target.notes.map((n) => n.midi));
      const activeScoreNotes = score.notes.filter(
        (n) => activeHands[n.hand] && activeVoiceKeys.has(n.voiceKey),
      );
      const sustained = getSustainedNotesAtBeat(activeScoreNotes, target.startBeat, attackMidis);

      setCursorPos({ measure: target.measureNumber, beat: target.beatInMeasure });
      setInspectedSlice({
        slice: target,
        nextSlice: measureSlices[bestIdx + 1],
        sustained,
      });
      setNoteProgress({
        progress: 0,
        phase: 'idle',
        label: `Preview m.${target.measureNumber} — ${target.notes.map((n) => n.pitchName).join(' + ')}`,
        holdingMidis: new Set(),
        beatLabel: `m.${target.measureNumber} · beat ${(target.beatInMeasure + 1).toFixed(1).replace(/\.0$/, '')}`,
      });
    },
    [cancelWaitHold, startMeasure, endMeasure, activeSlices, score, activeHands, activeVoiceKeys],
  );

  // Compute expected, sustained (keep-holding), and lookahead notes for the 61-key guide
  const currentSlice = inspectedSlice?.slice ?? activeSlices[currentSliceIdx];
  const nextSlice = inspectedSlice ? inspectedSlice.nextSlice : activeSlices[currentSliceIdx + 1];
  const expectedNotes: NoteEvent[] = currentSlice ? currentSlice.notes : [];
  const lookaheadNotes: NoteEvent[] = nextSlice ? nextSlice.notes : [];
  const sustainedNotes = useMemo(() => {
    if (inspectedSlice) return inspectedSlice.sustained;
    if (!currentSlice) return [];
    const attackMidis = new Set(currentSlice.notes.map((n) => n.midi));
    return getSustainedNotesAtBeat(loopNotesActive, currentSlice.startBeat, attackMidis);
  }, [inspectedSlice, currentSlice, loopNotesActive]);

  const sustainedActiveMidis = useMemo(() => {
    if (pedalHeldMidis.size === 0) return pressedMidis;
    const merged = new Set(pressedMidis);
    for (const m of pedalHeldMidis) merged.add(m);
    return merged;
  }, [pressedMidis, pedalHeldMidis]);

  // Detect keys held down past their written duration ("↑ LIFT" cue after a 220ms legato grace)
  const [overheldMidis, setOverheldMidis] = useState<Set<number>>(new Set());
  useEffect(() => {
    if (!isPlaying || mode === 'listen' || pressedMidis.size === 0) {
      setOverheldMidis((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }

    const allowedMidis = new Set<number>();
    for (const n of expectedNotes) allowedMidis.add(n.midi);
    for (const n of sustainedNotes) allowedMidis.add(n.midi);
    for (const m of noteProgress.holdingMidis) allowedMidis.add(m);
    for (const m of wrongMidiFlash) allowedMidis.add(m);

    const candidates = new Set<number>();
    for (const m of pressedMidis) {
      if (!allowedMidis.has(m)) candidates.add(m);
    }

    // Immediately drop any key that was released or became expected/sustained again
    setOverheldMidis((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const m of prev) {
        if (candidates.has(m)) next.add(m);
        else changed = true;
      }
      return changed ? next : prev;
    });

    if (candidates.size === 0) return;

    // Gentle 220ms legato grace so normal finger transitions never flicker "LIFT"
    const timer = window.setTimeout(() => {
      setOverheldMidis(new Set(candidates));
      if (modeRef.current === 'wait' && isPlayingRef.current) {
        for (const m of candidates) {
          waitOverheldKeysRef.current.add(`${sliceIdxRef.current}:${m}`);
          const prevEv = lastPlayedNoteByMidiRef.current.get(m);
          if (prevEv) {
            recordSheetNoteHoldRef.current(
              prevEv.measureNumber,
              prevEv.beatInMeasure,
              prevEv.midi,
              'long',
            );
          }
        }
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [isPlaying, mode, pressedMidis, expectedNotes, sustainedNotes, noteProgress.holdingMidis, wrongMidiFlash]);

  const keyRange = KEY_RANGES[keyRangeKey];

  const lockPianoRollViewport =
    showPianoRoll &&
    !showDifficultyDetails &&
    !showStructurePanel &&
    !showMidiMap &&
    !showTrainingStudio;

  return (
    <div className={`app-shell ${lockPianoRollViewport ? 'piano-roll-viewport' : ''}`}>
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand-group">
          <a
            href="https://dennisforbes.ca/blog/microblog/2026/12/learning_piano_because_of_godel_escher_bach/"
            target="_blank"
            rel="noopener noreferrer"
            className="brand-logo"
            title="Read the story behind ClavierLab: Learning Piano Because of Gödel, Escher, Bach"
          >
            <Music size={18} />
            <span>ClavierLab</span>
          </a>

          <select
            className="score-select"
            value={selectedStarterId}
            disabled={loadingScore}
            onChange={async (e) => {
              const id = e.target.value;
              const found = STARTER_SCORES.find((s) => s.id === id);
              if (!found) return;
              try {
                setLoadingScore(true);
                setUploadError(null);
                const xml = await loadStarterScoreXml(found);
                const parsed = parseMusicXml(xml, found.id);
                // For very long scores (like 206-bar Ricercar a 6), ensure Focus Loop is on for fast engraving
                if (parsed.measures.length > 48) {
                  setFocusLoopOnly(true);
                }
                savedRepertoireRef.current = null;
                setActiveTraining(null);
                applyScore(parsed, found.id);
              } catch (err) {
                setUploadError(err instanceof Error ? err.message : 'Failed to load score');
              } finally {
                setLoadingScore(false);
              }
            }}
          >
            {Array.from(new Set(STARTER_SCORES.map((s) => s.tier))).map((tier) => (
              <optgroup key={tier} label={tier}>
                {STARTER_SCORES.filter((s) => s.tier === tier).map((s) => (
                  <option key={s.id} value={s.id}>
                    [{s.difficultyScore}/100] {s.label}
                  </option>
                ))}
              </optgroup>
            ))}
            {selectedStarterId === 'custom' && (
              <optgroup label="Custom Upload">
                <option value="custom">Loaded: {score.title}</option>
              </optgroup>
            )}
          </select>

          <label className="btn btn-secondary upload-btn" title="Load any .musicxml, .xml, or .mxl score (e.g. full Ricercar a 6)">
            <Upload size={14} />
            <span>Load XML</span>
            <input
              type="file"
              accept=".xml,.musicxml,.mxl"
              onChange={handleFileUpload}
              hidden
            />
          </label>
        </div>

        <div className="status-group">
          <div className="instrument-pill" title="Select keyboard/instrument voice (samples are cached locally after first load)">
            <Volume2 size={14} />
            <select
              className="instrument-select"
              value={pendingInstrumentId ?? instrumentId}
              onChange={(e) => void handleInstrumentChange(e.target.value as SoundInstrumentId)}
            >
              {Array.from(new Set(INSTRUMENT_OPTIONS.map((o) => o.group))).map((grp) => (
                <optgroup key={grp} label={grp}>
                  {INSTRUMENT_OPTIONS.filter((o) => o.group === grp).map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {loadingInstrument && opt.id === (pendingInstrumentId ?? instrumentId)
                        ? `Loading ${opt.label}...`
                        : opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {loadingInstrument && <span className="loading-dot">Loading...</span>}
          </div>

          <div
            className={`volume-pill ${volume === 0 ? 'is-muted' : ''}`}
            title="Master tab volume (click icon to mute, or bind to a MIDI fader in MIDI Controls → Tab Volume Fader)"
          >
            <button
              type="button"
              className="volume-mute-btn"
              onClick={() =>
                setVolume((v) => (v > 0 ? 0 : lastNonZeroVolumeRef.current || 0.75))
              }
              aria-label={volume === 0 ? 'Unmute tab audio' : 'Mute tab audio'}
              title={volume === 0 ? 'Unmute' : 'Mute'}
            >
              {volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <input
              type="range"
              className="volume-slider"
              min={0}
              max={100}
              step={1}
              value={Math.round(volume * 100)}
              aria-label="Master tab volume"
              onChange={(e) => setVolume(Number(e.target.value) / 100)}
            />
            <span className="volume-pct">{Math.round(volume * 100)}%</span>
          </div>

          <div
            className={`tuning-pill ${
              temperamentId !== 'equal' || referencePitch !== '440' ? 'is-historical' : ''
            }`}
            title={`${TEMPERAMENT_MAP[temperamentId].label} (${
              referencePitch === '415' ? 'Baroque A=415 Hz' : 'Modern A=440 Hz'
            }): ${TEMPERAMENT_MAP[temperamentId].description}`}
          >
            <select
              className="tuning-select"
              value={temperamentId}
              aria-label="Musical temperament tuning"
              onChange={(e) => setTemperamentId(e.target.value as TemperamentId)}
            >
              {TEMPERAMENT_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`pitch-ref-btn ${referencePitch === '415' ? 'baroque' : ''}`}
              onClick={() => setReferencePitch((p) => (p === '440' ? '415' : '440'))}
              title={
                referencePitch === '415'
                  ? 'Baroque concert pitch (A=415 Hz, ~1 semitone lower). Click for modern A=440 Hz.'
                  : 'Modern concert pitch (A=440 Hz). Click to switch to Baroque A=415 Hz.'
              }
            >
              A={referencePitch}
            </button>
          </div>

          <div className={`midi-pill status-${midiStatus}`} title={midiError || 'Web MIDI Device'}>
            <Usb size={14} />
            {midiDevices.length > 0 ? (
              <select
                className="midi-select"
                value={selectedMidiId ?? ''}
                onChange={(e) => midiManager.selectDevice(e.target.value || null)}
              >
                <option value="">All MIDI Inputs</option>
                {midiDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            ) : (
              <span>
                {midiStatus === 'unsupported'
                  ? 'Use Chrome for MIDI'
                  : midiStatus === 'denied'
                    ? 'MIDI Blocked'
                    : 'No MIDI (Click keys to test)'}
              </span>
            )}
          </div>

          <button
            type="button"
            className={`btn btn-pill training-open-btn ${showTrainingStudio ? 'active' : ''}`}
            onClick={() => setShowTrainingStudio((v) => !v)}
            title="Open Training Studio: Key Warm-Up Gym (scales, arpeggios, cadences), Sight-Reading Generator, and MIDI Flash Drills"
          >
            <GraduationCap size={14} />
            <span>Training</span>
          </button>

          <button
            type="button"
            className={`btn btn-pill ${showMidiMap || learningAction ? 'active' : ''}`}
            onClick={() => {
              setShowMidiMap((v) => !v);
              setLearningAction(null);
            }}
            title="Map your Alesis QX61 transport buttons (Play, Stop, Back, Forward, Loop), pads, and knobs"
          >
            <Gamepad2 size={14} />
            <span>MIDI Map</span>
          </button>
        </div>
      </header>

      {/* Collapsible Hardware MIDI Transport & Knob Mapping Panel */}
      {showMidiMap && (
        <section className="midimap-panel">
          <div className="midimap-header">
            <div className="midimap-title-group">
              <strong>Alesis QX61 / MIDI Controller Mapping</strong>
              <span className="muted small">
                Pre-mapped for QX61 transport (CC 114–119 &amp; MMC{midiSysexEnabled ? ' active' : ''}).
                Click <strong>Learn</strong> then press any button, pad, or knob to rebind.
              </span>
            </div>
            <div className="midimap-header-right">
              <span className="midi-monitor-pill">
                Last signal:{' '}
                <strong>
                  {lastRawMidi ? `${lastRawMidi.label} (val ${lastRawMidi.value})` : 'waiting…'}
                </strong>
              </span>
              <button
                type="button"
                className="btn btn-pill"
                onClick={() => {
                  setLearningAction(null);
                  setMidiBindings(resetMidiBindings());
                  showMidiToast('Reset to Alesis QX61 defaults');
                }}
              >
                Reset QX61 Defaults
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setLearningAction(null);
                  setShowMidiMap(false);
                }}
              >
                Close
              </button>
            </div>
          </div>

          <div className="midimap-grid">
            {MIDI_ACTION_DEFS.map((def) => {
              const bound = midiBindings[def.id] ?? [];
              const isLearning = learningAction === def.id;
              return (
                <div
                  key={def.id}
                  className={`midimap-card ${isLearning ? 'is-learning' : ''}`}
                >
                  <div className="midimap-card-info">
                    <span className="midimap-action-name">{def.label}</span>
                    <span className="midimap-action-desc">{def.description}</span>
                    <div className="midimap-bindings-row">
                      {bound.length > 0 ? (
                        bound.map((b, idx) => (
                          <span key={`${b.kind}_${b.number}_${idx}`} className="binding-tag">
                            {b.label}
                          </span>
                        ))
                      ) : (
                        <span className="muted small">Unassigned</span>
                      )}
                    </div>
                  </div>
                  <div className="midimap-card-actions">
                    <button
                      type="button"
                      className={`btn btn-pill ${isLearning ? 'learning-btn' : ''}`}
                      onClick={() => setLearningAction(isLearning ? null : def.id)}
                    >
                      {isLearning ? 'Press MIDI…' : 'Learn'}
                    </button>
                    {bound.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => {
                          setMidiBindings((prev) => {
                            const next: MidiBindingsMap = { ...prev, [def.id]: [] };
                            saveMidiBindings(next);
                            return next;
                          });
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {uploadError && <div className="error-banner">{uploadError}</div>}
      {activeDailySession && (() => {
        const curBlock = activeDailySession.blocks[activeDailySession.blockIdx];
        const mins = Math.floor(activeDailySession.remainingSec / 60);
        const secs = String(activeDailySession.remainingSec % 60).padStart(2, '0');
        const isLast = activeDailySession.blockIdx >= activeDailySession.blocks.length - 1;
        return (
          <div className="daily-active-banner" role="region" aria-label="Active daily session timer">
            <span className="daily-active-info">
              <Flame size={14} />{' '}
              <strong>
                Daily Session ({activeDailySession.blockIdx + 1}/{activeDailySession.blocks.length})
              </strong>
              : {curBlock?.title}
              <span className="daily-countdown-pill">
                {mins}:{secs}
              </span>
            </span>
            <div className="training-active-actions">
              <button
                type="button"
                className="btn btn-pill active"
                onClick={handleAdvanceDailyBlock}
              >
                {isLast ? 'Finish & Log Streak' : 'Next Block →'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setActiveDailySession(null)}
              >
                End
              </button>
            </div>
          </div>
        );
      })()}
      {activeTraining && (
        <div className="training-active-banner">
          <span className="training-active-label">
            <GraduationCap size={14} />{' '}
            <strong>
              {activeTraining.kind === 'warmup' ? 'Key Warm-Up' : 'Sight-Reading'}
            </strong>
            : {activeTraining.subtitle}
          </span>
          <div className="training-active-actions">
            {activeTraining.kind === 'sightread' && (
              <button
                type="button"
                className="btn btn-pill active"
                onClick={handleNextUnseenSightRead}
              >
                Next Unseen
              </button>
            )}
            <button
              type="button"
              className="btn btn-pill"
              onClick={() => setShowTrainingStudio(true)}
            >
              Change Drill
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleReturnToRepertoire}
            >
              Return to {activeTraining.originalTitle}
            </button>
          </div>
        </div>
      )}
      {showTrainingStudio && (
        <TrainingStudio
          activeTab={trainingTab}
          onTabChange={setTrainingTab}
          pieceTitle={savedRepertoireRef.current?.score.title ?? score.title}
          pieceKeyFifths={
            savedRepertoireRef.current?.score.keySignature.fifths ?? score.keySignature.fifths
          }
          pieceIsMinor={
            savedRepertoireRef.current
              ? detectIsMinorKey(savedRepertoireRef.current.score)
              : scoreIsMinor
          }
          onLaunchWarmup={(ex, hands) => launchGeneratedExercise('warmup', ex, hands)}
          onLaunchSightReading={(ex, opts) =>
            launchGeneratedExercise('sightread', ex, opts.hands, opts)
          }
          dailySessionSlot={(() => {
            const baseScore = savedRepertoireRef.current?.score ?? score;
            const baseMinor = detectIsMinorKey(baseScore);
            const baseKey = getKeyDisplayLabel(
              baseScore.keySignature.fifths,
              baseMinor ? 'minor' : 'major',
            );
            const baseProg = loadScoreProgress(baseScore.id);
            const due = selectReviewDuePhrase(baseScore.measures, baseProg);
            const weak = selectWeakestPhrase(baseScore.measures, baseProg, 3);
            const repHint = due
              ? `Refresh Review Due bars (mm.${due.startMeasure}–${due.endMeasure})`
              : weak
                ? weak.reason
                : 'Polish your active phrase on the Mastery Ladder';
            return (
              <DailySessionPanel
                pieceTitle={baseScore.title}
                keyLabel={baseKey}
                repertoireHint={repHint}
                stats={dailyStats}
                isSessionActive={Boolean(activeDailySession)}
                onStartSession={handleStartDailySession}
              />
            );
          })()}
          flashDrillSlot={<FlashDrillsPanel incomingMidiEvent={flashMidiEvent} />}
          voiceLeadingSlot={
            <VoiceLeadingPanel
              pieceKeyFifths={
                savedRepertoireRef.current?.score.keySignature.fifths ?? score.keySignature.fifths
              }
              incomingMidiEvent={flashMidiEvent}
            />
          }
          independenceSlot={
            <HandIndependencePanel
              incomingMidiEvent={flashMidiEvent}
              incomingMidiRelease={flashMidiRelease}
              onLaunchStudy={(ex) => launchGeneratedExercise('warmup', ex, 'both')}
            />
          }
          onClose={() => setShowTrainingStudio(false)}
        />
      )}
      {rampBanner && (
        <div className="ramp-banner">
          <Sparkles size={15} /> {rampBanner}
        </div>
      )}

      {/* Main Transport & Practice Control Strip */}
      <section className="control-bar">
        {/* Playback & Mode */}
        <div className="control-group">
          <button
            type="button"
            className={`btn btn-primary play-btn ${isPlaying ? 'playing' : ''}`}
            onClick={togglePlay}
            title="Play / Stop (Space)"
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            <span>{isPlaying ? 'Stop' : 'Play'}</span>
          </button>

          <button
            type="button"
            className={`btn btn-pill ${loopRepeat ? 'active' : ''}`}
            onClick={() => setLoopRepeat((v) => !v)}
            aria-pressed={loopRepeat}
            title={
              loopRepeat
                ? 'Loop ON (L): repeats automatically at the end of the selected bars. Click to stop after one pass for review.'
                : 'Loop OFF (L): plays once and stops so you can review your marks on the score. Click to repeat continuously.'
            }
          >
            <Repeat size={13} />
            <span>Loop</span>
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={restartLoop}
            title="Restart from first bar (R)"
          >
            <RotateCcw size={14} />
          </button>

          <div className="segmented">
            <button
              type="button"
              className={mode === 'wait' ? 'active' : ''}
              onClick={() => setMode('wait')}
              title="Wait Mode (1): Pauses at every note/chord until you play the right keys"
            >
              Wait
            </button>
            <button
              type="button"
              className={mode === 'rhythm' ? 'active' : ''}
              onClick={() => setMode('rhythm')}
              title="Rhythmic Mode (2): Timed play-along with pitch & timing scoring"
            >
              Rhythm
            </button>
            <button
              type="button"
              className={mode === 'listen' ? 'active' : ''}
              onClick={() => setMode('listen')}
              title="Listen Mode (3): Preview loop playback with key guide"
            >
              <Headphones size={12} /> Listen
            </button>
          </div>
        </div>

        {/* Loop Measure Range */}
        <div className="control-group">
          <span className="ctrl-label">mm.</span>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => shiftLoop(-1)}
            title="Previous phrase ([)"
          >
            <ArrowLeft size={13} />
          </button>
          <input
            type="number"
            className="num-input"
            min={score.measures[0]?.number ?? 1}
            max={endMeasure}
            value={startMeasure}
            onChange={(e) => {
              const v = Math.max(1, Math.min(endMeasure, Number(e.target.value) || 1));
              setStartMeasure(v);
            }}
          />
          <span className="muted">–</span>
          <input
            type="number"
            className="num-input"
            min={startMeasure}
            max={maxMeasureNum}
            value={endMeasure}
            onChange={(e) => {
              const v = Math.max(
                startMeasure,
                Math.min(maxMeasureNum, Number(e.target.value) || startMeasure),
              );
              setEndMeasure(v);
            }}
          />
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => shiftLoop(1)}
            title="Next phrase (])"
          >
            <ArrowRight size={13} />
          </button>

          <button
            type="button"
            className={`btn btn-pill ${focusLoopOnly ? 'active' : ''}`}
            onClick={() => setFocusLoopOnly((v) => !v)}
            title="Render only the looped measures large & centered, or show full score"
          >
            {focusLoopOnly ? 'Focus' : 'Full'}
          </button>
        </div>

        {/* Tempo */}
        <div
          className="tempo-pill"
          title={`Tempo: ${tempoPercent}% (${effectiveBpm} BPM)`}
        >
          <span className="tempo-pill-label">Tempo</span>
          <input
            type="range"
            min={25}
            max={120}
            step={5}
            value={tempoPercent}
            onChange={(e) => setTempoPercent(Number(e.target.value))}
            className="slider tempo-slider"
            aria-label="Tempo percentage"
          />
          <span className="tempo-readout">
            <strong>{tempoPercent}%</strong>
            <span className="muted">{effectiveBpm} bpm</span>
          </span>
        </div>

        {/* DAW Split-Buttons for Metronome & Practice Options */}
        <div className="control-group">
          {mode === 'rhythm' && (
            <button
              type="button"
              className={`btn btn-pill ${rhythmTapOnly ? 'active' : ''}`}
              onClick={() => setRhythmTapOnly((v) => !v)}
              title="Rhythm-Tap Mode: pitch-free rhythm training! Tap ANY key below Middle C for LH (low woodblock) and C4+ for RH (high woodblock)"
            >
              Rhythm Tap
            </button>
          )}

          <ToolbarPopover
            icon={<Clock size={13} />}
            label="Metronome"
            active={metronomeOn}
            badges={[
              ...(metronomeSubdivide ? ['&'] : []),
              ...(metronomeDropout ? ['DO'] : []),
              ...(countInOn ? ['CI'] : []),
            ]}
            onPrimaryClick={() => setMetronomeOn((v) => !v)}
            primaryTitle="Toggle Metronome ON/OFF (click arrow for & Ticks, Drop-Out & Count-in)"
            menuTitle="Metronome, subdivisions, Drop-Out & Count-in options"
          >
            <div className="tb-menu-header">Metronome &amp; Count-in</div>
            <ToolbarToggleRow
              label="Metronome Clicks"
              description="Audible beat pulse during playback & Wait Mode"
              checked={metronomeOn}
              onChange={() => setMetronomeOn((v) => !v)}
            />
            <ToolbarToggleRow
              label="& Subdivision Ticks"
              badge="&"
              description="Soft off-beat eighth-note ticks between main beats"
              checked={metronomeSubdivide}
              onChange={() => setMetronomeSubdivide((v) => !v)}
            />
            <ToolbarToggleRow
              label="Drop-Out Metronome"
              badge="DO"
              description="Alternates 1 bar audible, 1 bar silent to build internal pulse"
              checked={metronomeDropout}
              onChange={() => {
                setMetronomeDropout((v) => {
                  const next = !v;
                  if (next) setMetronomeOn(true);
                  return next;
                });
              }}
            />
            <ToolbarToggleRow
              label="Count-in Lead-in"
              badge="CI"
              description="Play 1–2 bars of count-in clicks before Rhythm passes"
              checked={countInOn}
              onChange={() => setCountInOn((v) => !v)}
            />
          </ToolbarPopover>

          {(() => {
            const practiceBadges: string[] = [];
            if (autoRampOn) practiceBadges.push('+5%');
            if (autoWeanHints) practiceBadges.push('Wean');
            if (enforceSustainHold) practiceBadges.push('Hold');
            if (trackTouch) practiceBadges.push('Dyn');
            if (backingOn) practiceBadges.push('Back');
            const compactBadges =
              practiceBadges.length <= 2
                ? practiceBadges
                : [practiceBadges[0], `+${practiceBadges.length - 1}`];
            return (
              <ToolbarPopover
                icon={<Sliders size={13} />}
                label="Practice"
                active={practiceBadges.length > 0}
                badges={compactBadges}
                menuTitle="Practice automation, hold check, touch dynamics & backing voices"
              >
                <div className="tb-menu-header">Practice &amp; Scoring Options</div>
                <ToolbarToggleRow
                  label="Auto +5% Tempo Ramp"
                  badge="+5%"
                  description={`Increase tempo +5% after ${streakTarget} passing rhythmic loops (≥90%)`}
                  checked={autoRampOn}
                  onChange={() => setAutoRampOn((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Auto-Wean Hints"
                  badge="Wean"
                  description="Step keyboard hints down (Always → 55% → Hesitation → Off) on passing loops"
                  checked={autoWeanHints}
                  onChange={() => setAutoWeanHints((v) => !v)}
                />
                <ToolbarToggleRow
                  label={waitPaced ? 'Paced Beats (Wait Mode)' : 'Instant Step (Wait Mode)'}
                  description="Glide smoothly through each note's beat duration in Wait Mode"
                  checked={waitPaced}
                  onChange={() => setWaitPaced((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Hold Check"
                  badge="Hold"
                  description="Require sustained/tied notes to remain held by finger or pedal"
                  checked={enforceSustainHold}
                  onChange={() => setEnforceSustainHold((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Touch / Dynamics Meter"
                  badge="Dyn"
                  description="Live pp–ff velocity meter & dynamic contrast evaluation"
                  checked={trackTouch}
                  onChange={() => setTrackTouch((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Backing Voices"
                  badge="Back"
                  description="Play muted voices softly as harmonic backing audio"
                  checked={backingOn}
                  onChange={() => setBackingOn((v) => !v)}
                />
                {score.tempoEvents.length > 1 && (
                  <ToolbarToggleRow
                    label="Expressive Score Tempo"
                    description="Follow written rit./stretto/a tempo changes instead of strict BPM"
                    checked={expressiveTempo}
                    onChange={() => setExpressiveTempo((v) => !v)}
                  />
                )}
              </ToolbarPopover>
            );
          })()}
        </div>
      </section>

      {/* Polyphonic Voice & Hint Controls Strip */}
      <section className="subcontrol-bar">
        {/* Hand & Voice Filters (Single-Hand Mode + Polyphonic Voices) */}
        <div className="voice-controls">
          <span className="ctrl-label">
            <HandIcon size={13} /> Hands:
          </span>
          <div className="hands-split-pill" role="group" aria-label="Active hands filter">
            <button
              type="button"
              className={`hand-half hand-half-lh ${activeHands.LH ? 'is-on' : ''}`}
              onClick={() => toggleHandSide('LH')}
              aria-pressed={activeHands.LH}
              title={
                handFilter === 'both'
                  ? 'Left Hand ON — click to disable LH (Right Hand only)'
                  : handFilter === 'LH'
                    ? 'Left Hand only — click to re-enable both hands'
                    : 'Left Hand OFF — click to enable both hands'
              }
            >
              LH
            </button>
            <button
              type="button"
              className={`hand-half hand-half-rh ${activeHands.RH ? 'is-on' : ''}`}
              onClick={() => toggleHandSide('RH')}
              aria-pressed={activeHands.RH}
              title={
                handFilter === 'both'
                  ? 'Right Hand ON — click to disable RH (Left Hand only)'
                  : handFilter === 'RH'
                    ? 'Right Hand only — click to re-enable both hands'
                    : 'Right Hand OFF — click to enable both hands'
              }
            >
              RH
            </button>
          </div>

          <span className="divider" />

          {(() => {
            const enabledCount = visibleVoices.filter((v) => activeVoiceKeys.has(v.voiceKey)).length;
            const isFiltered = enabledCount < visibleVoices.length;
            return (
              <ToolbarPopover
                variant="chip"
                align="left"
                icon={<Layers size={12} />}
                label="Voices"
                active={isFiltered}
                badges={isFiltered ? [`${enabledCount}/${visibleVoices.length}`] : []}
                menuTitle="Isolate or solo individual polyphonic voices (great for fugues & counterpoint)"
              >
                <div className="tb-menu-header-row">
                  <span className="tb-menu-header">Polyphonic Voices</span>
                  {isFiltered && (
                    <button
                      type="button"
                      className="btn btn-ghost tb-voices-all-btn"
                      onClick={enableAllVoices}
                    >
                      Enable All
                    </button>
                  )}
                </div>
                {visibleVoices.map((v) => {
                  const active = activeVoiceKeys.has(v.voiceKey);
                  return (
                    <div
                      key={v.voiceKey}
                      className={`tb-voice-row ${active ? 'is-checked' : ''}`}
                    >
                      <button
                        type="button"
                        className="tb-voice-main"
                        onClick={() => toggleVoice(v.voiceKey)}
                        title={`Toggle ${v.label} (${v.hand}, ${v.noteCount} notes)`}
                      >
                        <span className="voice-dot" style={{ background: v.color }} />
                        <span className="tb-toggle-text">
                          <span className="tb-toggle-label">
                            V{v.voiceIndex} · {v.label}
                          </span>
                          <span className="tb-toggle-desc">
                            {v.hand} · {v.noteCount} notes
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="tb-solo-btn"
                        onClick={() => soloVoice(v.voiceKey)}
                        title={`Solo V${v.voiceIndex} only`}
                      >
                        Solo
                      </button>
                      <button
                        type="button"
                        className={`tb-switch ${active ? 'is-on' : ''}`}
                        onClick={() => toggleVoice(v.voiceKey)}
                        aria-label={`Toggle voice ${v.voiceIndex}`}
                      >
                        <span className="tb-switch-knob" />
                      </button>
                    </div>
                  );
                })}
              </ToolbarPopover>
            );
          })()}
        </div>

        {/* Hint Mode, Piano Roll & DAW Popovers for Score & Keyboard Display */}
        <div className="hint-controls">
          <span className="ctrl-label">
            {hintMode === 'off' ? <EyeOff size={13} /> : <Eye size={13} />} Hints:
          </span>
          <select
            className="mini-select"
            value={hintMode}
            onChange={(e) => setHintMode(e.target.value as HintMode)}
          >
            <option value="always">Always On</option>
            <option value="fade">Fade Opacity</option>
            <option value="hesitation">On Hesitation</option>
            <option value="off">Off (Reading)</option>
          </select>

          {hintMode === 'fade' && (
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={hintOpacity}
              onChange={(e) => setHintOpacity(Number(e.target.value))}
              className="slider mini-slider"
              title={`Hint opacity: ${Math.round(hintOpacity * 100)}%`}
            />
          )}

          <button
            type="button"
            className={`chip ${showPianoRoll ? 'active' : ''}`}
            onClick={() => setShowPianoRoll((v) => !v)}
            aria-pressed={showPianoRoll}
            title="Show an optional horizontally correlated Piano Roll study strip with a vertical mini keyboard under each sheet music row"
          >
            Piano Roll
          </button>

          {(() => {
            const scoreBadges: string[] = [];
            if (showChordHints) scoreBadges.push(showRomanNumerals ? 'Roman' : 'Chords');
            if (showScoreFingerings) scoreBadges.push('Fing');
            if (lookAheadMode) scoreBadges.push('LA');
            if (showIntervalTags) scoreBadges.push('Int');
            const compactScoreBadges =
              scoreBadges.length <= 2
                ? scoreBadges
                : [scoreBadges[0], `+${scoreBadges.length - 1}`];
            return (
              <ToolbarPopover
                variant="chip"
                icon={<Music size={12} />}
                label="Score"
                active={scoreBadges.length > 0}
                badges={compactScoreBadges}
                menuTitle="Sheet music overlays: chords, Roman numerals, fingerings, look-ahead & interval leaps"
              >
                <div className="tb-menu-header">Sheet Music Overlays</div>
                <ToolbarToggleRow
                  label="Chord Arches"
                  badge="Chords"
                  description="Harmonic chord symbols above arpeggio & chord spans"
                  checked={showChordHints}
                  onChange={() => setShowChordHints((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Roman Numerals"
                  badge="I–V⁷"
                  description="Show harmonic function (I, ii⁴₂, V⁶₅, V⁷/V) on chord pills"
                  checked={showRomanNumerals}
                  onChange={() => {
                    setShowRomanNumerals((v) => {
                      const next = !v;
                      if (next) setShowChordHints(true);
                      return next;
                    });
                  }}
                />
                <ToolbarToggleRow
                  label="Score Fingerings"
                  badge="1–5"
                  description="Show finger numbers above treble & bass staves"
                  checked={showScoreFingerings}
                  onChange={() => setShowScoreFingerings((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Auto-Fingering Solver"
                  description="Ergonomically generate RH/LH fingerings when not written"
                  checked={showAutoFingering}
                  onChange={() => setShowAutoFingering((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Interval Leap Callouts"
                  badge="+3/-5"
                  description="Mark melodic leaps ≥ 3 semitones to train intervallic reading"
                  checked={showIntervalTags}
                  onChange={() => setShowIntervalTags((v) => !v)}
                />
                <ToolbarToggleRow
                  label="Look-Ahead Veil"
                  badge="LA"
                  description="Gently dim played notes & active beat to train reading ahead"
                  checked={lookAheadMode}
                  onChange={() => setLookAheadMode((v) => !v)}
                />
              </ToolbarPopover>
            );
          })()}

          <ToolbarPopover
            variant="chip"
            icon={<Keyboard size={12} />}
            label="Keyboard"
            active={showPedalGuide}
            badges={[`${keyRangeKey}k`, ...(showPedalGuide ? ['Pedal'] : [])]}
            menuTitle="Keyboard size, color mode, note labels, key signature marks & sustain pedal ribbon"
          >
            <div className="tb-menu-header">Keyboard &amp; Display</div>
            <div className="tb-select-row">
              <span className="tb-toggle-label">Key Range</span>
              <div className="segmented">
                {(['61', '76', '88'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={keyRangeKey === sz ? 'active' : ''}
                    onClick={() => setKeyRangeKey(sz)}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
            <div className="tb-select-row">
              <span className="tb-toggle-label">Key Colors</span>
              <div className="segmented">
                <button
                  type="button"
                  className={colorMode === 'hand' ? 'active' : ''}
                  onClick={() => setColorMode('hand')}
                >
                  LH / RH
                </button>
                <button
                  type="button"
                  className={colorMode === 'voice' ? 'active' : ''}
                  onClick={() => setColorMode('voice')}
                >
                  Voice
                </button>
              </div>
            </div>
            <div className="tb-menu-sep" />
            <ToolbarToggleRow
              label="Key Note Labels"
              description="Show pitch names (C4, D4, ...) on keyboard keys"
              checked={showNoteLabels}
              onChange={() => setShowNoteLabels((v) => !v)}
            />
            <ToolbarToggleRow
              label="Key Signature ♯/♭ Marks"
              badge="♯/♭"
              description="Highlight default key-signature accidentals on the keyboard"
              checked={showKeySigMarks}
              onChange={() => setShowKeySigMarks((v) => !v)}
            />
            <ToolbarToggleRow
              label="Sustain Pedal Ribbon (CC64)"
              badge="Pedal"
              description="Live syncopated pedal clarity ribbon above the keyboard"
              checked={showPedalGuide}
              onChange={() => setShowPedalGuide((v) => !v)}
            />
          </ToolbarPopover>

          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))}
            title="Zoom out score"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}
            title="Zoom in score"
          >
            <ZoomIn size={13} />
          </button>
        </div>
      </section>

      {/* Live Scoreboard & Telemetry Bar */}
      <section className="telemetry-bar">
        <div className="telemetry-left">
          <span className="piece-meta" title={`${score.title} · ${score.composer}`}>
            <strong>{score.title}</strong> · {score.composer}
          </span>
          <span
            className="key-sig-pill"
            title={`Key Signature (${score.keySignature.relativeLabel}): notes listed here are altered by default unless canceled by a natural sign (♮).`}
          >
            <span className="key-sig-name">Key: {score.keySignature.label}</span>
            {score.keySignature.modifications.length > 0 ? (
              <span className="key-sig-mods">
                {score.keySignature.modifications.map((m) => (
                  <span key={m.natural} className="key-mod-tag">
                    {m.natural}→<strong>{m.altered}</strong>
                  </span>
                ))}
              </span>
            ) : (
              <span className="key-mod-natural">All natural</span>
            )}
          </span>
          <button
            type="button"
            className={`difficulty-pill diff-tier-${Math.min(5, Math.floor(score.difficulty.overall / 18))}`}
            onClick={() => setShowDifficultyDetails((v) => !v)}
            title="Click for full mathematical difficulty breakdown (Speed, Fitts's Law Fingering, Polyphony, Shannon Rhythm Entropy, Reading & Endurance)"
          >
            <BarChart3 size={13} />
            <span>
              Difficulty: <strong>{score.difficulty.overall}/100</strong> ({score.difficulty.grade})
            </span>
            {(tempoPercent !== 100 ||
              activeVoiceKeys.size < score.voices.length ||
              !activeHands.RH ||
              !activeHands.LH ||
              startMeasure > 1 ||
              endMeasure < maxMeasureNum) && (
              <span className="diff-now-tag">
                Loop now: <strong>{practiceDifficulty.overall}/100</strong>
              </span>
            )}
          </button>
          <button
            type="button"
            className={`structure-pill ${showStructurePanel ? 'active' : ''}`}
            onClick={() => setShowStructurePanel((v) => !v)}
            title="Explore repeating sections, per-hand carryover (RH/LH), and transposed motifs across the whole piece"
          >
            <Layers size={13} />
            <span>
              Structure
              {structureReport.repeatSavingsPercent > 0 ? (
                <>
                  : <strong>{structureReport.repeatSavingsPercent}% repeats</strong>
                </>
              ) : structureReport.patterns.length > 0 ? (
                <>
                  : <strong>{structureReport.patterns.length} motifs</strong>
                </>
              ) : null}
            </span>
          </button>
          {midiActionToast && (
            <span className="midi-toast-pill">
              <Gamepad2 size={12} /> {midiActionToast}
            </span>
          )}
          {countInDisplay !== null && (
            <span className="countin-badge">Count-in: {countInDisplay}</span>
          )}
          {liveTimingNote && (
            <span className={`live-pill tone-${liveTimingNote.tone}`}>
              <Activity size={13} /> {liveTimingNote.text}
            </span>
          )}
          {(sheetNoteMarks.length > 0 || sheetPhantomNotes.length > 0) && (
            <button
              type="button"
              className="chip"
              onClick={clearSheetFeedback}
              title="Clear green/amber/red accuracy marks and phantom misplayed notes from the sheet music"
            >
              Clear Marks
            </button>
          )}
        </div>

        <div className="telemetry-right">
          {trackTouch && (
            <span
              className="stat-chip touch-meter-chip"
              title={
                lastTouchVel
                  ? `Live MIDI velocity: ${lastTouchVel.midiVel}/127 (${lastTouchVel.dyn})`
                  : 'Play a key on your controller to see live touch velocity (pp–ff)'
              }
            >
              <span>Touch:</span>
              <span className="touch-meter-track">
                <span
                  className="touch-meter-fill"
                  style={{
                    width: `${lastTouchVel ? Math.round(lastTouchVel.vel * 100) : 0}%`,
                    background:
                      !lastTouchVel
                        ? '#64748b'
                        : lastTouchVel.vel < 0.48
                          ? '#38bdf8'
                          : lastTouchVel.vel < 0.78
                            ? '#34d399'
                            : '#f59e0b',
                  }}
                />
              </span>
              <strong className="touch-dyn-label">{lastTouchVel ? lastTouchVel.dyn : '—'}</strong>
              {expectedNotes[0]?.dynamicVelocity !== undefined && (
                <span className="muted">
                  (target <em>{velocityToDynamicLabel(expectedNotes[0].dynamicVelocity)}</em>)
                </span>
              )}
            </span>
          )}
          {mode === 'wait' && activeSlices.length > 0 && (
            <span className="stat-chip">
              Step {Math.min(currentSliceIdx + 1, activeSlices.length)} / {activeSlices.length}
            </span>
          )}
          <span className="stat-chip">
            Streak:{' '}
            <strong>
              {streak}/{streakTarget}
            </strong>
          </span>
          {lastSummary && (
            <span
              className={`stat-chip score-badge ${lastSummary.passed ? 'passed' : 'retry'}`}
              title={`Hits: ${lastSummary.hitCount}/${lastSummary.expectedCount} | Wrong: ${lastSummary.wrongNoteCount} | Hold: ${lastSummary.holdScore}% (${lastSummary.earlyReleaseCount} cut short · ${lastSummary.overheldCount} held too long)${trackTouch && lastSummary.touchScore !== undefined ? ` | ${lastSummary.touchMode === 'dynamics' ? 'Dynamics' : 'Touch'}: ${lastSummary.touchScore}% (${lastSummary.touchHint})` : ''}${lastSummary.mode === 'rhythm' ? ` | Avg timing: ${lastSummary.avgOffsetMs >= 0 ? '+' : ''}${lastSummary.avgOffsetMs}ms` : ''}`}
            >
              {lastSummary.rhythmTapOnly ? (
                <>
                  Rhythm Tap: <strong>{lastSummary.overallScore}%</strong> (Hits{' '}
                  {lastSummary.pitchAccuracy}% · Timing {lastSummary.timingScore}% ·{' '}
                  {lastSummary.avgOffsetMs >= 0 ? '+' : ''}
                  {lastSummary.avgOffsetMs}ms)
                </>
              ) : (
                <>
                  Last Loop: <strong>{lastSummary.overallScore}%</strong> (Pitch{' '}
                  {lastSummary.pitchAccuracy}% · Hold {lastSummary.holdScore}%
                  {trackTouch && lastSummary.touchScore !== undefined
                    ? ` · ${lastSummary.touchMode === 'dynamics' ? 'Dyn' : 'Touch'} ${lastSummary.touchScore}%`
                    : ''}
                  {lastSummary.mode === 'rhythm'
                    ? ` · Timing ${lastSummary.timingScore}% · ${lastSummary.avgOffsetMs >= 0 ? '+' : ''}${lastSummary.avgOffsetMs}ms`
                    : ''}
                  )
                </>
              )}
            </span>
          )}
        </div>
      </section>

      {/* Post-pass Timing Bias Strip (Rushing vs. Dragging timeline + Hear Yourself A/B) */}
      {showTimingBias && lastSummary?.timingPoints && lastSummary.timingPoints.length > 0 && (
        <TimingBiasStrip
          summary={lastSummary}
          recordedTake={lastRecordedTake}
          takePlaybackMode={takePlaybackMode}
          onPlayTake={(abMode) => {
            if (!lastRecordedTake) return;
            stopPlayback();
            takePlayer.play(lastRecordedTake, abMode, setTakePlaybackMode);
          }}
          onStopTake={() => takePlayer.stop(setTakePlaybackMode)}
          onDismiss={() => {
            takePlayer.stop(setTakePlaybackMode);
            setShowTimingBias(false);
          }}
        />
      )}

      {/* Optional Expandable Mathematical Difficulty Breakdown */}
      {showDifficultyDetails && (
        <section className="difficulty-panel">
          <div className="difficulty-panel-header">
            <div>
              <strong>Mathematical Complexity Breakdown</strong>{' '}
              <span className="muted small">
                Full piece: <strong>{score.difficulty.overall}/100</strong> ({score.difficulty.grade}) ·
                Current loop @ {tempoPercent}% tempo ({effectiveBpm} BPM):{' '}
                <strong>{practiceDifficulty.overall}/100</strong> ({practiceDifficulty.grade})
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setShowDifficultyDetails(false)}
            >
              Close
            </button>
          </div>
          <div className="difficulty-bars-grid">
            {(
              [
                {
                  key: 'speed',
                  label: 'Speed (Notes/sec)',
                  full: score.difficulty.subscores.speed,
                  now: practiceDifficulty.subscores.speed,
                  detail: `Mean ${score.difficulty.telemetry.attacksPerSecMean}/s · Peak ${score.difficulty.telemetry.attacksPerSecPeak}/s`,
                },
                {
                  key: 'fingering',
                  label: "Fingers (Fitts's Law + Strain)",
                  full: score.difficulty.subscores.fingering,
                  now: practiceDifficulty.subscores.fingering,
                  detail: `Strain ${score.difficulty.telemetry.avgFingeringStrain} · Crossings ${score.difficulty.telemetry.crossingRatePct}%`,
                },
                {
                  key: 'polyphony',
                  label: 'Polyphony & Independence',
                  full: score.difficulty.subscores.polyphony,
                  now: practiceDifficulty.subscores.polyphony,
                  detail: `Avg ${score.difficulty.telemetry.avgPolyphony}v (peak ${score.difficulty.telemetry.peakPolyphony}v) · Async ${score.difficulty.telemetry.handAsynchronyPct}%`,
                },
                {
                  key: 'rhythm',
                  label: 'Rhythm (Shannon IOI Entropy)',
                  full: score.difficulty.subscores.rhythm,
                  now: practiceDifficulty.subscores.rhythm,
                  detail: `Entropy ${score.difficulty.telemetry.ioiEntropyBits} bits`,
                },
                {
                  key: 'reading',
                  label: 'Reading & Chromaticism',
                  full: score.difficulty.subscores.reading,
                  now: practiceDifficulty.subscores.reading,
                  detail: `Out-of-key accidentals ${score.difficulty.telemetry.chromaticRatePct}%`,
                },
                {
                  key: 'endurance',
                  label: 'Scale & Endurance',
                  full: score.difficulty.subscores.endurance,
                  now: practiceDifficulty.subscores.endurance,
                  detail: `${score.difficulty.telemetry.totalPlayableNotes} playable notes`,
                },
              ] as const
            ).map((row) => (
              <div key={row.key} className="diff-metric-card">
                <div className="diff-metric-top">
                  <span className="diff-metric-name">{row.label}</span>
                  <span className="diff-metric-nums">
                    <strong>{row.full}</strong>
                    <span className="muted"> (now {row.now})</span>
                  </span>
                </div>
                <div className="diff-bar-track">
                  <div className="diff-bar-full" style={{ width: `${row.full}%` }} />
                  <div className="diff-bar-now" style={{ width: `${row.now}%` }} />
                </div>
                <div className="diff-metric-detail">{row.detail}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Optional Expandable Structure & Repetition Explorer */}
      {showStructurePanel && (
        <StructureExplorer
          report={structureReport}
          activeStartMeasure={startMeasure}
          activeEndMeasure={endMeasure}
          pinnedPatternId={pinnedPatternId}
          hoveredPatternId={hoveredPatternId}
          onPinPattern={setPinnedPatternId}
          onHoverPattern={setHoveredPatternId}
          onSelectOccurrence={handleSelectStructureOccurrence}
          onClose={() => setShowStructurePanel(false)}
        />
      )}

      {/* Main Sheet Music Workspace */}
      <main className="sheet-stage">
        <SheetMusicViewer
          xmlText={sheetXml}
          startMeasure={startMeasure}
          endMeasure={endMeasure}
          focusLoopOnly={focusLoopOnly}
          showScoreFingerings={showScoreFingerings}
          showAutoFingering={showAutoFingering}
          showChordHints={showChordHints}
          showRomanNumerals={showRomanNumerals}
          lookAheadMode={lookAheadMode}
          showIntervalTags={showIntervalTags}
          showPianoRoll={showPianoRoll}
          scoreNotes={pianoRollNotes}
          scoreMeasures={score.measures}
          colorMode={colorMode}
          pressedMidis={pressedMidis}
          chordSpans={chordSpans}
          highlightedPattern={highlightedPattern}
          handFilter={handFilter}
          keyFifths={score.keySignature.fifths}
          noteMarks={sheetNoteMarks}
          phantomNotes={sheetPhantomNotes}
          zoom={zoom}
          cursorMeasureNumber={cursorPos.measure}
          cursorBeatInMeasure={cursorPos.beat}
          isPlaying={isPlaying}
          onSeekToPosition={handleSheetSeek}
        />
      </main>

      {/* 61-Key Interactive Keyboard Hint Guide */}
      <section className="keyboard-stage">
        {/* Optional Syncopated Sustain Pedal Ribbon (auto-reveals on CC64 press or via Pedal chip) */}
        {showPedalGuide && (() => {
          const sM = score.measures.find((m) => m.number === startMeasure) ?? score.measures[0];
          const eM =
            score.measures.find((m) => m.number === endMeasure) ??
            score.measures[score.measures.length - 1];
          const lStart = sM?.startBeat ?? 0;
          const lEnd = eM ? eM.startBeat + eM.durationBeats : lStart + 4;
          const curM = score.measures.find((m) => m.number === cursorPos.measure);
          const curAbsBeat = curM ? curM.startBeat + cursorPos.beat : null;
          return (
            <PedalRibbon
              pedalEvents={pedalEvents}
              sustainDown={sustainDown}
              chordSpans={chordSpans}
              measures={score.measures}
              loopStartBeat={lStart}
              loopEndBeat={lEnd}
              currentBeat={isPlaying ? curAbsBeat : null}
              onDismiss={() => setShowPedalGuide(false)}
            />
          );
        })()}

        {/* Live Note & Beat Progress Strip */}
        <div className="note-progress-strip">
          <div className="note-progress-meta">
            <span className={`progress-phase-pill phase-${noteProgress.phase}`}>
              {noteProgress.phase === 'holding'
                ? noteProgress.label
                : noteProgress.phase === 'rhythm'
                  ? noteProgress.label
                  : expectedNotes.length > 0
                    ? `Target: ${expectedNotes
                        .map((n) => {
                          const f = n.fingering ?? (showAutoFingering ? n.autoFingering : undefined);
                          return `${n.pitchName}${f ? `(${f})` : ''}`;
                        })
                        .join(' + ')}`
                    : 'No active notes in selection'}
            </span>
            {sustainedNotes.length > 0 && (
              <span
                className="muted small"
                title="Sustained note(s) that started earlier and should keep ringing through this beat"
              >
                · Hold:{' '}
                <strong
                  style={{
                    color: sustainedNotes.every((n) => sustainedActiveMidis.has(n.midi))
                      ? '#34d399'
                      : '#fbbf24',
                  }}
                >
                  {sustainedNotes.map((n) => n.pitchName).join(' + ')}
                </strong>
              </span>
            )}
            {overheldMidis.size > 0 && (
              <span
                className="muted small"
                title="Note(s) still held down past their written duration — release key(s)"
              >
                · Lift:{' '}
                <strong style={{ color: '#fb923c' }}>
                  {Array.from(overheldMidis)
                    .sort((a, b) => a - b)
                    .map((m) => midiToPitchName(m))
                    .join(' + ')}
                </strong>
              </span>
            )}
            {lookaheadNotes.length > 0 && (
              <span className="muted small">
                → Next:{' '}
                <strong className="next-target-list">
                  {lookaheadNotes.map((n) => n.pitchName).join(' + ')}
                </strong>
              </span>
            )}
          </div>
          <div className="note-progress-track" aria-label="Note beat progress">
            <div
              className={`note-progress-fill phase-${noteProgress.phase}`}
              style={{ width: `${Math.round(noteProgress.progress * 100)}%` }}
            />
          </div>
          <div className="muted small progress-right-hint">
            {noteProgress.beatLabel || keyRange.label}
          </div>
        </div>

        <div className="keyboard-stage-header">
          <div className="keyboard-legend-group">
            <span className="muted small">{keyRange.label}</span>
            <span
              className="hand-color-legend"
              title="Hand color legend (Left Hand = violet, Right Hand = sky blue)"
            >
              <span className="hand-swatch hand-swatch-lh">LH</span>
              <span className="muted small">Left</span>
              <span className="hand-swatch hand-swatch-rh">RH</span>
              <span className="muted small">Right</span>
            </span>
          </div>
          <div className="muted small">
            Shortcuts: <code>Space</code> Play/Stop · <code>L</code> Loop · <code>R</code> Restart · <code>[ ]</code> Shift Bars · <code>1/2/3</code> Mode
          </div>
        </div>

        <PianoKeyboard
          minMidi={keyRange.minMidi}
          maxMidi={keyRange.maxMidi}
          activePressedMidis={pressedMidis}
          sustainedActiveMidis={sustainedActiveMidis}
          overheldMidis={overheldMidis}
          expectedNotes={expectedNotes}
          sustainedNotes={sustainedNotes}
          lookaheadNotes={lookaheadNotes}
          wrongMidiFlash={wrongMidiFlash}
          correctMidiFlash={
            noteProgress.holdingMidis.size > 0
              ? new Set([...correctMidiFlash, ...noteProgress.holdingMidis])
              : correctMidiFlash
          }
          colorMode={colorMode}
          hintMode={hintMode}
          hintOpacity={hintOpacity}
          hesitationRevealed={hesitationRevealed}
          showNoteLabels={showNoteLabels}
          showAutoFingering={showAutoFingering}
          keySignature={score.keySignature}
          showKeySignatureMarks={showKeySigMarks}
          onVirtualNoteOn={(m) => handleNoteInput(m, 'noteon', 0.78)}
          onVirtualNoteOff={(m) => handleNoteInput(m, 'noteoff', 0)}
        />
      </section>

      {/* Per-Measure Mastery Heatmap */}
      <footer className="heatmap-stage">
        <MasteryHeatmap
          measures={score.measures}
          progress={progress}
          startMeasure={startMeasure}
          endMeasure={endMeasure}
          activeMeasureNumber={cursorPos.measure}
          highlightedPattern={highlightedPattern}
          measureTags={structureReport.measureTags}
          showSectionGuides={showStructurePanel}
          isColdRunActive={isColdRunActive}
          onSelectMeasure={handleHeatmapSelect}
          onPracticeWeakest={handlePracticeWeakest}
          onSelectLadderStep={handleSelectLadderStep}
          onStartColdRun={handleToggleColdRun}
        />
        <button
          type="button"
          className="btn btn-ghost reset-progress-btn"
          onClick={() => setProgress(clearScoreProgress(score.id))}
          title="Clear saved mastery data for this piece"
        >
          <Sliders size={12} /> Reset Map
        </button>
      </footer>
    </div>
  );
}

export default App;
