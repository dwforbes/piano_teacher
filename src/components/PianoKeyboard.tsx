import React, { useMemo } from 'react';
import {
  ColorMode,
  HAND_COLORS,
  HintMode,
  KeySignatureInfo,
  NoteEvent,
  VOICE_COLORS,
} from '../types/music';
import { midiToPitchName } from '../engine/musicXmlParser';

interface PianoKeyboardProps {
  minMidi: number;
  maxMidi: number;
  activePressedMidis: Set<number>;
  sustainedActiveMidis?: Set<number>; // physically pressed OR caught by damper pedal CC64
  overheldMidis?: Set<number>; // keys held down past their written note duration ("let up!")
  expectedNotes: NoteEvent[];
  sustainedNotes?: NoteEvent[]; // notes started earlier that should STILL be held through this beat
  lookaheadNotes: NoteEvent[];
  wrongMidiFlash: Set<number>;
  correctMidiFlash: Set<number>;
  colorMode: ColorMode;
  hintMode: HintMode;
  hintOpacity: number; // 0..1 when hintMode === 'fade'
  hesitationRevealed: boolean;
  showNoteLabels: boolean;
  showAutoFingering?: boolean;
  keySignature?: KeySignatureInfo;
  showKeySignatureMarks?: boolean;
  onVirtualNoteOn: (midi: number) => void;
  onVirtualNoteOff: (midi: number) => void;
}

const BLACK_KEY_OFFSETS = new Set([1, 3, 6, 8, 10]);

function isBlackKey(midi: number): boolean {
  return BLACK_KEY_OFFSETS.has(((midi % 12) + 12) % 12);
}

function getNoteColor(note: NoteEvent, colorMode: ColorMode): string {
  if (colorMode === 'hand') {
    return HAND_COLORS[note.hand];
  }
  return VOICE_COLORS[(note.voiceIndex - 1) % VOICE_COLORS.length];
}

export const PianoKeyboard: React.FC<PianoKeyboardProps> = ({
  minMidi,
  maxMidi,
  activePressedMidis,
  sustainedActiveMidis,
  overheldMidis,
  expectedNotes,
  sustainedNotes = [],
  lookaheadNotes,
  wrongMidiFlash,
  correctMidiFlash,
  colorMode,
  hintMode,
  hintOpacity,
  hesitationRevealed,
  showNoteLabels,
  showAutoFingering = true,
  keySignature,
  showKeySignatureMarks = true,
  onVirtualNoteOn,
  onVirtualNoteOff,
}) => {
  // Pitch classes altered by the piece's key signature (e.g. Bb/Eb/Ab in C minor)
  const keyAlteredPitchClasses = useMemo(() => {
    const map = new Map<number, string>();
    if (!keySignature || !showKeySignatureMarks) return map;
    for (const mod of keySignature.modifications) {
      map.set(mod.midiPitchClass, mod.altered);
    }
    return map;
  }, [keySignature, showKeySignatureMarks]);
  // Compute effective hint visibility
  const effectiveHintAlpha = useMemo(() => {
    if (hintMode === 'off') return 0;
    if (hintMode === 'always') return 1;
    if (hintMode === 'fade') return hintOpacity;
    // hesitation mode
    return hesitationRevealed ? 0.95 : 0;
  }, [hintMode, hintOpacity, hesitationRevealed]);

  // Map expected & lookahead notes by MIDI pitch
  const expectedByMidi = useMemo(() => {
    const map = new Map<number, NoteEvent>();
    for (const n of expectedNotes) {
      map.set(n.midi, n);
    }
    return map;
  }, [expectedNotes]);

  const sustainedByMidi = useMemo(() => {
    const map = new Map<number, NoteEvent>();
    for (const n of sustainedNotes) {
      if (!expectedByMidi.has(n.midi)) {
        map.set(n.midi, n);
      }
    }
    return map;
  }, [sustainedNotes, expectedByMidi]);

  const lookaheadByMidi = useMemo(() => {
    const map = new Map<number, NoteEvent>();
    for (const n of lookaheadNotes) {
      map.set(n.midi, n);
    }
    return map;
  }, [lookaheadNotes]);

  // Detect any expected notes outside the current physical controller range
  const outOfRangeNotes = useMemo(() => {
    return expectedNotes.filter((n) => n.midi < minMidi || n.midi > maxMidi);
  }, [expectedNotes, minMidi, maxMidi]);

  // Compute SVG geometry for white and black keys
  const { whiteKeys, blackKeys, totalWidth } = useMemo(() => {
    const WHITE_W = 28;
    const BLACK_W = 17;
    const whites: Array<{ midi: number; x: number; w: number }> = [];
    const blacks: Array<{ midi: number; x: number; w: number }> = [];

    let whiteIdx = 0;
    for (let midi = minMidi; midi <= maxMidi; midi++) {
      if (!isBlackKey(midi)) {
        whites.push({ midi, x: whiteIdx * WHITE_W, w: WHITE_W });
        whiteIdx++;
      } else {
        // Place black key straddling the boundary after previous white key
        const prevWhiteRight = whiteIdx * WHITE_W;
        blacks.push({
          midi,
          x: prevWhiteRight - BLACK_W / 2,
          w: BLACK_W,
        });
      }
    }

    return {
      whiteKeys: whites,
      blackKeys: blacks,
      totalWidth: Math.max(1, whiteIdx * WHITE_W),
    };
  }, [minMidi, maxMidi]);

  const WHITE_H = 148;
  const BLACK_H = 92;

  const renderKeyState = (midi: number, isBlack: boolean) => {
    const isPressed = activePressedMidis.has(midi);
    const isHeldOrPedaled = sustainedActiveMidis ? sustainedActiveMidis.has(midi) : isPressed;
    const isOverheld = Boolean(overheldMidis?.has(midi));
    const isWrong = wrongMidiFlash.has(midi);
    const isCorrect = correctMidiFlash.has(midi);
    const expected = expectedByMidi.get(midi);
    const sustained = sustainedByMidi.get(midi);
    const lookahead = lookaheadByMidi.get(midi);

    let fill = isBlack ? '#181c26' : '#f8fafc';
    let stroke = isBlack ? '#0b0e14' : '#cbd5e1';

    if (isWrong) {
      fill = '#ef4444';
    } else if (isCorrect) {
      fill = '#22c55e';
    } else if (isPressed) {
      fill = expected ? '#22c55e' : sustained ? '#10b981' : isOverheld ? '#fb923c' : '#f59e0b';
    } else if (expected && effectiveHintAlpha > 0.02) {
      // Base tint stays readable; hint overlay carries exact opacity
      fill = isBlack ? '#1e2536' : '#f1f5f9';
    }

    return {
      fill,
      stroke,
      isPressed,
      isHeldOrPedaled,
      isOverheld,
      isWrong,
      isCorrect,
      expected,
      sustained,
      lookahead,
    };
  };

  return (
    <div className="keyboard-container">
      {outOfRangeNotes.length > 0 && (
        <div className="out-of-range-banner">
          Note outside keyboard range:{' '}
          {outOfRangeNotes.map((n) => n.pitchName).join(', ')} — use your QX61 Octave +/- or widen key range.
        </div>
      )}

      <svg
        viewBox={`0 0 ${totalWidth} ${WHITE_H + 8}`}
        className="piano-svg"
        preserveAspectRatio="xMidYMid meet"
        onMouseLeave={() => {
          // Release any mouse-held note safely if needed
        }}
      >
        {/* White Keys */}
        {whiteKeys.map((k) => {
          const st = renderKeyState(k.midi, false);
          const isC = k.midi % 12 === 0;
          const isMiddleC = k.midi === 60;
          const hintColor = st.expected ? getNoteColor(st.expected, colorMode) : undefined;
          const lookColor = st.lookahead ? getNoteColor(st.lookahead, colorMode) : undefined;

          return (
            <g
              key={k.midi}
              className="piano-key"
              onMouseDown={(e) => {
                e.preventDefault();
                onVirtualNoteOn(k.midi);
              }}
              onMouseUp={() => onVirtualNoteOff(k.midi)}
              onMouseLeave={(e) => {
                if (e.buttons === 1) onVirtualNoteOff(k.midi);
              }}
            >
              <rect
                x={k.x + 0.5}
                y={2}
                width={k.w - 1}
                height={WHITE_H}
                rx={3}
                ry={3}
                fill={st.fill}
                stroke={st.stroke}
                strokeWidth={1}
              />

              {/* Expected note hint overlay */}
              {st.expected && !st.isPressed && !st.isWrong && !st.isCorrect && effectiveHintAlpha > 0.02 && (
                <>
                  <rect
                    x={k.x + 2}
                    y={4}
                    width={k.w - 4}
                    height={WHITE_H - 4}
                    rx={2.5}
                    fill={hintColor}
                    fillOpacity={0.34 * effectiveHintAlpha}
                  />
                  <rect
                    x={k.x + 2}
                    y={WHITE_H - 22}
                    width={k.w - 4}
                    height={20}
                    rx={2.5}
                    fill={hintColor}
                    fillOpacity={0.95 * effectiveHintAlpha}
                  />
                </>
              )}

              {/* Sustained note "Keep Holding" indicator (emerald when held/pedaled, amber dashed if released early) */}
              {st.sustained && !st.expected && !st.isWrong && effectiveHintAlpha > 0.02 && (() => {
                const holdColor = st.isHeldOrPedaled ? '#10b981' : '#f59e0b';
                return (
                  <g opacity={effectiveHintAlpha}>
                    <rect
                      x={k.x + 2}
                      y={4}
                      width={k.w - 4}
                      height={WHITE_H - 4}
                      rx={2.5}
                      fill={holdColor}
                      fillOpacity={st.isHeldOrPedaled ? (st.isPressed ? 0.14 : 0.24) : 0.16}
                      stroke={holdColor}
                      strokeWidth={1.75}
                      strokeDasharray={st.isHeldOrPedaled ? undefined : '4 2.5'}
                    />
                    <rect
                      x={k.x + 2.5}
                      y={WHITE_H - 22}
                      width={k.w - 5}
                      height={19}
                      rx={2.5}
                      fill={holdColor}
                      fillOpacity={st.isHeldOrPedaled ? 0.9 : 0.88}
                    />
                    <text
                      x={k.x + k.w / 2}
                      y={WHITE_H - 12.5}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="7.5"
                      fontWeight="800"
                      letterSpacing="0.03em"
                      fill="#0f172a"
                    >
                      HOLD
                    </text>
                  </g>
                );
              })()}

              {/* Overheld note "Let Up / Lift" indicator when still holding a key past its written duration */}
              {st.isOverheld && !st.expected && !st.sustained && !st.isWrong && (
                <g>
                  <rect
                    x={k.x + 2}
                    y={4}
                    width={k.w - 4}
                    height={WHITE_H - 4}
                    rx={2.5}
                    fill="none"
                    stroke="#c2410c"
                    strokeWidth={1.8}
                    strokeDasharray="3.5 2"
                  />
                  <rect
                    x={k.x + 2.5}
                    y={WHITE_H - 28}
                    width={k.w - 5}
                    height={25}
                    rx={2.5}
                    fill="#ea580c"
                  />
                  <text
                    x={k.x + k.w / 2}
                    y={WHITE_H - 20}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="9"
                    fontWeight="800"
                    fill="#ffffff"
                  >
                    ↑
                  </text>
                  <text
                    x={k.x + k.w / 2}
                    y={WHITE_H - 9.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="7.2"
                    fontWeight="800"
                    letterSpacing="0.03em"
                    fill="#ffffff"
                  >
                    LIFT
                  </text>
                </g>
              )}

              {/* Lookahead subtle indicator with upcoming finger number (shown even on repeated keys) */}
              {st.lookahead && effectiveHintAlpha > 0.02 && (() => {
                const lookFinger =
                  st.lookahead.fingering ?? (showAutoFingering ? st.lookahead.autoFingering : undefined);
                const isRepeat = Boolean(st.expected);
                if (lookFinger) {
                  return (
                    <g opacity={effectiveHintAlpha}>
                      <circle
                        cx={k.x + k.w / 2}
                        cy={WHITE_H - 36}
                        r={8.2}
                        fill={isRepeat ? '#ffffff' : lookColor}
                        fillOpacity={isRepeat ? 0.88 : 0.22}
                        stroke={lookColor}
                        strokeOpacity={isRepeat ? 0.95 : 0.68}
                        strokeWidth={isRepeat ? 1.6 : 1.25}
                      />
                      <text
                        x={k.x + k.w / 2}
                        y={WHITE_H - 35.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="9.5"
                        fontWeight="700"
                        fill="#0f172a"
                        fillOpacity={isRepeat ? 0.95 : 0.82}
                      >
                        {lookFinger}
                      </text>
                    </g>
                  );
                }
                return (
                  <circle
                    cx={k.x + k.w / 2}
                    cy={WHITE_H - 34}
                    r={4.2}
                    fill={isRepeat ? '#ffffff' : lookColor}
                    fillOpacity={(isRepeat ? 0.9 : 0.5) * effectiveHintAlpha}
                    stroke={isRepeat ? lookColor : 'none'}
                    strokeWidth={isRepeat ? 1.5 : 0}
                  />
                );
              })()}

              {/* Middle C dot */}
              {isMiddleC && (
                <circle
                  cx={k.x + k.w / 2}
                  cy={14}
                  r={3}
                  fill="#64748b"
                  opacity={0.7}
                />
              )}

              {/* Fingering or Note Label */}
              {(() => {
                const finger = st.expected
                  ? st.expected.fingering ?? (showAutoFingering ? st.expected.autoFingering : undefined)
                  : undefined;
                if (finger && effectiveHintAlpha > 0.02) {
                  return (
                    <text
                      x={k.x + k.w / 2}
                      y={WHITE_H - 8}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill="#0f172a"
                    >
                      {finger}
                    </text>
                  );
                }
                if (st.sustained && !st.expected && effectiveHintAlpha > 0.02) {
                  return null;
                }
                if (st.isOverheld && !st.expected && !st.sustained) {
                  return null;
                }
                if (showNoteLabels || isC) {
                  return (
                    <text
                      x={k.x + k.w / 2}
                      y={WHITE_H - 8}
                      textAnchor="middle"
                      fontSize={isC ? '10' : '8.5'}
                      fontWeight={isC ? '700' : '500'}
                      fill={
                        st.isPressed || (st.expected && effectiveHintAlpha > 0.5)
                          ? '#0f172a'
                          : '#64748b'
                      }
                    >
                      {midiToPitchName(k.midi)}
                    </text>
                  );
                }
                return null;
              })()}
            </g>
          );
        })}

        {/* Black Keys */}
        {blackKeys.map((k) => {
          const st = renderKeyState(k.midi, true);
          const hintColor = st.expected ? getNoteColor(st.expected, colorMode) : undefined;
          const lookColor = st.lookahead ? getNoteColor(st.lookahead, colorMode) : undefined;

          return (
            <g
              key={k.midi}
              className="piano-key"
              onMouseDown={(e) => {
                e.preventDefault();
                onVirtualNoteOn(k.midi);
              }}
              onMouseUp={() => onVirtualNoteOff(k.midi)}
              onMouseLeave={(e) => {
                if (e.buttons === 1) onVirtualNoteOff(k.midi);
              }}
            >
              <rect
                x={k.x}
                y={2}
                width={k.w}
                height={BLACK_H}
                rx={2.5}
                ry={2.5}
                fill={st.fill}
                stroke={st.stroke}
                strokeWidth={1}
              />

              {/* Expected note hint overlay */}
              {st.expected && !st.isPressed && !st.isWrong && !st.isCorrect && effectiveHintAlpha > 0.02 && (
                <>
                  <rect
                    x={k.x + 1.5}
                    y={3.5}
                    width={k.w - 3}
                    height={BLACK_H - 3}
                    rx={2}
                    fill={hintColor}
                    fillOpacity={0.55 * effectiveHintAlpha}
                  />
                  <rect
                    x={k.x + 1.5}
                    y={BLACK_H - 18}
                    width={k.w - 3}
                    height={16}
                    rx={2}
                    fill={hintColor}
                    fillOpacity={0.98 * effectiveHintAlpha}
                  />
                </>
              )}

              {/* Sustained note "Keep Holding" indicator on black keys */}
              {st.sustained && !st.expected && !st.isWrong && effectiveHintAlpha > 0.02 && (() => {
                const holdColor = st.isHeldOrPedaled ? '#10b981' : '#f59e0b';
                return (
                  <g opacity={effectiveHintAlpha}>
                    <rect
                      x={k.x + 1.5}
                      y={3.5}
                      width={k.w - 3}
                      height={BLACK_H - 3}
                      rx={2}
                      fill={holdColor}
                      fillOpacity={st.isHeldOrPedaled ? (st.isPressed ? 0.18 : 0.34) : 0.24}
                      stroke={holdColor}
                      strokeWidth={1.5}
                      strokeDasharray={st.isHeldOrPedaled ? undefined : '3.5 2'}
                    />
                    <rect
                      x={k.x + 1.5}
                      y={BLACK_H - 16}
                      width={k.w - 3}
                      height={14}
                      rx={2}
                      fill={holdColor}
                      fillOpacity={0.92}
                    />
                    <text
                      x={k.x + k.w / 2}
                      y={BLACK_H - 9}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="6.5"
                      fontWeight="800"
                      fill="#0f172a"
                    >
                      HLD
                    </text>
                  </g>
                );
              })()}

              {/* Overheld note "Let Up / Lift" indicator on black keys */}
              {st.isOverheld && !st.expected && !st.sustained && !st.isWrong && (
                <g>
                  <rect
                    x={k.x + 1.5}
                    y={3.5}
                    width={k.w - 3}
                    height={BLACK_H - 3}
                    rx={2}
                    fill="none"
                    stroke="#fed7aa"
                    strokeWidth={1.5}
                    strokeDasharray="3 2"
                  />
                  <rect
                    x={k.x + 1.5}
                    y={BLACK_H - 21}
                    width={k.w - 3}
                    height={19}
                    rx={2}
                    fill="#ea580c"
                  />
                  <text
                    x={k.x + k.w / 2}
                    y={BLACK_H - 14.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="8"
                    fontWeight="800"
                    fill="#ffffff"
                  >
                    ↑
                  </text>
                  <text
                    x={k.x + k.w / 2}
                    y={BLACK_H - 6.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="6.5"
                    fontWeight="800"
                    fill="#ffffff"
                  >
                    UP
                  </text>
                </g>
              )}

              {/* Lookahead subtle indicator with upcoming finger number (shown even on repeated keys) */}
              {st.lookahead && effectiveHintAlpha > 0.02 && (() => {
                const lookFinger =
                  st.lookahead.fingering ?? (showAutoFingering ? st.lookahead.autoFingering : undefined);
                const isRepeat = Boolean(st.expected);
                if (lookFinger) {
                  return (
                    <g opacity={effectiveHintAlpha}>
                      <circle
                        cx={k.x + k.w / 2}
                        cy={BLACK_H - 28}
                        r={6.6}
                        fill={isRepeat ? '#0f172a' : lookColor}
                        fillOpacity={isRepeat ? 0.85 : 0.28}
                        stroke={lookColor}
                        strokeOpacity={isRepeat ? 0.98 : 0.78}
                        strokeWidth={isRepeat ? 1.4 : 1.15}
                      />
                      <text
                        x={k.x + k.w / 2}
                        y={BLACK_H - 27.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="8.5"
                        fontWeight="700"
                        fill="#f8fafc"
                        fillOpacity={0.95}
                      >
                        {lookFinger}
                      </text>
                    </g>
                  );
                }
                return (
                  <circle
                    cx={k.x + k.w / 2}
                    cy={BLACK_H - 27}
                    r={3.5}
                    fill={isRepeat ? '#0f172a' : lookColor}
                    fillOpacity={(isRepeat ? 0.9 : 0.65) * effectiveHintAlpha}
                    stroke={isRepeat ? lookColor : 'none'}
                    strokeWidth={isRepeat ? 1.3 : 0}
                  />
                );
              })()}

              {/* Key-signature default accidental marker near top of black key (e.g. ♭ or ♯) */}
              {keyAlteredPitchClasses.has(((k.midi % 12) + 12) % 12) && (
                <text
                  x={k.x + k.w / 2}
                  y={16}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fill="#fbbf24"
                  opacity={0.85}
                >
                  {keySignature?.accidentalSymbol}
                </text>
              )}

              {(() => {
                const finger = st.expected
                  ? st.expected.fingering ?? (showAutoFingering ? st.expected.autoFingering : undefined)
                  : undefined;
                if (!finger || effectiveHintAlpha <= 0.02) return null;
                return (
                  <text
                    x={k.x + k.w / 2}
                    y={BLACK_H - 6}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill="#0f172a"
                  >
                    {finger}
                  </text>
                );
              })()}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
