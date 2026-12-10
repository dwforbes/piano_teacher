import React, { useEffect, useState } from 'react';
import { BookOpen, Calendar, Dumbbell, GitCompareArrows, Layers, Shuffle, Sparkles, X, Zap } from 'lucide-react';
import { HandFilter } from '../types/music';
import {
  GeneratedExercise,
  KEY_FIFTHS_CHOICES,
  KeyMode,
  SightReadingLevel,
  SightReadingOptions,
  SightReadingTimeSig,
  WarmupKind,
  clampFifths,
  generateKeyWarmupXml,
  generateSightReadingXml,
  getKeyDisplayLabel,
} from '../engine/exerciseGenerator';

export type TrainingTab = 'daily' | 'warmup' | 'sightread' | 'flash' | 'voice_leading' | 'independence';

interface TrainingStudioProps {
  activeTab: TrainingTab;
  onTabChange: (tab: TrainingTab) => void;
  pieceTitle: string;
  pieceKeyFifths: number;
  pieceIsMinor: boolean;
  onLaunchWarmup: (exercise: GeneratedExercise, hands: HandFilter) => void;
  onLaunchSightReading: (
    exercise: GeneratedExercise,
    opts: SightReadingOptions,
  ) => void;
  dailySessionSlot?: React.ReactNode;
  flashDrillSlot?: React.ReactNode;
  voiceLeadingSlot?: React.ReactNode;
  independenceSlot?: React.ReactNode;
  onClose: () => void;
}

const LEVEL_CARDS: Array<{ level: SightReadingLevel; name: string; desc: string }> = [
  { level: 1, name: 'L1 · 5-Finger', desc: 'Stepwise + 3rds, quarter/half notes, simple bass' },
  { level: 2, name: 'L2 · Flowing 8ths', desc: 'Full octave, 8th-note pairs, skips up to 5ths' },
  { level: 3, name: 'L3 · Dotted & Inv.', desc: 'Dotted rhythms, Alberti / waltz LH, chord inversions' },
  { level: 4, name: 'L4 · Counterpoint', desc: 'Independent moving bass line & Baroque figures' },
];

export const TrainingStudio: React.FC<TrainingStudioProps> = ({
  activeTab,
  onTabChange,
  pieceTitle,
  pieceKeyFifths,
  pieceIsMinor,
  onLaunchWarmup,
  onLaunchSightReading,
  dailySessionSlot,
  flashDrillSlot,
  voiceLeadingSlot,
  independenceSlot,
  onClose,
}) => {
  // ---- Key Warm-Up state ----
  const [wuFifths, setWuFifths] = useState<number>(() => clampFifths(pieceKeyFifths));
  const [wuMode, setWuMode] = useState<KeyMode>(() => (pieceIsMinor ? 'minor' : 'major'));
  const [wuKind, setWuKind] = useState<WarmupKind>('full');
  const [wuOctaves, setWuOctaves] = useState<1 | 2>(1);
  const [wuHands, setWuHands] = useState<HandFilter>('both');

  // ---- Sight-Reading state ----
  const [srLevel, setSrLevel] = useState<SightReadingLevel>(1);
  const [srBars, setSrBars] = useState<4 | 8>(4);
  const [srTimeSig, setSrTimeSig] = useState<SightReadingTimeSig>('4/4');
  const [srHands, setSrHands] = useState<HandFilter>('both');
  const [srRandomKey, setSrRandomKey] = useState<boolean>(false);
  const [srFifths, setSrFifths] = useState<number>(() => clampFifths(pieceKeyFifths));
  const [srMode, setSrMode] = useState<KeyMode>(() => (pieceIsMinor ? 'minor' : 'major'));

  // Keep default matched to active repertoire piece when user switches pieces
  useEffect(() => {
    setWuFifths(clampFifths(pieceKeyFifths));
    setWuMode(pieceIsMinor ? 'minor' : 'major');
  }, [pieceKeyFifths, pieceIsMinor]);

  const pieceKeyLabel = getKeyDisplayLabel(pieceKeyFifths, pieceIsMinor ? 'minor' : 'major');

  const handleStartWarmup = () => {
    const ex = generateKeyWarmupXml({
      keyFifths: wuFifths,
      mode: wuMode,
      kind: wuKind,
      octaves: wuOctaves,
      hands: wuHands,
    });
    onLaunchWarmup(ex, wuHands);
  };

  const handleStartSightReading = () => {
    let chosenFifths = srFifths;
    let chosenMode: KeyMode = srMode;
    if (srRandomKey) {
      // Scale key signature complexity gently with sight-reading level
      const maxFifths = srLevel === 1 ? 1 : srLevel === 2 ? 2 : srLevel === 3 ? 4 : 5;
      chosenFifths = Math.floor(Math.random() * (maxFifths * 2 + 1)) - maxFifths;
      chosenMode = srLevel >= 2 && Math.random() < 0.35 ? 'minor' : 'major';
    }
    const opts: SightReadingOptions = {
      keyFifths: chosenFifths,
      mode: chosenMode,
      level: srLevel,
      bars: srBars,
      timeSig: srTimeSig,
      hands: srHands,
      seed: Math.floor(Math.random() * 1_000_000_000),
    };
    const ex = generateSightReadingXml(opts);
    onLaunchSightReading(ex, opts);
  };

  return (
    <section className="training-studio-panel" aria-label="Piano Training Studio">
      <div className="training-studio-header">
        <div className="training-studio-tabs" role="tablist">
          {dailySessionSlot && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'daily'}
              className={`training-tab-btn ${activeTab === 'daily' ? 'active' : ''}`}
              onClick={() => onTabChange('daily')}
            >
              <Calendar size={14} /> Daily Session
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'warmup'}
            className={`training-tab-btn ${activeTab === 'warmup' ? 'active' : ''}`}
            onClick={() => onTabChange('warmup')}
          >
            <Dumbbell size={14} /> Key Warm-Up
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sightread'}
            className={`training-tab-btn ${activeTab === 'sightread' ? 'active' : ''}`}
            onClick={() => onTabChange('sightread')}
          >
            <BookOpen size={14} /> Sight-Reading
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'flash'}
            className={`training-tab-btn ${activeTab === 'flash' ? 'active' : ''}`}
            onClick={() => onTabChange('flash')}
          >
            <Zap size={14} /> Flash Drills
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'voice_leading'}
            className={`training-tab-btn ${activeTab === 'voice_leading' ? 'active' : ''}`}
            onClick={() => onTabChange('voice_leading')}
          >
            <Layers size={14} /> Voice Leading
          </button>
          {independenceSlot && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'independence'}
              className={`training-tab-btn ${activeTab === 'independence' ? 'active' : ''}`}
              onClick={() => onTabChange('independence')}
            >
              <GitCompareArrows size={14} /> Independence
            </button>
          )}
        </div>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onClose}
          title="Close Training Studio"
        >
          <X size={14} /> Close
        </button>
      </div>

      {/* TAB 0: DAILY SESSION PLANNER */}
      {activeTab === 'daily' && dailySessionSlot && (
        <div className="training-tab-body">{dailySessionSlot}</div>
      )}

      {/* TAB 1: KEY WARM-UP GYM */}
      {activeTab === 'warmup' && (
        <div className="training-tab-body">
          <div className="training-intro-row">
            <span className="muted small">
              Practice canonically fingered scales, arpeggios, and voice-led{' '}
              <strong>I–IV–V7–I</strong> cadences directly on the sheet &amp; keyboard.
            </span>
            <button
              type="button"
              className="chip active"
              onClick={() => {
                setWuFifths(clampFifths(pieceKeyFifths));
                setWuMode(pieceIsMinor ? 'minor' : 'major');
              }}
              title={`Sync warm-up key to ${pieceTitle}`}
            >
              <Sparkles size={12} /> Match Piece Key ({pieceKeyLabel})
            </button>
          </div>

          <div className="training-controls-grid">
            <div className="training-field">
              <label className="ctrl-label">Key</label>
              <div className="training-inline">
                <select
                  className="mini-select"
                  value={wuFifths}
                  onChange={(e) => setWuFifths(Number(e.target.value))}
                >
                  {KEY_FIFTHS_CHOICES.map((k) => (
                    <option key={k.fifths} value={k.fifths}>
                      {wuMode === 'minor' ? k.minor : k.major} ({k.fifths >= 0 ? `${k.fifths}♯` : `${-k.fifths}♭`})
                    </option>
                  ))}
                </select>
                <div className="segmented">
                  <button
                    type="button"
                    className={wuMode === 'major' ? 'active' : ''}
                    onClick={() => setWuMode('major')}
                  >
                    Major
                  </button>
                  <button
                    type="button"
                    className={wuMode === 'minor' ? 'active' : ''}
                    onClick={() => setWuMode('minor')}
                  >
                    Minor
                  </button>
                </div>
              </div>
            </div>

            <div className="training-field">
              <label className="ctrl-label">Routine</label>
              <div className="segmented">
                {(
                  [
                    ['full', 'Full Routine'],
                    ['scale', 'Scale'],
                    ['arpeggio', 'Arpeggio'],
                    ['cadence', 'Cadence + Inv.'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={wuKind === k ? 'active' : ''}
                    onClick={() => setWuKind(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="training-field">
              <label className="ctrl-label">Range &amp; Hands</label>
              <div className="training-inline">
                {wuKind !== 'cadence' && (
                  <div className="segmented">
                    <button
                      type="button"
                      className={wuOctaves === 1 ? 'active' : ''}
                      onClick={() => setWuOctaves(1)}
                    >
                      1 Oct
                    </button>
                    <button
                      type="button"
                      className={wuOctaves === 2 ? 'active' : ''}
                      onClick={() => setWuOctaves(2)}
                    >
                      2 Oct
                    </button>
                  </div>
                )}
                <div className="segmented">
                  {(['both', 'LH', 'RH'] as const).map((h) => (
                    <button
                      key={h}
                      type="button"
                      className={wuHands === h ? 'active' : ''}
                      onClick={() => setWuHands(h)}
                    >
                      {h === 'both' ? 'Both' : h}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="training-launch-cell">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleStartWarmup}
              >
                <Dumbbell size={14} /> Load {getKeyDisplayLabel(wuFifths, wuMode)} Warm-Up
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SIGHT-READING GENERATOR */}
      {activeTab === 'sightread' && (
        <div className="training-tab-body">
          <div className="training-level-grid">
            {LEVEL_CARDS.map((card) => (
              <button
                key={card.level}
                type="button"
                className={`training-level-card ${srLevel === card.level ? 'active' : ''}`}
                onClick={() => setSrLevel(card.level)}
              >
                <strong>{card.name}</strong>
                <span>{card.desc}</span>
              </button>
            ))}
          </div>

          <div className="training-controls-grid">
            <div className="training-field">
              <label className="ctrl-label">Key Signature</label>
              <div className="training-inline">
                <button
                  type="button"
                  className={`chip ${srRandomKey ? 'active' : ''}`}
                  onClick={() => setSrRandomKey((v) => !v)}
                >
                  <Shuffle size={12} /> Random Key
                </button>
                {!srRandomKey && (
                  <>
                    <select
                      className="mini-select"
                      value={srFifths}
                      onChange={(e) => setSrFifths(Number(e.target.value))}
                    >
                      {KEY_FIFTHS_CHOICES.map((k) => (
                        <option key={k.fifths} value={k.fifths}>
                          {srMode === 'minor' ? k.minor : k.major}
                        </option>
                      ))}
                    </select>
                    <div className="segmented">
                      <button
                        type="button"
                        className={srMode === 'major' ? 'active' : ''}
                        onClick={() => setSrMode('major')}
                      >
                        Maj
                      </button>
                      <button
                        type="button"
                        className={srMode === 'minor' ? 'active' : ''}
                        onClick={() => setSrMode('minor')}
                      >
                        Min
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="training-field">
              <label className="ctrl-label">Meter &amp; Length</label>
              <div className="training-inline">
                <div className="segmented">
                  {(['4/4', '3/4', '6/8'] as const).map((ts) => (
                    <button
                      key={ts}
                      type="button"
                      className={srTimeSig === ts ? 'active' : ''}
                      onClick={() => setSrTimeSig(ts)}
                    >
                      {ts}
                    </button>
                  ))}
                </div>
                <div className="segmented">
                  <button
                    type="button"
                    className={srBars === 4 ? 'active' : ''}
                    onClick={() => setSrBars(4)}
                  >
                    4 Bars
                  </button>
                  <button
                    type="button"
                    className={srBars === 8 ? 'active' : ''}
                    onClick={() => setSrBars(8)}
                  >
                    8 Bars
                  </button>
                </div>
              </div>
            </div>

            <div className="training-field">
              <label className="ctrl-label">Hands</label>
              <div className="segmented">
                {(['both', 'RH', 'LH'] as const).map((h) => (
                  <button
                    key={h}
                    type="button"
                    className={srHands === h ? 'active' : ''}
                    onClick={() => setSrHands(h)}
                  >
                    {h === 'both' ? 'Both' : h}
                  </button>
                ))}
              </div>
            </div>

            <div className="training-launch-cell">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleStartSightReading}
              >
                <BookOpen size={14} /> Generate Unseen Piece
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: FLASH DRILLS (MIDI-Answered) */}
      {activeTab === 'flash' && (
        <div className="training-tab-body">
          {flashDrillSlot ?? (
            <div className="muted small">Loading MIDI Flash Drills…</div>
          )}
        </div>
      )}

      {/* TAB 4: CHORD VOICE-LEADING LAB */}
      {activeTab === 'voice_leading' && (
        <div className="training-tab-body">
          {voiceLeadingSlot ?? (
            <div className="muted small">Loading Voice-Leading Lab…</div>
          )}
        </div>
      )}

      {/* TAB 5: HAND INDEPENDENCE LAB */}
      {activeTab === 'independence' && independenceSlot && (
        <div className="training-tab-body">{independenceSlot}</div>
      )}
    </section>
  );
};
