import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, RotateCcw, Sparkles, Volume2 } from 'lucide-react';
import { KEY_FIFTHS_CHOICES, clampFifths } from '../engine/exerciseGenerator';
import { spellPitchClass } from '../engine/chordAnalyzer';
import {
  PROGRESSION_OPTIONS,
  ProgressionId,
  VoiceLeadingEval,
  buildProgressionPlan,
  evaluateVoiceLedChord,
} from '../engine/voiceLeadingLab';
import { audioEngine } from '../engine/audioEngine';

interface VoiceLeadingPanelProps {
  pieceKeyFifths: number;
  incomingMidiEvent: { midi: number; velocity?: number; seq: number } | null;
}

export const VoiceLeadingPanel: React.FC<VoiceLeadingPanelProps> = ({
  pieceKeyFifths,
  incomingMidiEvent,
}) => {
  const [progId, setProgId] = useState<ProgressionId>('classical_1451');
  const [keyFifths, setKeyFifths] = useState<number>(() => clampFifths(pieceKeyFifths));
  const [showToneHints, setShowToneHints] = useState(true);
  const [stepIdx, setStepIdx] = useState(0);
  const [stepResults, setStepResults] = useState<Array<VoiceLeadingEval | null>>([
    null,
    null,
    null,
    null,
  ]);
  const [feedback, setFeedback] = useState<VoiceLeadingEval | null>(null);
  const [completedCount, setCompletedCount] = useState(0);

  const prevVoicingRef = useRef<number[] | null>(null);
  const chordBufferRef = useRef<Array<{ midi: number; at: number }>>([]);
  const lastHandledSeqRef = useRef<number>(0);

  const plan = useMemo(() => buildProgressionPlan(progId, keyFifths), [progId, keyFifths]);

  const resetProgression = useCallback(() => {
    setStepIdx(0);
    setStepResults([null, null, null, null]);
    setFeedback(null);
    prevVoicingRef.current = null;
    chordBufferRef.current = [];
  }, []);

  useEffect(() => {
    resetProgression();
  }, [progId, keyFifths, resetProgression]);

  const previewProgression = () => {
    audioEngine.ensureContext();
    const now = audioEngine.getCurrentTime() + 0.04;
    plan.steps.forEach((st, idx) => {
      const t = now + idx * 1.15;
      audioEngine.scheduleNote(st.bassMidi, t, 1.0, 0.56);
      st.referenceMidis.forEach((m) => audioEngine.scheduleNote(m, t, 1.0, 0.62));
    });
  };

  const previewSingleStep = (idx: number) => {
    const st = plan.steps[idx];
    if (!st) return;
    audioEngine.ensureContext();
    const now = audioEngine.getCurrentTime() + 0.02;
    audioEngine.scheduleNote(st.bassMidi, now, 0.9, 0.56);
    st.referenceMidis.forEach((m) => audioEngine.scheduleNote(m, now, 0.9, 0.62));
  };

  useEffect(() => {
    if (!incomingMidiEvent || incomingMidiEvent.seq === lastHandledSeqRef.current) return;
    lastHandledSeqRef.current = incomingMidiEvent.seq;

    const activeStep = plan.steps[stepIdx];
    if (!activeStep) return;

    const now = performance.now();
    chordBufferRef.current = chordBufferRef.current.filter((item) => now - item.at <= 700);
    chordBufferRef.current.push({ midi: incomingMidiEvent.midi, at: now });

    const ev = evaluateVoiceLedChord(
      activeStep,
      chordBufferRef.current.map((x) => x.midi),
      prevVoicingRef.current,
      plan.keyFifths,
    );
    if (!ev) return;

    setFeedback(ev);
    chordBufferRef.current = [];

    if (ev.correct) {
      prevVoicingRef.current = ev.upperVoicingMidis;
      setStepResults((prev) => {
        const next = prev.slice();
        next[stepIdx] = ev;
        return next;
      });
      if (stepIdx + 1 >= plan.steps.length) {
        setCompletedCount((c) => c + 1);
        window.setTimeout(() => {
          setStepIdx(0);
          prevVoicingRef.current = null;
          setStepResults([null, null, null, null]);
        }, 1450);
      } else {
        setStepIdx((i) => i + 1);
      }
    }
  }, [incomingMidiEvent, plan, stepIdx]);

  const avgScore = useMemo(() => {
    const valid = stepResults.filter((r): r is VoiceLeadingEval => Boolean(r?.correct));
    if (valid.length === 0) return null;
    return Math.round(valid.reduce((a, b) => a + b.score, 0) / valid.length);
  }, [stepResults]);

  return (
    <div className="vl-panel-wrap">
      <div className="flash-drill-toolbar">
        <div className="segmented">
          {PROGRESSION_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={progId === opt.id ? 'active' : ''}
              onClick={() => setProgId(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <select
          className="mini-select"
          value={keyFifths}
          onChange={(e) => setKeyFifths(Number(e.target.value))}
          aria-label="Progression key"
        >
          {KEY_FIFTHS_CHOICES.map((k) => (
            <option key={k.fifths} value={k.fifths}>
              {plan.isMinor ? k.minor : k.major}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="btn btn-pill active"
          onClick={previewProgression}
          title="Hear smooth voice-led reference progression"
        >
          <Volume2 size={13} /> Hear Progression
        </button>

        <button
          type="button"
          className={`chip ${showToneHints ? 'active' : ''}`}
          onClick={() => setShowToneHints((v) => !v)}
        >
          <Eye size={12} /> Chord Tones
        </button>

        <button type="button" className="btn btn-icon" onClick={resetProgression} title="Restart progression">
          <RotateCcw size={13} />
        </button>

        <div className="flash-stats-row">
          {avgScore !== null && (
            <span className="stat-chip">
              Smoothness: <strong>{avgScore}%</strong>
            </span>
          )}
          <span className="stat-chip">
            Completed: <strong>{completedCount}</strong>
          </span>
        </div>
      </div>

      <span className="muted small">{plan.description} Play each chord on your QX61 using inversions so your fingers move as little as possible!</span>

      <div className="vl-steps-grid">
        {plan.steps.map((st, idx) => {
          const res = stepResults[idx];
          const isCurrent = idx === stepIdx;
          return (
            <button
              key={st.index}
              type="button"
              className={`vl-step-card ${isCurrent ? 'is-current' : ''} ${
                res?.correct ? `is-done tone-${res.smoothness}` : ''
              }`}
              onClick={() => previewSingleStep(idx)}
              title="Click to hear this chord's smooth voice-led reference"
            >
              <div className="vl-step-top">
                <span className="vl-roman">{st.roman}</span>
                <strong className="vl-symbol">{st.symbol}</strong>
              </div>
              {showToneHints && (
                <div className="vl-tones">
                  {st.allPcs.map((p) => spellPitchClass(p, plan.keyFifths)).join(' · ')}
                </div>
              )}
              {res?.correct ? (
                <span className={`vl-badge tone-${res.smoothness}`}>
                  <Sparkles size={11} />{' '}
                  {res.smoothness === 'first'
                    ? 'Anchor'
                    : `${res.smoothness === 'smooth' ? 'Smooth' : res.smoothness === 'good' ? 'Good' : 'Jumpy'} (${res.avgSemitoneMove} st)`}
                </span>
              ) : (
                <span className="muted small">{isCurrent ? 'Play now on QX61…' : 'Up next'}</span>
              )}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div className={`flash-feedback-bar ${feedback.correct ? 'is-good' : 'is-bad'}`}>
          <CheckCircle2 size={14} />
          <strong>{feedback.message}</strong>
          {feedback.hint && <span className="flash-feedback-exp">· {feedback.hint}</span>}
        </div>
      )}
    </div>
  );
};
