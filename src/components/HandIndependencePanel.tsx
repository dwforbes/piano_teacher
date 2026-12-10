import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import {
  ArticulationSample,
  ArticulationSide,
  PolyrhythmRatio,
  VoicingTargetMode,
  evaluateArticulationContrast,
  evaluatePolyrhythmTap,
  evaluateVoicingBalance,
  generateIndependenceStudyXml,
  getPolyrhythmSpec,
} from '../engine/independenceLab';
import { GeneratedExercise } from '../engine/exerciseGenerator';
import { velocityToDynamicLabel } from '../engine/scoringEngine';
import { audioEngine } from '../engine/audioEngine';

type IndependenceSubMode = 'voicing' | 'articulation' | 'polyrhythm';

interface HandIndependencePanelProps {
  incomingMidiEvent: { midi: number; velocity?: number; seq: number } | null;
  incomingMidiRelease: { midi: number; seq: number } | null;
  onLaunchStudy: (exercise: GeneratedExercise) => void;
}

export const HandIndependencePanel: React.FC<HandIndependencePanelProps> = ({
  incomingMidiEvent,
  incomingMidiRelease,
  onLaunchStudy,
}) => {
  const [subMode, setSubMode] = useState<IndependenceSubMode>('voicing');

  // ---- 1. Voicing Balance state ----
  const [voicingTarget, setVoicingTarget] = useState<VoicingTargetMode>('rh_louder');
  const [lhVels, setLhVels] = useState<number[]>([]);
  const [rhVels, setRhVels] = useState<number[]>([]);

  // ---- 2. Articulation Contrast state ----
  const [articMode, setArticMode] = useState<ArticulationSide>('rh_legato_lh_staccato');
  const [articBpm, setArticBpm] = useState<number>(76);
  const [articSamples, setArticSamples] = useState<ArticulationSample[]>([]);
  const keyDownAtRef = useRef<Map<number, number>>(new Map());

  // ---- 3. Polyrhythm Tap state ----
  const [polyRatio, setPolyRatio] = useState<PolyrhythmRatio>('2:3');
  const [polyBpm, setPolyBpm] = useState<number>(66); // macro cycle BPM (1 cycle = 2 macro beats)
  const [polyPlaying, setPolyPlaying] = useState(false);
  const [polyAudibleGuide, setPolyAudibleGuide] = useState(true);
  const [activeTick, setActiveTick] = useState<number>(-1);
  const [polyHits, setPolyHits] = useState(0);
  const [polyTotal, setPolyTotal] = useState(0);
  const [lastPolyMsg, setLastPolyMsg] = useState<string | null>(null);

  const polyStartSecRef = useRef<number>(0);
  const polyTimerRef = useRef<number | null>(null);
  const polyTickRef = useRef<number>(0);
  const lastOnSeqRef = useRef<number>(0);
  const lastOffSeqRef = useRef<number>(0);

  const polySpec = useMemo(() => getPolyrhythmSpec(polyRatio), [polyRatio]);
  const cycleDurationMs = useMemo(() => (60000 / Math.max(30, polyBpm)) * 2, [polyBpm]);

  const stopPolyrhythm = useCallback(() => {
    if (polyTimerRef.current !== null) {
      window.clearInterval(polyTimerRef.current);
      polyTimerRef.current = null;
    }
    setPolyPlaying(false);
    setActiveTick(-1);
  }, []);

  useEffect(() => () => stopPolyrhythm(), [stopPolyrhythm]);

  const startPolyrhythm = useCallback(() => {
    stopPolyrhythm();
    audioEngine.ensureContext();
    polyStartSecRef.current = audioEngine.getCurrentTime() + 0.05;
    polyTickRef.current = 0;
    setPolyPlaying(true);

    const tickMs = cycleDurationMs / polySpec.lcmTicks;
    const fireTick = () => {
      const tIdx = polyTickRef.current % polySpec.lcmTicks;
      setActiveTick(tIdx);
      if (polyAudibleGuide) {
        const isLh = polySpec.lhTicks.includes(tIdx);
        const isRh = polySpec.rhTicks.includes(tIdx);
        if (isLh) audioEngine.playRhythmTapCue('LH', 0.65);
        if (isRh) audioEngine.playRhythmTapCue('RH', 0.65);
      }
      polyTickRef.current += 1;
    };

    fireTick();
    polyTimerRef.current = window.setInterval(fireTick, Math.max(60, Math.round(tickMs)));
  }, [stopPolyrhythm, cycleDurationMs, polySpec, polyAudibleGuide]);

  // Restart polyrhythm cleanly if ratio/BPM/guide changes while active
  useEffect(() => {
    if (polyPlaying) {
      startPolyrhythm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polyRatio, polyBpm, polyAudibleGuide]);

  // Handle incoming MIDI note-on
  useEffect(() => {
    if (!incomingMidiEvent || incomingMidiEvent.seq === lastOnSeqRef.current) return;
    lastOnSeqRef.current = incomingMidiEvent.seq;
    const { midi, velocity = 0.72 } = incomingMidiEvent;
    const hand: 'LH' | 'RH' = midi < 60 ? 'LH' : 'RH';

    if (subMode === 'voicing') {
      if (hand === 'LH') {
        setLhVels((prev) => [...prev.slice(-7), velocity]);
      } else {
        setRhVels((prev) => [...prev.slice(-7), velocity]);
      }
    } else if (subMode === 'articulation') {
      keyDownAtRef.current.set(midi, performance.now());
    } else if (subMode === 'polyrhythm' && polyPlaying) {
      audioEngine.playRhythmTapCue(hand, velocity);
      const elapsedMs = (audioEngine.getCurrentTime() - polyStartSecRef.current) * 1000;
      const ev = evaluatePolyrhythmTap(polySpec, hand, elapsedMs, cycleDurationMs);
      setPolyTotal((n) => n + 1);
      if (ev.onBeat) setPolyHits((n) => n + 1);
      const sign = ev.offsetMs >= 0 ? '+' : '';
      setLastPolyMsg(
        `${hand} ${ev.onBeat ? 'On Beat!' : 'Off'} (${sign}${ev.offsetMs}ms)`,
      );
    }
  }, [incomingMidiEvent, subMode, polyPlaying, polySpec, cycleDurationMs]);

  // Handle incoming MIDI note-off (for Articulation Contrast hold duration!)
  useEffect(() => {
    if (!incomingMidiRelease || incomingMidiRelease.seq === lastOffSeqRef.current) return;
    lastOffSeqRef.current = incomingMidiRelease.seq;
    if (subMode !== 'articulation') return;

    const downAt = keyDownAtRef.current.get(incomingMidiRelease.midi);
    if (downAt === undefined) return;
    keyDownAtRef.current.delete(incomingMidiRelease.midi);

    const heldMs = Math.max(30, performance.now() - downAt);
    const beatMs = 60000 / Math.max(40, articBpm);
    const ratio = Math.min(1.25, heldMs / beatMs);
    const hand: 'LH' | 'RH' = incomingMidiRelease.midi < 60 ? 'LH' : 'RH';
    setArticSamples((prev) => [...prev.slice(-15), { hand, holdRatio: ratio }]);
  }, [incomingMidiRelease, subMode, articBpm]);

  const voicingEval = useMemo(
    () => evaluateVoicingBalance(lhVels, rhVels, voicingTarget),
    [lhVels, rhVels, voicingTarget],
  );

  const articEval = useMemo(
    () => evaluateArticulationContrast(articSamples, articMode),
    [articSamples, articMode],
  );

  const polyAcc = polyTotal > 0 ? Math.round((polyHits / polyTotal) * 100) : 0;

  return (
    <div className="indep-panel-wrap">
      <div className="flash-drill-toolbar">
        <div className="segmented">
          <button
            type="button"
            className={subMode === 'voicing' ? 'active' : ''}
            onClick={() => {
              stopPolyrhythm();
              setSubMode('voicing');
            }}
          >
            Voicing Balance
          </button>
          <button
            type="button"
            className={subMode === 'articulation' ? 'active' : ''}
            onClick={() => {
              stopPolyrhythm();
              setSubMode('articulation');
            }}
          >
            Legato vs. Staccato
          </button>
          <button
            type="button"
            className={subMode === 'polyrhythm' ? 'active' : ''}
            onClick={() => setSubMode('polyrhythm')}
          >
            2:3 &amp; 3:4 Polyrhythms
          </button>
        </div>

        {subMode === 'voicing' && (
          <>
            <div className="segmented">
              <button
                type="button"
                className={voicingTarget === 'rh_louder' ? 'active' : ''}
                onClick={() => setVoicingTarget('rh_louder')}
              >
                RH Melody Louder
              </button>
              <button
                type="button"
                className={voicingTarget === 'lh_louder' ? 'active' : ''}
                onClick={() => setVoicingTarget('lh_louder')}
              >
                LH Bass Louder
              </button>
            </div>
            <button
              type="button"
              className="btn btn-pill"
              onClick={() => onLaunchStudy(generateIndependenceStudyXml('voicing'))}
            >
              <BookOpen size={13} /> Load 4-Bar Study
            </button>
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => {
                setLhVels([]);
                setRhVels([]);
              }}
              title="Reset velocity meters"
            >
              <RotateCcw size={13} />
            </button>
          </>
        )}

        {subMode === 'articulation' && (
          <>
            <div className="segmented">
              <button
                type="button"
                className={articMode === 'rh_legato_lh_staccato' ? 'active' : ''}
                onClick={() => {
                  setArticMode('rh_legato_lh_staccato');
                  setArticSamples([]);
                }}
              >
                RH Legato / LH Staccato
              </button>
              <button
                type="button"
                className={articMode === 'lh_legato_rh_staccato' ? 'active' : ''}
                onClick={() => {
                  setArticMode('lh_legato_rh_staccato');
                  setArticSamples([]);
                }}
              >
                LH Legato / RH Staccato
              </button>
            </div>
            <span className="ctrl-label">
              Pulse <strong>{articBpm} BPM</strong>
            </span>
            <input
              type="range"
              min={56}
              max={108}
              step={4}
              value={articBpm}
              onChange={(e) => setArticBpm(Number(e.target.value))}
              className="slider mini-slider"
            />
            <button
              type="button"
              className="btn btn-pill"
              onClick={() => onLaunchStudy(generateIndependenceStudyXml('articulation'))}
            >
              <BookOpen size={13} /> Load 4-Bar Study
            </button>
            <button
              type="button"
              className="btn btn-icon"
              onClick={() => setArticSamples([])}
              title="Reset hold samples"
            >
              <RotateCcw size={13} />
            </button>
          </>
        )}

        {subMode === 'polyrhythm' && (
          <>
            <div className="segmented">
              {(['2:3', '3:2', '3:4', '4:3'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={polyRatio === r ? 'active' : ''}
                  onClick={() => {
                    setPolyRatio(r);
                    setPolyHits(0);
                    setPolyTotal(0);
                    setLastPolyMsg(null);
                  }}
                >
                  LH {r.split(':')[0]} : RH {r.split(':')[1]}
                </button>
              ))}
            </div>
            <span className="ctrl-label">
              Tempo <strong>{polyBpm}</strong>
            </span>
            <input
              type="range"
              min={44}
              max={96}
              step={2}
              value={polyBpm}
              onChange={(e) => setPolyBpm(Number(e.target.value))}
              className="slider mini-slider"
            />
            <button
              type="button"
              className={`btn btn-pill ${polyAudibleGuide ? 'active' : ''}`}
              onClick={() => setPolyAudibleGuide((v) => !v)}
              title="Toggle reference woodblock clicks on/off so you can listen first, then tap solo"
            >
              <Volume2 size={13} /> Guide Clicks
            </button>
            <button
              type="button"
              className={`btn btn-primary ${polyPlaying ? 'playing' : ''}`}
              onClick={() => (polyPlaying ? stopPolyrhythm() : startPolyrhythm())}
            >
              {polyPlaying ? <Pause size={14} /> : <Play size={14} />}
              <span>{polyPlaying ? 'Stop' : 'Start Loop'}</span>
            </button>
          </>
        )}
      </div>

      {/* VOICING BALANCE BODY */}
      {subMode === 'voicing' && (
        <div className="indep-stage-card">
          <div className="indep-meters-grid">
            <div className="indep-meter-box">
              <div className="indep-meter-top">
                <span className="hand-swatch hand-swatch-lh">LH</span>
                <span>Left Hand (&lt; C4)</span>
                <strong>
                  {voicingEval.lhAvgMidiVel}/127 (
                  {lhVels.length > 0 ? velocityToDynamicLabel(voicingEval.lhAvgMidiVel / 127) : '—'})
                </strong>
              </div>
              <div className="indep-bar-track">
                <div
                  className="indep-bar-fill fill-lh"
                  style={{ width: `${Math.round((voicingEval.lhAvgMidiVel / 127) * 100)}%` }}
                />
              </div>
            </div>

            <div className="indep-meter-box">
              <div className="indep-meter-top">
                <span className="hand-swatch hand-swatch-rh">RH</span>
                <span>Right Hand (≥ C4)</span>
                <strong>
                  {voicingEval.rhAvgMidiVel}/127 (
                  {rhVels.length > 0 ? velocityToDynamicLabel(voicingEval.rhAvgMidiVel / 127) : '—'})
                </strong>
              </div>
              <div className="indep-bar-track">
                <div
                  className="indep-bar-fill fill-rh"
                  style={{ width: `${Math.round((voicingEval.rhAvgMidiVel / 127) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <div className={`flash-feedback-bar ${voicingEval.passed ? 'is-good' : ''}`}>
            {voicingEval.passed && <CheckCircle2 size={14} />}
            <strong>{voicingEval.label}</strong>
          </div>
        </div>
      )}

      {/* ARTICULATION CONTRAST BODY */}
      {subMode === 'articulation' && (
        <div className="indep-stage-card">
          <div className="indep-meters-grid">
            <div className="indep-meter-box">
              <div className="indep-meter-top">
                <span>
                  {articMode === 'rh_legato_lh_staccato' ? 'RH' : 'LH'} Legato Target (≥ 78% hold)
                </span>
                <strong>{articEval.legatoAvgPct}%</strong>
              </div>
              <div className="indep-bar-track">
                <div
                  className={`indep-bar-fill ${articEval.legatoPassed ? 'fill-good' : 'fill-rh'}`}
                  style={{ width: `${Math.min(100, articEval.legatoAvgPct)}%` }}
                />
              </div>
            </div>

            <div className="indep-meter-box">
              <div className="indep-meter-top">
                <span>
                  {articMode === 'rh_legato_lh_staccato' ? 'LH' : 'RH'} Staccato Target (≤ 50% hold)
                </span>
                <strong>{articEval.staccatoAvgPct}%</strong>
              </div>
              <div className="indep-bar-track">
                <div
                  className={`indep-bar-fill ${articEval.staccatoPassed ? 'fill-good' : 'fill-lh'}`}
                  style={{ width: `${Math.min(100, articEval.staccatoAvgPct)}%` }}
                />
              </div>
            </div>
          </div>

          <div className={`flash-feedback-bar ${articEval.overallPassed ? 'is-good' : ''}`}>
            {articEval.overallPassed && <CheckCircle2 size={14} />}
            <strong>{articEval.tip}</strong>
          </div>
        </div>
      )}

      {/* POLYRHYTHM TAP GRID BODY */}
      {subMode === 'polyrhythm' && (
        <div className="indep-stage-card">
          <div className="poly-meta-row">
            <span className="muted small">
              Mnemonic: <strong>{polySpec.mnemonic}</strong> · Tap any key below C4 (LH) and C4+ (RH).
            </span>
            <div className="flash-stats-row">
              {lastPolyMsg && <span className="stat-chip">{lastPolyMsg}</span>}
              <span className="stat-chip">
                Accuracy: <strong>{polyHits}/{polyTotal}</strong>
                {polyTotal > 0 && <span className="muted"> ({polyAcc}%)</span>}
              </span>
            </div>
          </div>

          <div
            className="poly-grid"
            style={{ gridTemplateColumns: `54px repeat(${polySpec.lcmTicks}, 1fr)` }}
          >
            <span className="poly-row-label">
              <span className="hand-swatch hand-swatch-rh">RH</span> ({polySpec.rhPulses})
            </span>
            {Array.from({ length: polySpec.lcmTicks }).map((_, t) => {
              const hit = polySpec.rhTicks.includes(t);
              const cur = t === activeTick;
              return (
                <div
                  key={`rh_${t}`}
                  className={`poly-cell ${hit ? 'is-rh-hit' : ''} ${cur ? 'is-cursor' : ''}`}
                >
                  {hit ? polySpec.rhTicks.indexOf(t) + 1 : '·'}
                </div>
              );
            })}

            <span className="poly-row-label">
              <span className="hand-swatch hand-swatch-lh">LH</span> ({polySpec.lhPulses})
            </span>
            {Array.from({ length: polySpec.lcmTicks }).map((_, t) => {
              const hit = polySpec.lhTicks.includes(t);
              const cur = t === activeTick;
              return (
                <div
                  key={`lh_${t}`}
                  className={`poly-cell ${hit ? 'is-lh-hit' : ''} ${cur ? 'is-cursor' : ''}`}
                >
                  {hit ? polySpec.lhTicks.indexOf(t) + 1 : '·'}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
