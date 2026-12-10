import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Play, RotateCcw, SkipForward, Volume2, XCircle } from 'lucide-react';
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
import { audioEngine } from '../engine/audioEngine';

interface FlashDrillsPanelProps {
  /** Monotonic event fired from App.tsx whenever the user presses a MIDI or virtual key */
  incomingMidiEvent: { midi: number; seq: number } | null;
}

const DRILL_TABS: Array<{ id: FlashDrillKind; label: string }> = [
  { id: 'key_sig', label: 'Key Signatures' },
  { id: 'scale_degree', label: 'Scale Degrees' },
  { id: 'interval_ear', label: 'Interval Ear' },
  { id: 'chord_ear', label: 'Chord Ear' },
];

// Canonical treble-clef vertical positions (0 = top line F5, 0.5 per diatonic step down)
const TREBLE_SHARP_STEPS = [0, 1.5, -0.5, 1.0, 2.5, 0.5, 2.0]; // F5 C5 G5 D5 A4 E5 B4
const TREBLE_FLAT_STEPS = [2.0, 0.5, 2.5, 1.0, 3.0, 1.5, 3.5]; // B4 E5 A4 D5 G4 C5 F4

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
      {/* Treble clef */}
      <text
        x={14}
        y={topY + 32}
        fontSize="44"
        fontFamily="Georgia, serif"
        fill="#0f172a"
      >
        𝄞
      </text>
      {/* Key signature sharps/flats */}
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
        <text
          x={68}
          y={topY + 21}
          fontSize="11"
          fontStyle="italic"
          fill="#64748b"
        >
          (no ♯ / ♭)
        </text>
      )}
    </svg>
  );
};

export const FlashDrillsPanel: React.FC<FlashDrillsPanelProps> = ({ incomingMidiEvent }) => {
  const [kind, setKind] = useState<FlashDrillKind>('key_sig');
  const [difficulty, setDifficulty] = useState<FlashDrillDifficulty>('basic');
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
    (ev: FlashEvalResult) => {
      setResult(ev);
      setTotalCount((n) => n + 1);
      if (ev.correct) {
        setCorrectCount((n) => n + 1);
        setStreak((s) => {
          const next = s + 1;
          setBestStreak((b) => Math.max(b, next));
          return next;
        });
        // Auto-advance smoothly after a brief celebration
        if (autoNextTimerRef.current !== null) {
          window.clearTimeout(autoNextTimerRef.current);
        }
        autoNextTimerRef.current = window.setTimeout(() => {
          autoNextTimerRef.current = null;
          loadNextQuestion(kind, difficulty);
        }, 1050);
      } else {
        setStreak(0);
      }
    },
    [kind, difficulty, loadNextQuestion],
  );

  // React to live MIDI / virtual keyboard presses from App.tsx
  useEffect(() => {
    if (!incomingMidiEvent || incomingMidiEvent.seq === lastHandledSeqRef.current) return;
    lastHandledSeqRef.current = incomingMidiEvent.seq;
    // Ignore extra keypresses while celebrating a correct answer
    if (result?.correct) return;

    const midi = incomingMidiEvent.midi;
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
  }, [incomingMidiEvent, question, result, commitEvaluation]);

  const accuracyPct = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;

  return (
    <div className="flash-drill-wrap">
      <div className="flash-drill-toolbar">
        <div className="segmented">
          {DRILL_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={kind === t.id ? 'active' : ''}
              onClick={() => {
                setKind(t.id);
                loadNextQuestion(t.id, difficulty);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="segmented">
          <button
            type="button"
            className={difficulty === 'basic' ? 'active' : ''}
            onClick={() => {
              setDifficulty('basic');
              loadNextQuestion(kind, 'basic');
            }}
          >
            Basic
          </button>
          <button
            type="button"
            className={difficulty === 'full' ? 'active' : ''}
            onClick={() => {
              setDifficulty('full');
              loadNextQuestion(kind, 'full');
            }}
          >
            Full
          </button>
        </div>

        <div className="flash-stats-row">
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
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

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
                onClick={() => loadNextQuestion(kind, difficulty)}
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
    </div>
  );
};
