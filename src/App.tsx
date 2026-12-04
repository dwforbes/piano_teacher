import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Eye,
  EyeOff,
  Flame,
  Gamepad2,
  Hand as HandIcon,
  Headphones,
  Layers,
  Music,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Upload,
  Usb,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ColorMode,
  Hand,
  HintMode,
  KEY_RANGES,
  LoopAttemptSummary,
  NoteEvent,
  ParsedScore,
  PracticeMode,
  ScoreProgress,
} from './types/music';
import {
  buildChordSlices,
  buildSheetXmlWithFingerings,
  extractMusicXmlFromFile,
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
import { RhythmScoringSession, buildWaitModeSummary } from './engine/scoringEngine';
import { TempoMap } from './engine/tempoMap';
import { analyzeDifficulty } from './engine/difficultyAnalyzer';
import {
  clearScoreProgress,
  loadScoreProgress,
  recordAttemptProgress,
} from './engine/progressStore';
import { loadUserSettings, saveUserSettings } from './engine/settingsStore';
import { STARTER_SCORES, loadStarterScoreXml } from './scores/starterScores';
import { SheetMusicViewer } from './components/SheetMusicViewer';
import { PianoKeyboard } from './components/PianoKeyboard';
import { MasteryHeatmap } from './components/MasteryHeatmap';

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
  const [loadingInstrument, setLoadingInstrument] = useState(false);

  // ---- Practice settings ----
  const [mode, setMode] = useState<PracticeMode>(initialSettings.mode);
  const [isPlaying, setIsPlaying] = useState(false);
  const [startMeasure, setStartMeasure] = useState(1);
  const [endMeasure, setEndMeasure] = useState(4);
  const [focusLoopOnly, setFocusLoopOnly] = useState(initialSettings.focusLoopOnly);
  const [tempoPercent, setTempoPercent] = useState(initialSettings.tempoPercent);
  const [metronomeOn, setMetronomeOn] = useState(initialSettings.metronomeOn);
  const [countInOn, setCountInOn] = useState(initialSettings.countInOn);
  const [backingOn, setBackingOn] = useState(initialSettings.backingOn);
  const [autoRampOn, setAutoRampOn] = useState(initialSettings.autoRampOn);
  const [waitPaced, setWaitPaced] = useState(initialSettings.waitPaced);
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
  const [showDifficultyDetails, setShowDifficultyDetails] = useState(false);
  const [zoom, setZoom] = useState(initialSettings.zoom);

  // ---- Hand & Voice isolation ----
  const [activeHands, setActiveHands] = useState<Record<Hand, boolean>>({ RH: true, LH: true });
  const [activeVoiceKeys, setActiveVoiceKeys] = useState<Set<string>>(
    () => new Set(score.voices.map((v) => v.voiceKey)),
  );

  // ---- Live execution & feedback UI state ----
  const [pressedMidis, setPressedMidis] = useState<Set<number>>(new Set());
  const [wrongMidiFlash, setWrongMidiFlash] = useState<Set<number>>(new Set());
  const [correctMidiFlash, setCorrectMidiFlash] = useState<Set<number>>(new Set());
  const [cursorPos, setCursorPos] = useState<{ measure: number; beat: number }>({
    measure: 1,
    beat: 0,
  });
  const [currentSliceIdx, setCurrentSliceIdx] = useState(0);
  const [countInDisplay, setCountInDisplay] = useState<number | null>(null);
  const [hesitationRevealed, setHesitationRevealed] = useState(false);
  const [liveTimingNote, setLiveTimingNote] = useState<{
    text: string;
    tone: 'good' | 'warn' | 'bad';
  } | null>(null);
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

  const loopNotesBacking = useMemo(
    () =>
      score.notes.filter(
        (n) =>
          !n.isTiedContinuation &&
          n.measureNumber >= startMeasure &&
          n.measureNumber <= endMeasure &&
          (!activeHands[n.hand] || !activeVoiceKeys.has(n.voiceKey)),
      ),
    [score, startMeasure, endMeasure, activeHands, activeVoiceKeys],
  );

  // Build display MusicXML with fingerings injected/stripped above each clef for OSMD
  const sheetXml = useMemo(
    () =>
      buildSheetXmlWithFingerings(score.xmlText, score.notes, {
        showOnScore: showScoreFingerings,
        includeAuto: showAutoFingering,
      }),
    [score.xmlText, score.notes, showScoreFingerings, showAutoFingering],
  );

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

  const streakRef = useRef(streak);
  streakRef.current = streak;

  const backingOnRef = useRef(backingOn);
  backingOnRef.current = backingOn;

  const hintModeRef = useRef(hintMode);
  hintModeRef.current = hintMode;

  const waitPacedRef = useRef(waitPaced);
  waitPacedRef.current = waitPaced;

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
    setActiveHands({ RH: true, LH: true });
    setActiveVoiceKeys(new Set(newScore.voices.map((v) => v.voiceKey)));

    const firstNum = newScore.measures[0]?.number ?? 1;
    const fourthIdx = Math.min(newScore.measures.length - 1, 3);
    const fourthNum = newScore.measures[fourthIdx]?.number ?? firstNum;
    setStartMeasure(firstNum);
    setEndMeasure(fourthNum);
    setCursorPos({ measure: firstNum, beat: 0 });
    setCurrentSliceIdx(0);
    setLastSummary(null);
    setStreak(0);
    setRampBanner(null);
    setLoopIteration(0);
    setUploadError(null);
  }, []);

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

  // Hard cleanup on unmount / HMR reload so no audio or rAF loop is ever orphaned
  useEffect(() => {
    return () => {
      playbackGenRef.current += 1;
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
      if (waitRafRef.current !== null) cancelAnimationFrame(waitRafRef.current);
      audioEngine.stopAll();
    };
  }, []);

  // Persist user studio preferences automatically to localStorage
  useEffect(() => {
    saveUserSettings({
      instrumentId,
      mode,
      focusLoopOnly,
      tempoPercent,
      metronomeOn,
      countInOn,
      backingOn,
      autoRampOn,
      waitPaced,
      expressiveTempo,
      keyRangeKey,
      colorMode,
      hintMode,
      hintOpacity,
      showNoteLabels,
      showKeySigMarks,
      showAutoFingering,
      showScoreFingerings,
      zoom,
      selectedStarterId: selectedStarterId === 'custom' ? initialSettings.selectedStarterId : selectedStarterId,
    });
  }, [
    instrumentId,
    mode,
    focusLoopOnly,
    tempoPercent,
    metronomeOn,
    countInOn,
    backingOn,
    autoRampOn,
    waitPaced,
    expressiveTempo,
    keyRangeKey,
    colorMode,
    hintMode,
    hintOpacity,
    showNoteLabels,
    showKeySigMarks,
    showAutoFingering,
    showScoreFingerings,
    zoom,
    selectedStarterId,
    initialSettings.selectedStarterId,
  ]);

  // Restore saved instrument voice (e.g. Concert Grand Piano / Harpsichord) on mount
  useEffect(() => {
    if (initialSettings.instrumentId === 'synth_piano') return;
    let cancelled = false;
    setLoadingInstrument(true);
    void audioEngine.setInstrument(initialSettings.instrumentId).then((ok) => {
      if (cancelled) return;
      setLoadingInstrument(false);
      if (!ok) {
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
      setLoopIteration((n) => n + 1);
      const updatedProgress = recordAttemptProgress(score.id, summary);
      setProgress(updatedProgress);

      if (summary.passed) {
        const nextStreak = streakRef.current + 1;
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
          setRampBanner(`Streak ${streakTarget}/${streakTarget}! Auto-ramped tempo → ${nextTempo}%`);
          window.setTimeout(() => setRampBanner(null), 4000);
          return nextTempo;
        } else {
          setStreak(nextStreak);
          streakRef.current = nextStreak;
        }
      } else {
        setStreak(0);
        streakRef.current = 0;
      }
      return undefined;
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
      const countInClicks =
        !isResuming && countInOn && modeRef.current === 'rhythm' ? startM.timeSigBeats : 0;
      const countInQuarterBeats = countInClicks * countInStepBeats;
      const leadDelaySec = isResuming ? 0.03 : 0.1;
      const resumeOffsetSec = isResuming ? tempoMap.beatToSeconds(effectiveStartBeat) : 0;
      const loopAudioStartSec =
        ctx.currentTime + leadDelaySec + countInQuarterBeats * startSecPerBeat - resumeOffsetSec;
      loopAudioStartSecRef.current = loopAudioStartSec;

      // Schedule count-in metronome clicks aligned to actual time signature beat unit
      for (let b = 0; b < countInClicks; b++) {
        const clickTime = ctx.currentTime + leadDelaySec + b * countInStepBeats * startSecPerBeat;
        audioEngine.playMetronomeClick(b === 0, clickTime);
      }

      // Schedule loop metronome clicks following the expressive TempoMap across measures
      if (metronomeOn) {
        for (const m of score.measures) {
          if (m.number < startMeasure || m.number > endMeasure) continue;
          const beatStep = 4 / m.timeSigBeatType;
          for (let b = 0; b < m.timeSigBeats; b++) {
            const absBeat = m.startBeat + b * beatStep;
            if (absBeat < effectiveStartBeat - 0.01 || absBeat >= loopEndBeat - 1e-4) continue;
            const clickTime = loopAudioStartSec + tempoMap.beatToSeconds(absBeat);
            audioEngine.playMetronomeClick(b === 0, clickTime);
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
        });
      } else {
        rhythmSessionRef.current = null;
      }

      if (!isResuming) {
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
          const clicksRemaining = Math.ceil(-elapsedSec / (countInStepBeats * startSecPerBeat));
          setCountInDisplay(clicksRemaining);
          setNoteProgress({
            progress: 0,
            phase: 'rhythm',
            label: `Count-in: ${clicksRemaining}`,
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

        // Collect missed notes in rhythm mode
        if (modeRef.current === 'rhythm' && rhythmSessionRef.current) {
          const newlyMissed = rhythmSessionRef.current.collectNewlyMissed(elapsedSec * 1000);
          if (newlyMissed.length > 0) {
            setLiveTimingNote({ text: `Missed ${midiToPitchName(newlyMissed[0].midi)}`, tone: 'bad' });
          }
        }

        // End of loop pass -> finalize & loop again!
        const endGraceSec = modeRef.current === 'rhythm' ? 0.24 : 0.08;
        if (elapsedSec >= loopDurationSec + endGraceSec) {
          if (passGen !== playbackGenRef.current) return;
          let nextTempoOverride: number | undefined;
          if (modeRef.current === 'rhythm' && rhythmSessionRef.current) {
            const summary = rhythmSessionRef.current.finalize(90);
            nextTempoOverride = handleLoopComplete(summary);
          } else {
            setLoopIteration((n) => n + 1);
          }
          // Loop seamlessly
          restartLoopFnRef.current?.(nextTempoOverride);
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
      loopNotesActive,
      loopNotesBacking,
      handleLoopComplete,
      expressiveTempo,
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

    setIsPlaying(true);
    isPlayingRef.current = true;
    setLiveTimingNote(null);

    if (modeRef.current === 'wait') {
      resetWaitCounters();
    } else {
      startTimedPass();
    }
  }, [stopPlayback, resetWaitCounters, startTimedPass]);

  // Restart current loop cleanly
  const restartLoop = useCallback(() => {
    audioEngine.ensureContext();
    setLiveTimingNote(null);
    if (modeRef.current === 'wait') {
      resetWaitCounters();
      if (!isPlayingRef.current) {
        setIsPlaying(true);
        isPlayingRef.current = true;
      }
    } else {
      setIsPlaying(true);
      isPlayingRef.current = true;
      startTimedPass();
    }
  }, [resetWaitCounters, startTimedPass]);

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
  }, [tempoPercent, metronomeOn, backingOn, expressiveTempo]);

  // Stop if loop range, mode, or active voice filters change while playing
  useEffect(() => {
    if (isPlayingRef.current) {
      stopPlayback();
    }
    resetWaitCounters();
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
        });
        handleLoopComplete(summary);
        waitWrongCountRef.current = 0;
        waitMeasureWrongRef.current = {};
        sliceIdxRef.current = 0;
        setCurrentSliceIdx(0);
        setCursorPos({
          measure: slices[0].measureNumber,
          beat: slices[0].beatInMeasure,
        });
        setNoteProgress({
          progress: 0,
          phase: 'waiting',
          label: `Loop done (${summary.pitchAccuracy}%) — ready for m.${slices[0].measureNumber}`,
          holdingMidis: new Set(),
          beatLabel: `m.${slices[0].measureNumber}`,
        });
        setLiveTimingNote({
          text: `Loop done! ${summary.pitchAccuracy}% accuracy`,
          tone: summary.passed ? 'good' : 'warn',
        });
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
      if (type === 'noteon') {
        audioEngine.noteOn(midi, velocity);
        setPressedMidis((prev) => {
          const next = new Set(prev);
          next.add(midi);
          return next;
        });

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
              setLiveTimingNote({
                text: `Holding beat — wait for ${upcomingSlice ? upcomingSlice.notes.map((n) => n.pitchName).join('+') : 'next beat'}`,
                tone: 'warn',
              });
              return;
            }
          }

          const idx = sliceIdxRef.current;
          const slice = slices[idx];
          if (!slice) return;

          const requiredMidis = new Set(slice.notes.map((n) => n.midi));

          if (requiredMidis.has(midi)) {
            satisfiedInSliceRef.current.add(midi);
            flashKey(midi, 'correct');

            // Check if all required notes in this chord slice have been struck
            let allDone = true;
            for (const req of requiredMidis) {
              if (!satisfiedInSliceRef.current.has(req)) {
                allDone = false;
                break;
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
            setLiveTimingNote({
              text: `Wrong key (${midiToPitchName(midi)})`,
              tone: 'bad',
            });
            if (hintModeRef.current === 'hesitation') {
              setHesitationRevealed(true);
            }
          }
          return;
        }

        // RHYTHM MODE EVALUATION
        if (modeRef.current === 'rhythm' && rhythmSessionRef.current) {
          const elapsedMs = (audioEngine.getCurrentTime() - loopAudioStartSecRef.current) * 1000;
          const fb = rhythmSessionRef.current.recordNoteOn(midi, elapsedMs);
          if (fb) {
            flashKey(midi, 'correct');
            const rounded = Math.round(fb.offsetMs);
            const sign = rounded >= 0 ? '+' : '';
            if (fb.status === 'hit') {
              setLiveTimingNote({ text: `Perfect (${sign}${rounded}ms)`, tone: 'good' });
            } else {
              setLiveTimingNote({
                text: `${fb.status === 'early' ? 'Early' : 'Late'} (${sign}${rounded}ms)`,
                tone: 'warn',
              });
            }
          } else {
            flashKey(midi, 'wrong');
            setLiveTimingNote({
              text: `Extra/Wrong (${midiToPitchName(midi)})`,
              tone: 'bad',
            });
          }
        }
      } else {
        audioEngine.noteOff(midi);
        setPressedMidis((prev) => {
          if (!prev.has(midi)) return prev;
          const next = new Set(prev);
          next.delete(midi);
          return next;
        });
      }
    },
    [
      flashKey,
      loopNotesBacking,
      effectiveBpm,
      endMeasure,
      score.measures,
      commitWaitAdvance,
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
    const isContinuous = action === 'tempoKnob' || action === 'hintOpacityKnob';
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
      case 'restartLoop':
        restartLoop();
        showMidiToast('MIDI: Restart Loop');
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
        audioEngine.setSustain(ev.value >= 64);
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
      setSelectedStarterId('custom');
      applyScore(parsed);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to parse MusicXML file');
    } finally {
      e.target.value = '';
    }
  };

  // Switch instrument voice (offline synth or cached smplr sampled instrument)
  const handleInstrumentChange = async (nextId: SoundInstrumentId) => {
    setLoadingInstrument(true);
    const ok = await audioEngine.setInstrument(nextId);
    setLoadingInstrument(false);
    if (ok) {
      setInstrumentId(nextId);
    } else {
      setUploadError(
        `Could not download samples for "${nextId}" (check internet connection). Staying on current sound.`,
      );
    }
  };

  // Toggle individual voice isolation
  const toggleVoice = (voiceKey: string) => {
    setActiveVoiceKeys((prev) => {
      const next = new Set(prev);
      if (next.has(voiceKey)) {
        if (next.size > 1) next.delete(voiceKey);
      } else {
        next.add(voiceKey);
      }
      return next;
    });
  };

  const soloVoice = (voiceKey: string) => {
    setActiveVoiceKeys(new Set([voiceKey]));
    setActiveHands({ RH: true, LH: true });
  };

  const enableAllVoices = () => {
    setActiveVoiceKeys(new Set(score.voices.map((v) => v.voiceKey)));
    setActiveHands({ RH: true, LH: true });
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

  // Compute expected & lookahead notes for the 61-key guide
  const currentSlice = activeSlices[currentSliceIdx];
  const nextSlice = activeSlices[currentSliceIdx + 1];
  const expectedNotes: NoteEvent[] = currentSlice ? currentSlice.notes : [];
  const lookaheadNotes: NoteEvent[] = nextSlice ? nextSlice.notes : [];

  const keyRange = KEY_RANGES[keyRangeKey];

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-logo">
            <Music size={18} />
            <span>ClavierLab</span>
          </div>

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
            <span>Load MusicXML</span>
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
              value={instrumentId}
              disabled={loadingInstrument}
              onChange={(e) => void handleInstrumentChange(e.target.value as SoundInstrumentId)}
            >
              {Array.from(new Set(INSTRUMENT_OPTIONS.map((o) => o.group))).map((grp) => (
                <optgroup key={grp} label={grp}>
                  {INSTRUMENT_OPTIONS.filter((o) => o.group === grp).map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {loadingInstrument && opt.id === instrumentId
                        ? `Loading ${opt.label}...`
                        : opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {loadingInstrument && <span className="loading-dot">Loading...</span>}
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
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            <span>{isPlaying ? 'Stop' : 'Start Loop'}</span>
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={restartLoop}
            title="Restart Loop (R)"
          >
            <RotateCcw size={15} />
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
              <Headphones size={13} /> Listen
            </button>
          </div>
        </div>

        {/* Loop Measure Range */}
        <div className="control-group">
          <span className="ctrl-label">Loop mm.</span>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => shiftLoop(-1)}
            title="Previous phrase ([)"
          >
            <ArrowLeft size={14} />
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
            <ArrowRight size={14} />
          </button>

          <button
            type="button"
            className={`btn btn-pill ${focusLoopOnly ? 'active' : ''}`}
            onClick={() => setFocusLoopOnly((v) => !v)}
            title="Render only the looped measures large & centered, or show full score"
          >
            {focusLoopOnly ? 'Focus Loop' : 'Full Score'}
          </button>
        </div>

        {/* Tempo & Auto-Ramp */}
        <div className="control-group">
          <span className="ctrl-label">
            Tempo <strong>{tempoPercent}%</strong> ({effectiveBpm} BPM)
          </span>
          <input
            type="range"
            min={25}
            max={120}
            step={5}
            value={tempoPercent}
            onChange={(e) => setTempoPercent(Number(e.target.value))}
            className="slider"
          />
          <button
            type="button"
            className={`btn btn-pill ${autoRampOn ? 'active' : ''}`}
            onClick={() => setAutoRampOn((v) => !v)}
            title={`Auto-increase tempo by +5% after ${streakTarget} passing rhythmic loops (≥90%)`}
          >
            <Flame size={13} /> Auto +5%
          </button>
        </div>

        {/* Metronome / Count-in / Backing */}
        <div className="control-group">
          <button
            type="button"
            className={`btn btn-pill ${metronomeOn ? 'active' : ''}`}
            onClick={() => setMetronomeOn((v) => !v)}
          >
            Metronome
          </button>
          <button
            type="button"
            className={`btn btn-pill ${countInOn ? 'active' : ''}`}
            onClick={() => setCountInOn((v) => !v)}
          >
            Count-in
          </button>
          {mode === 'wait' && (
            <button
              type="button"
              className={`btn btn-pill ${waitPaced ? 'active' : ''}`}
              onClick={() => setWaitPaced((v) => !v)}
              title="Paced Beats: glide smoothly through each note's beat duration after playing it (still lets you play the next note early!). Turn off for instant snap."
            >
              {waitPaced ? 'Paced Beats' : 'Instant Step'}
            </button>
          )}
          {score.tempoEvents.length > 1 && (
            <button
              type="button"
              className={`btn btn-pill ${expressiveTempo ? 'active' : ''}`}
              onClick={() => setExpressiveTempo((v) => !v)}
              title="Follow mid-piece tempo markings (e.g. stretto, rit., a tempo) or lock to strict constant metronome"
            >
              {expressiveTempo ? 'Expressive Tempo' : 'Strict Tempo'}
            </button>
          )}
          <button
            type="button"
            className={`btn btn-pill ${backingOn ? 'active' : ''}`}
            onClick={() => setBackingOn((v) => !v)}
            title="Play muted/inactive hands & voices as backing audio"
          >
            Backing Voices
          </button>
        </div>
      </section>

      {/* Polyphonic Voice & Hint Controls Strip */}
      <section className="subcontrol-bar">
        {/* Hand & Voice Filters (Essential for Ricercar a 6) */}
        <div className="voice-controls">
          <span className="ctrl-label">
            <HandIcon size={13} /> Hands:
          </span>
          <button
            type="button"
            className={`chip ${activeHands.RH ? 'chip-rh' : ''}`}
            onClick={() =>
              setActiveHands((h) => ({ ...h, RH: !h.RH || !h.LH }))
            }
          >
            RH
          </button>
          <button
            type="button"
            className={`chip ${activeHands.LH ? 'chip-lh' : ''}`}
            onClick={() =>
              setActiveHands((h) => ({ ...h, LH: !h.LH || !h.RH }))
            }
          >
            LH
          </button>

          <span className="divider" />

          <span className="ctrl-label">
            <Layers size={13} /> Voices <span className="muted">(dbl-click solo)</span>:
          </span>
          {score.voices.map((v) => {
            const active = activeVoiceKeys.has(v.voiceKey);
            return (
              <button
                key={v.voiceKey}
                type="button"
                className={`chip voice-chip ${active ? 'active' : ''}`}
                style={
                  active
                    ? { borderColor: v.color, backgroundColor: `${v.color}22`, color: v.color }
                    : undefined
                }
                onClick={() => toggleVoice(v.voiceKey)}
                onDoubleClick={() => soloVoice(v.voiceKey)}
                title={`${v.label} (${v.hand}, ${v.noteCount} notes). Click to toggle, double-click to solo.`}
              >
                <span className="voice-dot" style={{ background: v.color }} />
                V{v.voiceIndex}
              </button>
            );
          })}
          {activeVoiceKeys.size < score.voices.length && (
            <button type="button" className="chip" onClick={enableAllVoices}>
              All
            </button>
          )}
        </div>

        {/* Hint Mode & Keyboard Options */}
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
            <option value="hesitation">On Mistake / Hesitation</option>
            <option value="off">Off (Pure Reading)</option>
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

          <select
            className="mini-select"
            value={colorMode}
            onChange={(e) => setColorMode(e.target.value as ColorMode)}
            title="Color keyboard hints by Voice (great for Ricercar a 6) or by Hand (RH/LH)"
          >
            <option value="voice">Color: Voice</option>
            <option value="hand">Color: RH / LH</option>
          </select>

          <select
            className="mini-select"
            value={keyRangeKey}
            onChange={(e) => setKeyRangeKey(e.target.value as '61' | '76' | '88')}
          >
            <option value="61">61 Keys (QX61)</option>
            <option value="76">76 Keys</option>
            <option value="88">88 Keys</option>
          </select>

          <button
            type="button"
            className={`chip ${showNoteLabels ? 'active' : ''}`}
            onClick={() => setShowNoteLabels((v) => !v)}
          >
            Labels
          </button>
          <button
            type="button"
            className={`chip ${showKeySigMarks ? 'active' : ''}`}
            onClick={() => setShowKeySigMarks((v) => !v)}
            title="Mark the piece's default key-signature sharps/flats (♯/♭) on the keyboard"
          >
            Key ♯/♭
          </button>
          <button
            type="button"
            className={`chip ${showAutoFingering ? 'active' : ''}`}
            onClick={() => setShowAutoFingering((v) => !v)}
            title="Automatically compute ergonomic RH/LH fingerings for pieces without written fingerings"
          >
            Auto-Finger
          </button>
          <button
            type="button"
            className={`chip ${showScoreFingerings ? 'active' : ''}`}
            onClick={() => setShowScoreFingerings((v) => !v)}
            title="Show finger numbers above each staff/clef on the sheet music (blue = RH, violet = LH, stacked for chords)"
          >
            Score Fingers
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))}
            title="Zoom out score"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(2)))}
            title="Zoom in score"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </section>

      {/* Live Scoreboard & Telemetry Bar */}
      <section className="telemetry-bar">
        <div className="telemetry-left">
          <span className="piece-meta">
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
        </div>

        <div className="telemetry-right">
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
              title={`Hits: ${lastSummary.hitCount}/${lastSummary.expectedCount} | Wrong: ${lastSummary.wrongNoteCount} | Avg timing: ${lastSummary.avgOffsetMs >= 0 ? '+' : ''}${lastSummary.avgOffsetMs}ms`}
            >
              Last Loop: <strong>{lastSummary.overallScore}%</strong> (Pitch{' '}
              {lastSummary.pitchAccuracy}%
              {lastSummary.mode === 'rhythm'
                ? ` · Timing ${lastSummary.timingScore}% · ${lastSummary.avgOffsetMs >= 0 ? '+' : ''}${lastSummary.avgOffsetMs}ms`
                : ''}
              )
            </span>
          )}
        </div>
      </section>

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

      {/* Main Sheet Music Workspace */}
      <main className="sheet-stage">
        <SheetMusicViewer
          xmlText={sheetXml}
          startMeasure={startMeasure}
          endMeasure={endMeasure}
          focusLoopOnly={focusLoopOnly}
          showScoreFingerings={showScoreFingerings}
          zoom={zoom}
          cursorMeasureNumber={cursorPos.measure}
          cursorBeatInMeasure={cursorPos.beat}
          isPlaying={isPlaying}
        />
      </main>

      {/* 61-Key Interactive Keyboard Hint Guide */}
      <section className="keyboard-stage">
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
          <div className="muted small">{keyRange.label}</div>
          <div className="muted small">
            Shortcuts: <code>Space</code> Play/Stop · <code>R</code> Restart · <code>[ ]</code> Shift Loop · <code>1/2/3</code> Mode
          </div>
        </div>

        <PianoKeyboard
          minMidi={keyRange.minMidi}
          maxMidi={keyRange.maxMidi}
          activePressedMidis={pressedMidis}
          expectedNotes={expectedNotes}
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
          onSelectMeasure={handleHeatmapSelect}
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
