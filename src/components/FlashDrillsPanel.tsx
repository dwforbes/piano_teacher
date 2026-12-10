import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Play, RotateCcw, SkipForward, Timer, Volume2, XCircle } from 'lucide-react';
import {
  FlashDrillDifficulty,
  FlashDrillKind,
  FlashDrillQuestion,
  FlashEvalResult,
  evaluateChoiceAnswer,
  evaluateMidiChordBuffer,
  evaluateMidiNoteAnswer,
  generateFlashQuestion,
} from '../engine/flashDrillEngine';
import {
  StaffClefMode,
  StaffReactionStore,
  StaffTargetNote,
  clearStaffReactionStats,
  getLedgerLinePositions,
  getSlowestStaffNotes,
  loadStaffReactionStats,
  pickNextStaffTarget,
  recordStaffReaction,
  saveStaffReactionStats,
  staffStatKey,
} from '../engine/staffSpeedDrill';
import { audioEngine } from '../engine/audioEngine';

interface FlashDrillsPanelProps {
  /** Monotonic event fired from App.tsx whenever the user presses a MIDI or virtual key */
  incomingMidiEvent: { midi: number; velocity?: number; seq: number } | null;
  /** Optional initial mode (used by Daily Session launcher) */
  initialDrillMode?: FlashMode;
}

export type FlashMode = FlashDrillKind | 'staff_speed';

const DRILL_TABS: Array<{ id: FlashMode; label: string }> = [
  { id: 'staff_speed', label: 'Staff Notes (Bass/Ledger)' },
  { id: 'key_sig', label: 'Key Signatures' },
  { id: 'scale_degree', label: 'Scale Degrees' },
  { id: 'interval_ear', label: 'Interval Ear' },
  { id: 'chord_ear', label: 'Chord Ear' },
];

const CLEF_MODE_BTNS: Array<{ id: StaffClefMode; label: string }> = [
  { id: 'bass', label: 'Bass Clef' },
  { id: 'treble', label: 'Treble Clef' },
  { id: 'grand', label: 'Grand Staff' },
  { id: 'ledger_focus', label: 'Ledger Lines' },
];

const TREBLE_SHARP_STEPS = [0, 1.5, -0.5, 1.0, 2.5, 0.5, 2.0];
const TREBLE_FLAT_STEPS = [2.0, 0.5, 2.5, 1.0, 3.0, 1.5, 3.5];

const KeySignatureMiniStaff: React.FC<{ fifths: number }> = ({ fifths }) => {
  const topY = 22;
  const lineGap = 9;
  const count = Math.abs(fifths);
  const isSharp = fifths > 0;
  const steps = isSharp ? TREBLE_SHARP_STEPS : TREBLE_FLAT_STEPS;

  return (
    <svg
      viewBox="0 0 185 78"
      className="flash-keysig-svg"
      role="img"
      aria-label={`Key signature with ${count === 0 ? 'no sharps or flats' : `${count} ${isSharp ? 'sharps' : 'flats'}`}`}
    >
      <rect x={0} y={0} width={185} height={78} rx={8} fill="#f8fafc" />
      {[0, 1, 2, 3, 4].map((line) => (
        <line
          key={line}
          x1={10}
          x2={175}
          y1={topY + line * lineGap}
          y2={topY + line * lineGap}
          stroke="#475569"
          strokeWidth={1.1}
        />
      ))}
      <text x={14} y={topY + 32} fontSize="44" fontFamily="Georgia, serif" fill="#0f172a">
        𝄞
      </text>
      {Array.from({ length: count }).map((_, idx) => {
        const y = topY + steps[idx] * lineGap + 5;
        const x = 54 + idx * 14.5;
        return (
          <text
            key={idx}
            x={x}
            y={y}
            fontSize="17"
            fontWeight="700"
            fontFamily="Georgia, serif"
            fill="#0f172a"
          >
            {isSharp ? '♯' : '♭'}
          </text>
        );
      })}
      {count === 0 && (
        <text x={68} y={topY + 21} fontSize="11" fontStyle="italic" fill="#64748b">
          (no ♯ / ♭)
        </text>
      )}
    </svg>
  );
};

const StaffSpeedMiniStaff: React.FC<{ target: StaffTargetNote }> = ({ target }) => {
  const lineGap = 10;
  const topLineY = 38;
  const bottomLineY = topLineY + 4 * lineGap; // 78
  const noteY = bottomLineY - target.staffPos * (lineGap / 2);
  const noteX = 114;
  const ledgers = getLedgerLinePositions(target.staffPos);
  const stemUp = target.staffPos < 4;

  return (
    <svg
      viewBox="0 0 185 116"
      className="flash-staffspeed-svg"
      role="img"
      aria-label={`${target.clef === 'bass' ? 'Bass' : 'Treble'} clef note flashcard`}
    >
      <rect x={0} y={0} width={185} height={116} rx={8} fill="#f8fafc" />
      {[0, 1, 2, 3, 4].map((line) => (
        <line
          key={line}
          x1={12}
          x2={173}
          y1={topLineY + line * lineGap}
          y2={topLineY + line * lineGap}
          stroke="#475569"
          strokeWidth={1.15}
        />
      ))}
      {/* Clef */}
      {target.clef === 'treble' ? (
        <text x={18} y={topLineY + 35} fontSize="48" fontFamily="Georgia, serif" fill="#0f172a">
          𝄞
        </text>
      ) : (
        <text x={18} y={topLineY + 33} fontSize="40" fontFamily="Georgia, serif" fill="#0f172a">
          𝄢
        </text>
      )}
      {/* Ledger lines */}
      {ledgers.map((pos) => {
        const ly = bottomLineY - pos * (lineGap / 2);
        return (
          <line
            key={pos}
            x1={noteX - 13}
            x2={noteX + 13}
            y1={ly}
            y2={ly}
            stroke="#334155"
            strokeWidth={1.3}
          />
        );
      })}
      {/* Notehead + stem */}
      <ellipse
        cx={noteX}
        cy={noteY}
        rx={6.4}
        ry={4.7}
        transform={`rotate(-18 ${noteX} ${noteY})`}
        fill="#0f172a"
      />
      <line
        x1={stemUp ? noteX + 5.7 : noteX - 5.7}
        x2={stemUp ? noteX + 5.7 : noteX - 5.7}
        y1={noteY}
        y2={stemUp ? noteY - 28 : noteY + 28}
        stroke="#0f172a"
        strokeWidth={1.6}
      />
    </svg>
  );
};

export const FlashDrillsPanel: React.FC<FlashDrillsPanelProps> = ({
  incomingMidiEvent,
  initialDrillMode,
}) => {
  const [mode, setMode] = useState<FlashMode>(initialDrillMode ?? 'staff_speed');
  const [difficulty, setDifficulty] = useState<FlashDrillDifficulty>('basic');
  const [clefMode, setClefMode] = useState<StaffClefMode>('bass');
  const [staffStats, setStaffStats] = useState<StaffReactionStore>(() => loadStaffReactionStats());
  const [staffTarget, setStaffTarget] = useState<StaffTargetNote>(() =>
    pickNextStaffTarget('bass', loadStaffReactionStats()),
  );
  const [lastReactionMs, setLastReactionMs] = useState<number | null>(null);
  const staffShownAtRef = useRef<number>(performance.now());

  const [question, setQuestion] = useState<FlashDrillQuestion>(() =>
    generateFlashQuestion('key_sig', 'basic'),
  );
  const [result, setResult] = useState<FlashEvalResult | null>(null);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  const chordBufferRef = useRef<Array<{ midi: number; at: number }>>([]);
  const autoNextTimerRef = useRef<number | null>(null);
  const lastHandledSeqRef = useRef<number>(0);

  useEffect(() => {
    if (initialDrillMode) {
      setMode(initialDrillMode);
    }
  }, [initialDrillMode]);

  const slowestNotes = useMemo(
    () => getSlowestStaffNotes(clefMode, staffStats, 5),
    [clefMode, staffStats],
  );

  const playQuestionAudio = useCallback(
    (q: FlashDrillQuestion, overrideStyle?: 'melodic' | 'chord') => {
      if (q.audioMidis.length === 0) return;
      const style = overrideStyle ?? q.audioStyle;
      if (style === 'none') return;
      audioEngine.ensureContext();
      const now = audioEngine.getCurrentTime() + 0.03;
      if (style === 'melodic') {
        q.audioMidis.forEach((midi, idx) => {
          audioEngine.scheduleNote(midi, now + idx * 0.55, 0.5, 0.72);
        });
      } else if (style === 'chord') {
        q.audioMidis.forEach((midi, idx) => {
          audioEngine.scheduleNote(midi, now + idx * 0.02, 1.1, 0.64);
        });
      } else {
        audioEngine.scheduleNote(q.audioMidis[0], now, 0.9, 0.72);
      }
    },
    [],
  );

  const loadNextStaffNote = useCallback(
    (nextClef: StaffClefMode, latestStats: StaffReactionStore, prev?: StaffTargetNote) => {
      if (autoNextTimerRef.current !== null) {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
      const next = pickNextStaffTarget(
        nextClef,
        latestStats,
        prev ? staffStatKey(prev.clef, prev.midi) : undefined,
      );
      setStaffTarget(next);
      setResult(null);
      staffShownAtRef.current = performance.now();
    },
    [],
  );

  const loadNextQuestion = useCallback(
    (nextKind: FlashDrillKind, nextDiff: FlashDrillDifficulty) => {
      if (autoNextTimerRef.current !== null) {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
      chordBufferRef.current = [];
      const nextQ = generateFlashQuestion(nextKind, nextDiff);
      setQuestion(nextQ);
      setResult(null);
      if (nextQ.audioStyle !== 'none') {
        playQuestionAudio(nextQ);
      }
    },
    [playQuestionAudio],
  );

  useEffect(() => {
    return () => {
      if (autoNextTimerRef.current !== null) {
        window.clearTimeout(autoNextTimerRef.current);
      }
    };
  }, []);

  const commitEvaluation = useCallback(
    (ev: FlashEvalResult, nextStaffStats?: StaffReactionStore) => {
      setResult(ev);
      setTotalCount((n) => n + 1);
      if (ev.correct) {
        setCorrectCount((n) => n + 1);
        setStreak((s) => {
          const next = s + 1;
          setBestStreak((b) => Math.max(b, next));
          return next;
        });
        if (autoNextTimerRef.current !== null) {
          window.clearTimeout(autoNextTimerRef.current);
        }
        autoNextTimerRef.current = window.setTimeout(() => {
          autoNextTimerRef.current = null;
          if (mode === 'staff_speed') {
            loadNextStaffNote(clefMode, nextStaffStats ?? staffStats, staffTarget);
          } else {
            loadNextQuestion(mode, difficulty);
          }
        }, mode === 'staff_speed' ? 520 : 1050);
      } else {
        setStreak(0);
      }
    },
    [mode, clefMode, staffStats, staffTarget, difficulty, loadNextStaffNote, loadNextQuestion],
  );

  // React to live MIDI / virtual keyboard presses from App.tsx
  useEffect(() => {
    if (!incomingMidiEvent || incomingMidiEvent.seq === lastHandledSeqRef.current) return;
    lastHandledSeqRef.current = incomingMidiEvent.seq;
    if (result?.correct) return;

    const midi = incomingMidiEvent.midi;

    if (mode === 'staff_speed') {
      const rt = Math.max(120, Math.round(performance.now() - staffShownAtRef.current));
      const exactCorrect = midi === staffTarget.midi;
      const sameLetterWrongOct = !exactCorrect && midi % 12 === staffTarget.midi % 12;
      const updated = recordStaffReaction(staffStats, staffTarget, rt, exactCorrect);
      setStaffStats(updated);
      saveStaffReactionStats(updated);
      if (exactCorrect) setLastReactionMs(rt);

      commitEvaluation(
        {
          correct: exactCorrect,
          message: exactCorrect
            ? `Spot on! ${staffTarget.label} in ${rt}ms`
            : sameLetterWrongOct
              ? `Right letter, wrong octave — find ${staffTarget.label}!`
              : `Not quite — find ${staffTarget.label}`,
          explanation: exactCorrect
            ? `${staffTarget.clef === 'bass' ? 'Bass' : 'Treble'} clef ${staffTarget.label}${staffTarget.isLedger ? ' (ledger line)' : ''}`
            : `Look at the ${staffTarget.clef} clef landmark to locate ${staffTarget.label}.`,
        },
        updated,
      );
      return;
    }

    if (question.kind === 'chord_ear') {
      const now = performance.now();
      chordBufferRef.current = chordBufferRef.current.filter((item) => now - item.at <= 750);
      chordBufferRef.current.push({ midi, at: now });
      const ev = evaluateMidiChordBuffer(
        question,
        chordBufferRef.current.map((item) => item.midi),
      );
      if (ev) {
        chordBufferRef.current = [];
        commitEvaluation(ev);
      }
    } else {
      const ev = evaluateMidiNoteAnswer(question, midi);
      if (ev) {
        commitEvaluation(ev);
      }
    }
  }, [incomingMidiEvent, mode, staffTarget, staffStats, question, result, commitEvaluation]);

  const accuracyPct = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;

  return (
    <div className="flash-drill-wrap">
      <div className="flash-drill-toolbar">
        <div className="segmented">
          {DRILL_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={mode === t.id ? 'active' : ''}
              onClick={() => {
                setMode(t.id);
                if (t.id === 'staff_speed') {
                  loadNextStaffNote(clefMode, staffStats);
                } else {
                  loadNextQuestion(t.id, difficulty);
                }
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {mode === 'staff_speed' ? (
          <div className="segmented">
            {CLEF_MODE_BTNS.map((b) => (
              <button
                key={b.id}
                type="button"
                className={clefMode === b.id ? 'active' : ''}
                onClick={() => {
                  setClefMode(b.id);
                  loadNextStaffNote(b.id, staffStats);
                }}
              >
                {b.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="segmented">
            <button
              type="button"
              className={difficulty === 'basic' ? 'active' : ''}
              onClick={() => {
                setDifficulty('basic');
                loadNextQuestion(mode, 'basic');
              }}
            >
              Basic
            </button>
            <button
              type="button"
              className={difficulty === 'full' ? 'active' : ''}
              onClick={() => {
                setDifficulty('full');
                loadNextQuestion(mode, 'full');
              }}
            >
              Full
            </button>
          </div>
        )}

        <div className="flash-stats-row">
          {mode === 'staff_speed' && lastReactionMs !== null && (
            <span className="stat-chip">
              <Timer size={12} /> <strong>{lastReactionMs}ms</strong>
            </span>
          )}
          <span className="stat-chip">
            Streak: <strong>{streak}</strong> <span className="muted">(best {bestStreak})</span>
          </span>
          <span className="stat-chip">
            Score:{' '}
            <strong>
              {correctCount}/{totalCount}
            </strong>
            {totalCount > 0 && <span className="muted"> ({accuracyPct}%)</span>}
          </span>
          {totalCount > 0 && (
            <button
              type="button"
              className="btn btn-icon"
              title="Reset flash drill stats"
              onClick={() => {
                setStreak(0);
                setBestStreak(0);
                setCorrectCount(0);
                setTotalCount(0);
                setLastReactionMs(null);
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

      {/* MODE: STAFF NOTES (BASS / TREBLE / LEDGER SPEED DRILL) */}
      {mode === 'staff_speed' ? (
        <div className="flash-question-stage">
          <StaffSpeedMiniStaff target={staffTarget} />

          <div className="flash-question-main">
            <div className="flash-prompt-row">
              <strong className="flash-prompt-title">
                Play this {staffTarget.clef === 'bass' ? 'Bass Clef' : 'Treble Clef'} note on your
                keyboard
                {staffTarget.isLedger && <span className="ledger-tag">Ledger Line</span>}
              </strong>
              <div className="flash-audio-btns">
                <button
                  type="button"
                  className="btn btn-pill"
                  onClick={() => {
                    audioEngine.ensureContext();
                    audioEngine.scheduleNote(staffTarget.midi, audioEngine.getCurrentTime() + 0.02, 0.7, 0.7);
                  }}
                  title="Hear the pitch as an ear hint"
                >
                  <Volume2 size={13} /> Pitch Hint
                </button>
                <button
                  type="button"
                  className="btn btn-pill"
                  onClick={() => loadNextStaffNote(clefMode, staffStats, staffTarget)}
                >
                  <SkipForward size={13} /> Skip
                </button>
              </div>
            </div>

            <span className="muted small">
              Exact octave required (or click the note letter below to drill without MIDI). Slowest
              notes automatically repeat more often.
            </span>

            <div className="flash-choices-row">
              {(['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const).map((letter) => (
                <button
                  key={letter}
                  type="button"
                  className={`flash-choice-btn ${
                    result && letter === staffTarget.step ? 'is-revealed-correct' : ''
                  }`}
                  disabled={Boolean(result?.correct)}
                  onClick={() => {
                    const rt = Math.max(120, Math.round(performance.now() - staffShownAtRef.current));
                    const ok = letter === staffTarget.step;
                    const updated = recordStaffReaction(staffStats, staffTarget, rt, ok);
                    setStaffStats(updated);
                    saveStaffReactionStats(updated);
                    if (ok) setLastReactionMs(rt);
                    commitEvaluation(
                      {
                        correct: ok,
                        message: ok ? `Correct! ${staffTarget.label} (${rt}ms)` : `That's ${staffTarget.label}, not ${letter}`,
                        explanation: `${staffTarget.clef === 'bass' ? 'Bass' : 'Treble'} clef ${staffTarget.label}`,
                      },
                      updated,
                    );
                  }}
                >
                  {letter}
                </button>
              ))}
            </div>

            {result && (
              <div className={`flash-feedback-bar ${result.correct ? 'is-good' : 'is-bad'}`}>
                {result.correct ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <strong>{result.message}</strong>
              </div>
            )}

            {slowestNotes.length > 0 && (
              <div className="staff-bottlenecks-row">
                <span className="muted small">Slowest notes (auto-drilled):</span>
                {slowestNotes.map((s) => (
                  <span
                    key={`${s.clef}_${s.midi}`}
                    className={`bottleneck-pill ${s.emaMs > 1500 ? 'is-slow' : ''}`}
                    title={`${s.clef} clef ${s.label}: avg ${s.emaMs}ms (${s.misses} misses / ${s.attempts} tries)`}
                  >
                    <strong>{s.label}</strong> {(s.emaMs / 1000).toFixed(1)}s
                  </span>
                ))}
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setStaffStats(clearStaffReactionStats())}
                  title="Clear saved note reaction-time history"
                >
                  Clear RT
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* EXISTING 4 FLASH DRILLS */
        <div className="flash-question-stage">
          {question.staffKeyFifths !== undefined && (
            <KeySignatureMiniStaff fifths={question.staffKeyFifths} />
          )}

          <div className="flash-question-main">
            <div className="flash-prompt-row">
              <strong className="flash-prompt-title">{question.prompt}</strong>
              <div className="flash-audio-btns">
                {question.audioMidis.length > 0 && question.kind !== 'key_sig' && (
                  <>
                    <button
                      type="button"
                      className="btn btn-pill active"
                      onClick={() => playQuestionAudio(question)}
                    >
                      <Volume2 size={13} />{' '}
                      {question.kind === 'scale_degree' ? 'Hear Key' : 'Replay'}
                    </button>
                    {question.kind === 'interval_ear' && (
                      <button
                        type="button"
                        className="btn btn-pill"
                        onClick={() => playQuestionAudio(question, 'chord')}
                        title="Hear both notes simultaneously as a harmonic interval"
                      >
                        <Play size={12} /> Harmonic
                      </button>
                    )}
                    {question.kind === 'chord_ear' && (
                      <button
                        type="button"
                        className="btn btn-pill"
                        onClick={() => playQuestionAudio(question, 'melodic')}
                        title="Hear the chord notes broken one by one"
                      >
                        <Play size={12} /> Arpeggiate
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-pill"
                  onClick={() => loadNextQuestion(mode, difficulty)}
                >
                  <SkipForward size={13} /> Next
                </button>
              </div>
            </div>

            <span className="muted small">{question.subprompt}</span>

            <div className="flash-choices-row">
              {question.choices.map((ch) => {
                const isCorrectChoice = result && ch.id === question.correctChoiceId;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`flash-choice-btn ${isCorrectChoice ? 'is-revealed-correct' : ''}`}
                    disabled={Boolean(result?.correct)}
                    onClick={() => commitEvaluation(evaluateChoiceAnswer(question, ch.id))}
                  >
                    <span>{ch.label}</span>
                    {ch.sublabel && <span className="muted small">{ch.sublabel}</span>}
                  </button>
                );
              })}
            </div>

            {result && (
              <div className={`flash-feedback-bar ${result.correct ? 'is-good' : 'is-bad'}`}>
                {result.correct ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <strong>{result.message}</strong>
                <span className="flash-feedback-exp">{result.explanation}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
