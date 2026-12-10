import React, { useEffect, useRef, useState } from 'react';
import { Volume2, X } from 'lucide-react';
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import { ChordBreakdown, ChordSpan, describeChordSpan } from '../engine/chordAnalyzer';
import { formatIntervalLeapLabel } from '../engine/flashDrillEngine';
import {
  BeatXAnchor,
  buildSystemRollBars,
  computeConstantPieceRollLayout,
  computeTargetPianoRollHeightSvg,
  indexMeasuresByNumber,
  interpolateBeatToX,
  isBlackKeyMidi,
  MeasureRollGeometry,
  PianoRollBar,
  systemBeatToX,
} from '../engine/pianoRollLayout';
import { RecurringPattern } from '../engine/structureAnalyzer';
import { audioEngine } from '../engine/audioEngine';
import {
  ColorMode,
  Hand,
  HandFilter,
  MeasureInfo,
  NoteEvent,
  SheetHoldStatus,
  SheetNoteMark,
  SheetNoteStatus,
  SheetPhantomNote,
} from '../types/music';

const SCORE_RH_FINGER_COLOR = '#0284c7'; // Crisp sky-blue on white paper (matches RH)
const SCORE_LH_FINGER_COLOR = '#7c3aed'; // Crisp violet on white paper (matches LH)
const PR_RH_BADGE_COLOR = '#0369a1';
const PR_LH_BADGE_COLOR = '#6d28d9';
const PLACEMENT_ABOVE = 0; // OSMD PlacementEnum.Above

const NOTE_STATUS_COLORS: Record<SheetNoteStatus, string> = {
  correct: '#16a34a', // Crisp emerald green (played cleanly)
  warn: '#d97706', // Warm amber (early / late)
  wrong: '#dc2626', // Crimson red (misplayed / missed)
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const SHARP_ORDER_LETTERS = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER_LETTERS = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F
const LETTER_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

// Pitch class -> [letterIndex (0=C..6=B), alter (-1, 0, +1)]
const SHARP_SPELLING: Array<[number, number]> = [
  [0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0],
  [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0],
];
const FLAT_SPELLING: Array<[number, number]> = [
  [0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0],
  [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0],
];

/**
 * Converts a played MIDI pitch into exact staff line coordinate (0 = top line, 4 = bottom line),
 * key-signature-aware accidental symbol ('♯', '♭', '♮', or ''), and short readable pitch label.
 */
function midiToStaffDisplay(
  midi: number,
  keyFifths: number,
  clef: 'treble' | 'bass',
): { line: number; accidental: string; label: string } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const [letterIdx, alter] = keyFifths < 0 ? FLAT_SPELLING[pc] : SHARP_SPELLING[pc];

  // Key signature default alteration for this diatonic letter
  let keyAlter = 0;
  if (keyFifths > 0) {
    for (let i = 0; i < Math.min(7, keyFifths); i++) {
      if (SHARP_ORDER_LETTERS[i] === letterIdx) keyAlter = 1;
    }
  } else if (keyFifths < 0) {
    for (let i = 0; i < Math.min(7, -keyFifths); i++) {
      if (FLAT_ORDER_LETTERS[i] === letterIdx) keyAlter = -1;
    }
  }

  let accidental = '';
  if (alter !== keyAlter) {
    accidental = alter === 1 ? '♯' : alter === -1 ? '♭' : '♮';
  }

  const diatonic = octave * 7 + letterIdx;
  const topLineDiatonic = clef === 'bass' ? 26 : 38; // A3=26 (bass), F5=38 (treble)
  const line = (topLineDiatonic - diatonic) / 2;

  const accText = alter === 1 ? '♯' : alter === -1 ? '♭' : accidental === '♮' ? '♮' : '';
  const label = `${LETTER_NAMES[letterIdx]}${accText}`;
  return { line, accidental, label };
}

interface SheetMusicViewerProps {
  xmlText: string;
  startMeasure: number;
  endMeasure: number;
  focusLoopOnly: boolean;
  showScoreFingerings: boolean;
  showAutoFingering: boolean;
  showChordHints: boolean;
  showRomanNumerals: boolean;
  lookAheadMode: boolean;
  showIntervalTags?: boolean;
  showPianoRoll: boolean;
  scoreNotes: NoteEvent[];
  scoreMeasures: MeasureInfo[];
  colorMode: ColorMode;
  pressedMidis?: Set<number>;
  chordSpans: ChordSpan[];
  highlightedPattern?: RecurringPattern | null;
  handFilter: HandFilter;
  keyFifths: number;
  noteMarks: SheetNoteMark[];
  phantomNotes: SheetPhantomNote[];
  zoom: number;
  cursorMeasureNumber: number | null;
  cursorBeatInMeasure: number;
  isPlaying: boolean;
  /** Called when the user clicks any note/beat on the rendered sheet music */
  onSeekToPosition?: (measureNumber: number, beatInMeasure: number) => void;
}

interface RenderedPianoRollSystem {
  svg: SVGSVGElement;
  measureNumbers: Set<number>;
  measures: MeasureRollGeometry[];
  rollTopY: number;
  rollBottomY: number;
  gridLeftX: number;
  systemRightX: number;
  playheadLine: SVGLineElement;
}

interface ClickableNoteTarget {
  svg: SVGSVGElement;
  measureNumber: number;
  beatInMeasure: number;
  cx: number;
  topY: number;
  bottomY: number;
}

/**
 * Indexes the exact SVG bounding coordinates of every rendered note/beat column
 * across all visible measures so clicking anywhere on a note snaps the play marker there.
 */
function collectClickableNoteTargets(
  osmd: OpenSheetMusicDisplay,
  visibleRange?: { start: number; end: number } | null,
): ClickableNoteTarget[] {
  const targets: ClickableNoteTarget[] = [];
  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        getVFStave?: () => {
          getYForLine?: (line: number) => number;
          getNoteStartX?: () => number;
          getNoteEndX?: () => number;
        };
        staffEntries?: Array<{
          relInMeasureTimestamp?: { RealValue?: number };
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return targets;

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow) || measureRow.length === 0) continue;
    const firstValid = measureRow.find((m) => m && typeof m.MeasureNumber === 'number');
    if (!firstValid || typeof firstValid.MeasureNumber !== 'number') continue;
    const mNum = firstValid.MeasureNumber;
    if (visibleRange && (mNum < visibleRange.start || mNum > visibleRange.end)) continue;

    // Determine the full grand-staff vertical band for this measure row
    let rowTopY = Infinity;
    let rowBottomY = -Infinity;
    for (const gm of measureRow) {
      const st = gm?.getVFStave?.();
      if (!st) continue;
      const y0 = st.getYForLine?.(0);
      const y4 = st.getYForLine?.(4);
      if (typeof y0 === 'number' && y0 > 0) rowTopY = Math.min(rowTopY, y0);
      if (typeof y4 === 'number' && y4 > 0) rowBottomY = Math.max(rowBottomY, y4);
    }
    if (!Number.isFinite(rowTopY) || !Number.isFinite(rowBottomY)) continue;

    // Deduplicate columns by beatKey within each measure (combining RH + LH at the same beat)
    const beatCols = new Map<number, { svg: SVGSVGElement; beat: number; xs: number[] }>();
    for (const gm of measureRow) {
      if (!gm?.staffEntries) continue;
      for (const se of gm.staffEntries) {
        const beat = Math.max(0, (se.relInMeasureTimestamp?.RealValue ?? 0) * 4);
        const beatKey = Math.round(beat * 24);
        if (!se.graphicalVoiceEntries) continue;
        for (const gve of se.graphicalVoiceEntries) {
          const el =
            gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
          if (!el?.ownerSVGElement) continue;
          try {
            const bb = (el as SVGGraphicsElement).getBBox();
            if (bb.width <= 0) continue;
            const cx = bb.x + bb.width / 2;
            const existing = beatCols.get(beatKey);
            if (existing) {
              existing.xs.push(cx);
            } else {
              beatCols.set(beatKey, { svg: el.ownerSVGElement, beat, xs: [cx] });
            }
          } catch {
            // ignore detached
          }
        }
      }
    }

    for (const col of beatCols.values()) {
      const avgX = col.xs.reduce((a, b) => a + b, 0) / col.xs.length;
      targets.push({
        svg: col.svg,
        measureNumber: mNum,
        beatInMeasure: col.beat,
        cx: avgX,
        topY: rowTopY,
        bottomY: rowBottomY,
      });
    }
  }

  return targets;
}

function styleFingerSvgNode(node: SVGElement | null | undefined, color: string): void {
  if (!node) return;
  if (node.tagName.toLowerCase() === 'text') {
    node.setAttribute('fill', color);
    node.setAttribute('stroke', 'none');
    node.style.fontWeight = '700';
  }
  const textNodes = node.querySelectorAll('text');
  textNodes.forEach((txt) => {
    txt.setAttribute('fill', color);
    txt.setAttribute('stroke', 'none');
    txt.style.fontWeight = '700';
  });
}

/**
 * Colors OSMD-engraved fingering digits ('1'..'5') by hand (RH sky-blue, LH violet)
 * using OSMD's own MeasureList staff mapping and FingeringEntries SVG nodes.
 */
function colorizeSheetFingerings(osmd: OpenSheetMusicDisplay, handFilter: HandFilter): void {
  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        staffEntries?: Array<{
          FingeringEntries?: Array<{
            SVGNode?: SVGElement | null;
            Label?: { colorDefault?: string };
          }>;
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return;

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow)) continue;
    const totalStaves = measureRow.length;
    for (let staffIdx = 0; staffIdx < totalStaves; staffIdx++) {
      const isRh =
        handFilter === 'RH'
          ? true
          : handFilter === 'LH'
            ? false
            : totalStaves <= 1
              ? true
              : staffIdx < Math.ceil(totalStaves / 2);
      const color = isRh ? SCORE_RH_FINGER_COLOR : SCORE_LH_FINGER_COLOR;
      const gMeasure = measureRow[staffIdx];
      if (!gMeasure?.staffEntries) continue;

      for (const se of gMeasure.staffEntries) {
        // Primary path: OSMD's SkyLine-stacked above-staff FingeringEntries (GraphicalLabel)
        if (Array.isArray(se?.FingeringEntries)) {
          for (const fe of se.FingeringEntries) {
            if (fe?.Label) {
              fe.Label.colorDefault = color;
            }
            styleFingerSvgNode(fe?.SVGNode, color);
          }
        }

        // Secondary path: any VexFlow note-level fingering modifiers (e.g. grace notes)
        if (!se?.graphicalVoiceEntries) continue;
        for (const gve of se.graphicalVoiceEntries) {
          const noteEl =
            gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
          if (!noteEl) continue;

          const textNodes = noteEl.querySelectorAll('text');
          textNodes.forEach((txt) => {
            const val = txt.textContent?.trim() ?? '';
            if (/^[1-5]$/.test(val)) {
              txt.setAttribute('fill', color);
              txt.setAttribute('stroke', 'none');
              txt.style.fontWeight = '700';
            }
          });
        }
      }
    }
  }
}

function colorizeNoteheadGroup(headEl: Element, color: string, marked: boolean): void {
  const paths = headEl.querySelectorAll('path');
  paths.forEach((p) => {
    p.setAttribute('fill', color);
    p.setAttribute('stroke', color);
  });
  if (marked) {
    headEl.setAttribute('data-clavier-mark', '1');
  } else {
    headEl.removeAttribute('data-clavier-mark');
  }
}

/**
 * Live zero-flicker SVG overlay on OSMD's rendered sheet music:
 * 1. Colors individual noteheads by accuracy (green = clean, amber = timing, red = misplayed/missed).
 * 2. Draws crimson ghost/phantom noteheads (with ledger lines, key-aware accidentals, and pitch labels)
 *    right onto the staff showing what pitch was actually played instead.
 */
function applyNoteFeedbackOverlay(
  osmd: OpenSheetMusicDisplay,
  container: HTMLDivElement | null,
  noteMarks: SheetNoteMark[],
  phantomNotes: SheetPhantomNote[],
  handFilter: HandFilter,
  keyFifths: number,
): void {
  if (!container) return;

  // Remove any previous phantom note layers
  container.querySelectorAll('.clavier-phantom-layer').forEach((el) => el.remove());

  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        parentSourceMeasure?: { Duration?: { RealValue?: number } };
        getVFStave?: () => {
          getYForLine?: (line: number) => number;
          getNoteStartX?: () => number;
          getNoteEndX?: () => number;
        };
        staffEntries?: Array<{
          relInMeasureTimestamp?: { RealValue?: number };
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
            notes?: Array<{
              vfnote?: [
                {
                  getSVGElement?: () => SVGElement | null;
                  attrs?: { el?: SVGElement | null };
                },
                number,
              ];
              clef?: { clefType?: number; ClefType?: number };
              Clef?: () => { clefType?: number; ClefType?: number } | undefined;
              sourceNote?: {
                Pitch?: { getHalfTone?: () => number };
                NoteTie?: {
                  StartNote?: {
                    SourceMeasure?: { MeasureNumber?: number };
                    VoiceEntry?: { Timestamp?: { RealValue?: number } };
                  };
                };
              };
            }>;
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return;

  // Build fast lookup for notehead marks and hold-duration indicators by `${measureNum}:${beatKey}:${midi}`
  const markMap = new Map<string, SheetNoteStatus>();
  const holdMap = new Map<string, SheetHoldStatus>();
  for (const m of noteMarks) {
    const beatKey = Math.round(m.beatInMeasure * 24);
    const key = `${m.measureNumber}:${beatKey}:${m.midi}`;
    const existing = markMap.get(key);
    // Prioritize wrong > warn > correct if multiple updates touch the same note
    if (!existing || m.status === 'wrong' || (m.status === 'warn' && existing === 'correct')) {
      markMap.set(key, m.status);
    }
    if (m.hold) {
      holdMap.set(key, m.hold);
    }
  }

  interface PendingHoldBadge {
    svg: SVGSVGElement;
    cx: number;
    bottomY: number;
    hold: SheetHoldStatus;
  }
  const pendingHoldBadges: PendingHoldBadge[] = [];

  interface MeasureStaffAnchor {
    svg: SVGSVGElement;
    vfStave: {
      getYForLine?: (line: number) => number;
      getNoteStartX?: () => number;
      getNoteEndX?: () => number;
    };
    clef: 'treble' | 'bass';
    durationBeats: number;
  }

  const staffAnchorMap = new Map<string, MeasureStaffAnchor>(); // `${mNum}:${hand}`
  const beatXMap = new Map<string, number>(); // `${mNum}:${beatKey}` -> SVG X center
  const occupiedSpots: Array<{ mNum: number; hand: Hand; cx: number; cy: number }> = [];
  // Propagate accuracy coloring from tied start notes to all their tied continuation noteheads
  const tiedStartStatus = new Map<object, SheetNoteStatus>();

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow)) continue;
    const totalStaves = measureRow.length;

    for (let staffIdx = 0; staffIdx < totalStaves; staffIdx++) {
      const gMeasure = measureRow[staffIdx];
      if (!gMeasure) continue;
      const mNum = gMeasure.MeasureNumber;
      if (typeof mNum !== 'number') continue;

      const isRh =
        handFilter === 'RH'
          ? true
          : handFilter === 'LH'
            ? false
            : totalStaves <= 1
              ? true
              : staffIdx < Math.ceil(totalStaves / 2);
      const staffHand: Hand = isRh ? 'RH' : 'LH';
      const vfStave = gMeasure.getVFStave?.();
      const durationBeats = Math.max(0.5, (gMeasure.parentSourceMeasure?.Duration?.RealValue ?? 1) * 4);

      let detectedClef: 'treble' | 'bass' = isRh ? 'treble' : 'bass';
      let measureSvg: SVGSVGElement | null = null;

      if (gMeasure.staffEntries) {
        for (const se of gMeasure.staffEntries) {
          const beatInMeasure = (se.relInMeasureTimestamp?.RealValue ?? 0) * 4;
          const beatKey = Math.round(beatInMeasure * 24);
          if (!se.graphicalVoiceEntries) continue;

          for (const gve of se.graphicalVoiceEntries) {
            const gveEl =
              gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
            if (gveEl && !measureSvg && gveEl.ownerSVGElement) {
              measureSvg = gveEl.ownerSVGElement;
            }
            if (!gve.notes) continue;

            for (const gNote of gve.notes) {
              const clefObj = gNote.Clef?.() ?? gNote.clef;
              const cType = clefObj?.ClefType ?? clefObj?.clefType;
              if (cType === 1) detectedClef = 'bass';
              else if (cType === 0) detectedClef = 'treble';

              const halfTone = gNote.sourceNote?.Pitch?.getHalfTone?.();
              if (typeof halfTone !== 'number') continue;
              const midi = halfTone + 12;

              const vfTuple = gNote.vfnote;
              const noteSvg =
                vfTuple?.[0]?.getSVGElement?.() ?? vfTuple?.[0]?.attrs?.el ?? gveEl;
              const keyIndex = vfTuple?.[1] ?? 0;
              if (!noteSvg) continue;
              if (!measureSvg && noteSvg.ownerSVGElement) {
                measureSvg = noteSvg.ownerSVGElement;
              }

              const headNodes = noteSvg.querySelectorAll('.vf-notehead');
              const headEl = headNodes[keyIndex] ?? headNodes[0];
              if (!headEl) continue;

              // Record beat X coordinate and occupied notehead position for phantom & hold placement
              let headCx: number | null = null;
              let headBottomY: number | null = null;
              try {
                const bbox = (headEl as SVGGraphicsElement).getBBox();
                if (bbox.width > 0) {
                  headCx = bbox.x + bbox.width / 2;
                  headBottomY = bbox.y + bbox.height;
                  const cy = bbox.y + bbox.height / 2;
                  if (!beatXMap.has(`${mNum}:${beatKey}`)) {
                    beatXMap.set(`${mNum}:${beatKey}`, headCx);
                  }
                  occupiedSpots.push({ mNum, hand: staffHand, cx: headCx, cy });
                }
              } catch {
                // Ignore if element is temporarily detached
              }

              // Match accuracy status (with +-1 beatKey tolerance for triplet float rounding)
              let status =
                markMap.get(`${mNum}:${beatKey}:${midi}`) ??
                markMap.get(`${mNum}:${beatKey - 1}:${midi}`) ??
                markMap.get(`${mNum}:${beatKey + 1}:${midi}`);

              const tieStart = gNote.sourceNote?.NoteTie?.StartNote;
              if (status && tieStart) {
                tiedStartStatus.set(tieStart, status);
              } else if (!status && tieStart && tieStart !== gNote.sourceNote) {
                // Tied continuation notehead inherits the accuracy color of its tied onset note
                status = tiedStartStatus.get(tieStart);
                if (!status) {
                  const startM = tieStart.SourceMeasure?.MeasureNumber;
                  const startBeat = tieStart.VoiceEntry?.Timestamp?.RealValue;
                  if (typeof startM === 'number' && typeof startBeat === 'number') {
                    const startBeatKey = Math.round(startBeat * 4 * 24);
                    status =
                      markMap.get(`${startM}:${startBeatKey}:${midi}`) ??
                      markMap.get(`${startM}:${startBeatKey - 1}:${midi}`) ??
                      markMap.get(`${startM}:${startBeatKey + 1}:${midi}`);
                  }
                }
              }

              if (status) {
                colorizeNoteheadGroup(headEl, NOTE_STATUS_COLORS[status], true);
              } else if (headEl.getAttribute('data-clavier-mark') === '1') {
                colorizeNoteheadGroup(headEl, '#000000', false);
              }

              // Queue hold/duration badge ('short' = cut early, 'long' = held too long)
              const holdStatus =
                holdMap.get(`${mNum}:${beatKey}:${midi}`) ??
                holdMap.get(`${mNum}:${beatKey - 1}:${midi}`) ??
                holdMap.get(`${mNum}:${beatKey + 1}:${midi}`);
              const targetSvg = noteSvg.ownerSVGElement ?? measureSvg;
              if (holdStatus && targetSvg && headCx !== null && headBottomY !== null) {
                pendingHoldBadges.push({
                  svg: targetSvg,
                  cx: headCx,
                  bottomY: headBottomY,
                  hold: holdStatus,
                });
              }
            }
          }
        }
      }

      const fallbackSvg = measureSvg ?? (container.querySelector('svg') as SVGSVGElement | null);
      if (vfStave && fallbackSvg && !staffAnchorMap.has(`${mNum}:${staffHand}`)) {
        staffAnchorMap.set(`${mNum}:${staffHand}`, {
          svg: fallbackSvg,
          vfStave,
          clef: detectedClef,
          durationBeats,
        });
      }
    }
  }

  if (phantomNotes.length === 0 && pendingHoldBadges.length === 0) return;

  // Group overlay rendering layers by target SVG element
  const layerBySvg = new Map<SVGSVGElement, SVGGElement>();
  const getLayer = (svg: SVGSVGElement): SVGGElement => {
    let g = layerBySvg.get(svg);
    if (!g) {
      g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'clavier-phantom-layer');
      g.setAttribute('pointer-events', 'none');
      svg.appendChild(g);
      layerBySvg.set(svg, g);
    }
    return g;
  };

  // Draw hold/duration badges under notes that were cut short (━━| short) or held too long (━━━▶ long)
  const placedHoldCoords: Array<{ cx: number; y: number }> = [];
  for (const hb of pendingHoldBadges) {
    let y = hb.bottomY + 6.5;
    // Gently stagger vertically if multiple notes in a chord carry hold badges
    while (
      placedHoldCoords.some((p) => Math.abs(p.cx - hb.cx) < 16 && Math.abs(p.y - y) < 13)
    ) {
      y += 13;
    }
    placedHoldCoords.push({ cx: hb.cx, y });

    const layer = getLayer(hb.svg);
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'clavier-hold-mark');

    if (hb.hold === 'short') {
      // Amber shortened bar with crisp vertical cut-off tick: ━━| + "short"
      const bar = document.createElementNS(SVG_NS, 'line');
      bar.setAttribute('x1', String(hb.cx - 5.5));
      bar.setAttribute('x2', String(hb.cx + 3.5));
      bar.setAttribute('y1', String(y));
      bar.setAttribute('y2', String(y));
      bar.setAttribute('stroke', '#d97706');
      bar.setAttribute('stroke-width', '2');
      bar.setAttribute('stroke-linecap', 'round');
      g.appendChild(bar);

      const cut = document.createElementNS(SVG_NS, 'line');
      cut.setAttribute('x1', String(hb.cx + 3.5));
      cut.setAttribute('x2', String(hb.cx + 3.5));
      cut.setAttribute('y1', String(y - 3.5));
      cut.setAttribute('y2', String(y + 3.5));
      cut.setAttribute('stroke', '#d97706');
      cut.setAttribute('stroke-width', '2');
      cut.setAttribute('stroke-linecap', 'round');
      g.appendChild(cut);

      const lbl = document.createElementNS(SVG_NS, 'text');
      lbl.setAttribute('x', String(hb.cx));
      lbl.setAttribute('y', String(y + 9));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('font-size', '7.5');
      lbl.setAttribute('font-weight', '700');
      lbl.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
      lbl.setAttribute('fill', '#b45309');
      lbl.textContent = 'short';
      g.appendChild(lbl);
    } else {
      // Orange extended tail arrow: ━━━▶ + "long"
      const tail = document.createElementNS(SVG_NS, 'line');
      tail.setAttribute('x1', String(hb.cx - 4.5));
      tail.setAttribute('x2', String(hb.cx + 10.5));
      tail.setAttribute('y1', String(y));
      tail.setAttribute('y2', String(y));
      tail.setAttribute('stroke', '#ea580c');
      tail.setAttribute('stroke-width', '2');
      tail.setAttribute('stroke-linecap', 'round');
      g.appendChild(tail);

      const arrow = document.createElementNS(SVG_NS, 'polygon');
      arrow.setAttribute(
        'points',
        `${hb.cx + 9.5},${y - 3.2} ${hb.cx + 14.5},${y} ${hb.cx + 9.5},${y + 3.2}`,
      );
      arrow.setAttribute('fill', '#ea580c');
      g.appendChild(arrow);

      const lbl = document.createElementNS(SVG_NS, 'text');
      lbl.setAttribute('x', String(hb.cx + 4));
      lbl.setAttribute('y', String(y + 9));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('font-size', '7.5');
      lbl.setAttribute('font-weight', '700');
      lbl.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
      lbl.setAttribute('fill', '#c2410c');
      lbl.textContent = 'long';
      g.appendChild(lbl);
    }

    layer.appendChild(g);
  }

  for (const ph of phantomNotes) {
    const targetHand: Hand = handFilter !== 'both' ? handFilter : ph.hand;
    const anchor =
      staffAnchorMap.get(`${ph.measureNumber}:${targetHand}`) ??
      staffAnchorMap.get(`${ph.measureNumber}:${targetHand === 'RH' ? 'LH' : 'RH'}`);
    if (!anchor || !anchor.vfStave.getYForLine) continue;

    const beatKey = Math.round(ph.beatInMeasure * 24);
    let cx =
      beatXMap.get(`${ph.measureNumber}:${beatKey}`) ??
      beatXMap.get(`${ph.measureNumber}:${beatKey - 1}`) ??
      beatXMap.get(`${ph.measureNumber}:${beatKey + 1}`);

    if (typeof cx !== 'number') {
      const startX = anchor.vfStave.getNoteStartX?.() ?? 0;
      const endX = anchor.vfStave.getNoteEndX?.() ?? startX + 80;
      const frac = Math.min(0.95, Math.max(0.05, ph.beatInMeasure / anchor.durationBeats));
      cx = startX + frac * Math.max(20, endX - startX);
    }

    const { line, accidental, label } = midiToStaffDisplay(ph.playedMidi, keyFifths, anchor.clef);
    const cy = anchor.vfStave.getYForLine(line);
    if (!Number.isFinite(cy)) continue;

    // Nudge slightly right if directly colliding with an engraved notehead or another phantom
    let drawX = cx;
    const collides = occupiedSpots.some(
      (s) =>
        s.mNum === ph.measureNumber &&
        s.hand === targetHand &&
        Math.abs(s.cx - drawX) < 9 &&
        Math.abs(s.cy - cy) < 6,
    );
    if (collides) {
      drawX += 13;
    }
    occupiedSpots.push({ mNum: ph.measureNumber, hand: targetHand, cx: drawX, cy });

    const layer = getLayer(anchor.svg);
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'clavier-phantom-note');

    // Draw crimson ledger lines if phantom note sits outside the 5 staff lines
    if (line <= -1) {
      for (let L = -1; L >= Math.ceil(line); L--) {
        const ly = anchor.vfStave.getYForLine(L);
        const ledger = document.createElementNS(SVG_NS, 'line');
        ledger.setAttribute('x1', String(drawX - 8.5));
        ledger.setAttribute('x2', String(drawX + 8.5));
        ledger.setAttribute('y1', String(ly));
        ledger.setAttribute('y2', String(ly));
        ledger.setAttribute('stroke', '#ef4444');
        ledger.setAttribute('stroke-width', '1.25');
        ledger.setAttribute('stroke-opacity', '0.78');
        group.appendChild(ledger);
      }
    } else if (line >= 5) {
      for (let L = 5; L <= Math.floor(line); L++) {
        const ly = anchor.vfStave.getYForLine(L);
        const ledger = document.createElementNS(SVG_NS, 'line');
        ledger.setAttribute('x1', String(drawX - 8.5));
        ledger.setAttribute('x2', String(drawX + 8.5));
        ledger.setAttribute('y1', String(ly));
        ledger.setAttribute('y2', String(ly));
        ledger.setAttribute('stroke', '#ef4444');
        ledger.setAttribute('stroke-width', '1.25');
        ledger.setAttribute('stroke-opacity', '0.78');
        group.appendChild(ledger);
      }
    }

    // Key-signature-aware accidental symbol (♯, ♭, or ♮) to the left of the phantom notehead
    if (accidental) {
      const accEl = document.createElementNS(SVG_NS, 'text');
      accEl.setAttribute('x', String(drawX - 10.5));
      accEl.setAttribute('y', String(cy + 4));
      accEl.setAttribute('text-anchor', 'middle');
      accEl.setAttribute('font-size', '12');
      accEl.setAttribute('font-weight', '700');
      accEl.setAttribute('fill', '#dc2626');
      accEl.textContent = accidental;
      group.appendChild(accEl);
    }

    // Translucent dashed crimson phantom notehead
    const head = document.createElementNS(SVG_NS, 'ellipse');
    head.setAttribute('cx', String(drawX));
    head.setAttribute('cy', String(cy));
    head.setAttribute('rx', '5.6');
    head.setAttribute('ry', '3.9');
    head.setAttribute('transform', `rotate(-20 ${drawX} ${cy})`);
    head.setAttribute('fill', '#ef4444');
    head.setAttribute('fill-opacity', '0.3');
    head.setAttribute('stroke', '#dc2626');
    head.setAttribute('stroke-width', '1.65');
    head.setAttribute('stroke-dasharray', '2.4 1.4');
    group.appendChild(head);

    // Subtle tiny pitch tag (e.g. "F♮" or "G♯") tucked to the right of the phantom note
    const tag = document.createElementNS(SVG_NS, 'text');
    tag.setAttribute('x', String(drawX + 8));
    tag.setAttribute('y', String(cy + 3));
    tag.setAttribute('font-size', '8.5');
    tag.setAttribute('font-weight', '700');
    tag.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
    tag.setAttribute('fill', '#dc2626');
    tag.setAttribute('fill-opacity', '0.9');
    tag.textContent = label;
    group.appendChild(tag);

    layer.appendChild(group);
  }
}

/**
 * Resolves overlapping OSMD-engraved text labels (e.g. stacked tempo/expression/dynamics
 * markings that share the same beat) by gently separating colliding SVG `<text>` boxes.
 */
function resolveOsmdTextOverlaps(container: HTMLDivElement | null): void {
  if (!container) return;
  const svgs = Array.from(container.querySelectorAll('svg')) as SVGSVGElement[];

  for (const svg of svgs) {
    const textEls = Array.from(svg.querySelectorAll('text')).filter((el) => {
      if (
        el.closest('.clavier-chord-layer') ||
        el.closest('.clavier-phantom-layer') ||
        el.closest('.clavier-pianoroll-layer')
      ) {
        return false;
      }
      const txt = (el.textContent ?? '').trim();
      if (txt.length < 2) return false;
      // Don't touch single-digit fingerings or short measure numbers
      if (/^[1-5]$/.test(txt)) return false;
      return true;
    });

    const placed: Array<{ el: SVGTextElement; x1: number; y1: number; x2: number; y2: number }> = [];

    for (const el of textEls) {
      let bb: DOMRect;
      try {
        bb = el.getBBox();
      } catch {
        continue;
      }
      if (bb.width <= 0 || bb.height <= 0) continue;

      let x1 = bb.x;
      let y1 = bb.y;
      let x2 = bb.x + bb.width;
      let y2 = bb.y + bb.height;

      // Check if this label significantly collides with an already-placed text label
      let totalDy = 0;
      for (let guard = 0; guard < 4; guard++) {
        const blocker = placed.find((p) => {
          const overlapX = Math.min(x2, p.x2) - Math.max(x1, p.x1);
          const overlapY = Math.min(y2, p.y2) - Math.max(y1, p.y1);
          return overlapX > 3 && overlapY > 3;
        });
        if (!blocker) break;

        // Nudge cleanly below the blocking text (or above if near the very top margin)
        const moveDown = blocker.y2 - y1 + 2.5;
        const moveUp = blocker.y1 - y2 - 2.5;
        const dy = y1 + moveUp >= 4 && y1 < 65 ? moveUp : moveDown;

        y1 += dy;
        y2 += dy;
        totalDy += dy;
      }

      if (Math.abs(totalDy) > 0.5) {
        const origYAttr = el.getAttribute('y');
        if (origYAttr !== null && Number.isFinite(parseFloat(origYAttr))) {
          el.setAttribute('y', (parseFloat(origYAttr) + totalDy).toFixed(1));
        } else {
          const prevTf = el.getAttribute('transform') ?? '';
          el.setAttribute('transform', `${prevTf} translate(0, ${totalDy.toFixed(1)})`.trim());
        }
      }

      placed.push({ el, x1, y1, x2, y2 });
    }
  }
}

/**
 * Draws clean arched harmonic chord hints (e.g. "C maj", "D min7/C", "G7/B") above the
 * top staff spanning each detected chord window, automatically clearing stems, fingerings,
 * and OSMD tempo/expression markings.
 * Runs in its own SVG layer so toggling Chords is instant with zero OSMD re-engraving.
 */
function applyChordHintsOverlay(
  osmd: OpenSheetMusicDisplay,
  container: HTMLDivElement | null,
  chordSpans: ChordSpan[],
  showChordHints: boolean,
  showRomanNumerals: boolean,
  visibleRange?: { start: number; end: number } | null,
): void {
  if (!container) return;

  // Restore any OSMD tempo/expression labels previously lifted to clear a chord arch
  container.querySelectorAll<SVGTextElement>('[data-clavier-chord-nudged="1"]').forEach((el) => {
    const origY = el.getAttribute('data-clavier-orig-y');
    if (origY !== null) {
      el.setAttribute('y', origY);
    }
    el.removeAttribute('data-clavier-chord-nudged');
    el.removeAttribute('data-clavier-orig-y');
  });

  container.querySelectorAll('.clavier-chord-layer').forEach((el) => el.remove());
  if (!showChordHints || chordSpans.length === 0) return;

  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        parentSourceMeasure?: { Duration?: { RealValue?: number } };
        getVFStave?: () => {
          getYForLine?: (line: number) => number;
          getNoteStartX?: () => number;
          getNoteEndX?: () => number;
        };
        staffEntries?: Array<{
          relInMeasureTimestamp?: { RealValue?: number };
          FingeringEntries?: Array<{ SVGNode?: SVGElement | null }>;
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return;

  // Group chord spans by measureNumber (preserving original index into chordSpans for click lookup)
  const spansByMeasure = new Map<number, Array<{ sp: ChordSpan; globalIdx: number }>>();
  chordSpans.forEach((sp, globalIdx) => {
    const arr = spansByMeasure.get(sp.measureNumber);
    if (arr) arr.push({ sp, globalIdx });
    else spansByMeasure.set(sp.measureNumber, [{ sp, globalIdx }]);
  });

  const layerBySvg = new Map<SVGSVGElement, SVGGElement>();
  const placedPillsBySvg = new Map<
    SVGSVGElement,
    Array<{ x1: number; x2: number; y: number; h: number }>
  >();
  const osmdTextsBySvg = new Map<
    SVGSVGElement,
    Array<{ el: SVGTextElement; text: string; x1: number; y1: number; x2: number; y2: number }>
  >();

  const getLayer = (svg: SVGSVGElement): SVGGElement => {
    let g = layerBySvg.get(svg);
    if (!g) {
      g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'clavier-chord-layer');
      g.setAttribute('pointer-events', 'none');
      svg.appendChild(g);
      layerBySvg.set(svg, g);
      placedPillsBySvg.set(svg, []);

      // Snapshot existing OSMD text bboxes once per SVG so chord arches never collide with tempo/expressions
      const texts: Array<{
        el: SVGTextElement;
        text: string;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
      }> = [];
      svg.querySelectorAll('text').forEach((el) => {
        if (
          el.closest('.clavier-chord-layer') ||
          el.closest('.clavier-phantom-layer') ||
          el.closest('.clavier-pianoroll-layer') ||
          el.closest('.clavier-interval-layer')
        ) {
          return;
        }
        const txt = (el.textContent ?? '').trim();
        if (!txt || /^[1-5]$/.test(txt)) return;
        try {
          const bb = el.getBBox();
          if (bb.width > 0 && bb.height > 0) {
            texts.push({
              el,
              text: txt,
              x1: bb.x,
              y1: bb.y,
              x2: bb.x + bb.width,
              y2: bb.y + bb.height,
            });
          }
        } catch {
          // ignore
        }
      });
      osmdTextsBySvg.set(svg, texts);
    }
    return g;
  };

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow) || measureRow.length === 0) continue;
    const topMeasure = measureRow[0];
    if (!topMeasure) continue;
    const mNum = topMeasure.MeasureNumber;
    if (typeof mNum !== 'number') continue;

    // Skip measures outside the active Focus Loop window (OSMD still keeps unrendered measures in MeasureList!)
    if (visibleRange && (mNum < visibleRange.start || mNum > visibleRange.end)) continue;

    const mSpans = spansByMeasure.get(mNum);
    if (!mSpans || mSpans.length === 0) continue;

    const vfStave = topMeasure.getVFStave?.();
    if (!vfStave) continue;

    const durationBeats = Math.max(
      0.5,
      (topMeasure.parentSourceMeasure?.Duration?.RealValue ?? 1) * 4,
    );
    const noteStartX = vfStave.getNoteStartX?.() ?? 0;
    const noteEndX = vfStave.getNoteEndX?.() ?? 0;
    const topLineY = vfStave.getYForLine?.(0) ?? 0;

    // Guard against unrendered/stubbed OSMD measures whose stave coordinates are (0, 0)
    if (noteStartX <= 0 || noteEndX <= noteStartX + 4 || topLineY <= 4) continue;

    let measureSvg: SVGSVGElement | null = null;
    const entryBoxes: Array<{ beat: number; minX: number; maxX: number; topMinY: number }> = [];

    // Scan ALL staves in the measure for exact horizontal notehead bounds (so LH-only beats
    // are covered too), while tracking vertical clearance (`topMinY`) from the top staff only.
    for (let staffIdx = 0; staffIdx < measureRow.length; staffIdx++) {
      const gm = measureRow[staffIdx];
      if (!gm?.staffEntries) continue;

      for (const se of gm.staffEntries) {
        const beat = (se.relInMeasureTimestamp?.RealValue ?? 0) * 4;
        let minX = Infinity;
        let maxX = -Infinity;
        let topMinY = Infinity;

        if (se.graphicalVoiceEntries) {
          for (const gve of se.graphicalVoiceEntries) {
            const el =
              gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
            if (!el) continue;
            if (!measureSvg && el.ownerSVGElement) measureSvg = el.ownerSVGElement;
            try {
              const bb = (el as SVGGraphicsElement).getBBox();
              if (bb.width > 0) {
                minX = Math.min(minX, bb.x);
                maxX = Math.max(maxX, bb.x + bb.width);
                if (staffIdx === 0) {
                  topMinY = Math.min(topMinY, bb.y);
                }
              }
            } catch {
              // ignore detached
            }
          }
        }

        if (staffIdx === 0 && se.FingeringEntries) {
          for (const fe of se.FingeringEntries) {
            const fEl = fe?.SVGNode;
            if (!fEl) continue;
            try {
              const bb = (fEl as SVGGraphicsElement).getBBox();
              if (bb.height > 0) {
                topMinY = Math.min(topMinY, bb.y);
              }
            } catch {
              // ignore detached
            }
          }
        }

        if (Number.isFinite(minX) && Number.isFinite(maxX)) {
          entryBoxes.push({ beat, minX, maxX, topMinY });
        }
      }
    }

    // Never fall back to a generic SVG for an unrendered measure — prevents upper-left stacking!
    if (!measureSvg) continue;
    const svg = measureSvg;
    const layer = getLayer(svg);

    const usableW = Math.max(24, noteEndX - noteStartX);
    let prevSpanX2: number | null = null;

    for (let sIdx = 0; sIdx < mSpans.length; sIdx++) {
      const { sp, globalIdx } = mSpans[sIdx];
      const inSpan = entryBoxes.filter(
        (b) => b.beat >= sp.startBeatInMeasure - 0.02 && b.beat < sp.endBeatInMeasure - 0.01,
      );

      let x1: number;
      let x2: number;
      let highestY = topLineY - 10;

      if (inSpan.length > 0) {
        // Use the exact rendered SVG notehead bounds directly (do NOT clamp to VexFlow's
        // noteEndX, which often stops left of the final eighth/sixteenth note in OSMD!)
        x1 = Math.min(...inSpan.map((b) => b.minX)) - 4;
        x2 = Math.max(...inSpan.map((b) => b.maxX)) + 4;
        for (const b of inSpan) {
          if (Number.isFinite(b.topMinY)) {
            highestY = Math.min(highestY, b.topMinY);
          }
        }
      } else {
        x1 = noteStartX + (sp.startBeatInMeasure / durationBeats) * usableW + 2;
        x2 = noteStartX + (sp.endBeatInMeasure / durationBeats) * usableW - 2;
      }

      // Keep a crisp gap between consecutive chord arches inside the same measure
      if (prevSpanX2 !== null && x1 < prevSpanX2 + 4) {
        x1 = Math.min(x2 - 8, prevSpanX2 + 4);
      }

      if (x2 - x1 < 28) {
        const mid = (x1 + x2) / 2;
        x1 = mid - 14;
        x2 = mid + 14;
      }
      prevSpanX2 = x2;

      const midX = (x1 + x2) / 2;
      const spanW = x2 - x1;
      const isCompact = spanW < 62;
      const pillText =
        showRomanNumerals && sp.romanLabel
          ? isCompact
            ? sp.romanLabel
            : `${sp.romanLabel} · ${sp.label}`
          : sp.label;
      const fontSize = isCompact ? 8.8 : 10;
      const approxTextW = pillText.length * (isCompact ? 5.3 : 6.1) + (isCompact ? 8 : 10);
      const pillW = Math.max(isCompact ? 26 : 30, approxTextW);
      const pillH = isCompact ? 13 : 14.5;

      const archHeight = Math.min(11, Math.max(6.5, spanW * 0.065));

      // Sit cleanly above notes, stems, and above-staff fingerings without clipping off top of SVG
      const baseY = Math.max(24, Math.min(topLineY - 14, highestY - 5));
      let apexY = Math.max(12, baseY - archHeight);

      // Gently stagger upward if adjacent beat-level pills would collide horizontally (e.g. Moonlight m.4)
      const placedPills = placedPillsBySvg.get(svg) ?? [];
      const pLeft = midX - pillW / 2 - 2;
      const pRight = midX + pillW / 2 + 2;
      let guard = 0;
      while (
        guard < 3 &&
        placedPills.some(
          (p) =>
            pLeft < p.x2 &&
            pRight > p.x1 &&
            Math.abs(apexY - p.y) < (pillH + p.h) / 2 + 2,
        )
      ) {
        apexY = Math.max(9, apexY - (pillH + 2));
        guard++;
      }
      placedPills.push({ x1: pLeft, x2: pRight, y: apexY, h: pillH });

      // Lift any OSMD tempo/expression heading (e.g. "Adagio sostenuto (♩ = 56)") cleanly above
      // the chord pill so tempo markings sit at the top and never overlap chord arches
      const osmdTexts = osmdTextsBySvg.get(svg) ?? [];
      const pillTop = apexY - pillH / 2 - 2;
      const pillBottom = apexY + pillH / 2 + 2;
      for (const tb of osmdTexts) {
        if (tb.text.length < 3 || /^\d+$/.test(tb.text)) continue;
        const overlapsX = pLeft - 2 < tb.x2 && pRight + 2 > tb.x1;
        const overlapsY = pillTop < tb.y2 && pillBottom > tb.y1;
        if (!overlapsX || !overlapsY) continue;

        const targetBottom = pillTop - 3;
        const neededLift = tb.y2 - targetBottom;
        if (neededLift > 0) {
          const maxSafeLift = Math.max(0, tb.y1 - 3);
          const lift = Math.min(neededLift, maxSafeLift);
          if (lift > 0.5) {
            const curYAttr = tb.el.getAttribute('y');
            if (curYAttr !== null && Number.isFinite(parseFloat(curYAttr))) {
              if (!tb.el.getAttribute('data-clavier-chord-nudged')) {
                tb.el.setAttribute('data-clavier-orig-y', curYAttr);
                tb.el.setAttribute('data-clavier-chord-nudged', '1');
              }
              tb.el.setAttribute('y', (parseFloat(curYAttr) - lift).toFixed(1));
              tb.y1 -= lift;
              tb.y2 -= lift;
            }
          }
        }
      }

      const effectiveArchH = Math.max(6, baseY - apexY);
      const ctrlY = baseY - effectiveArchH * 1.9;

      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'clavier-chord-hint');

      // Gentle engraved arch curving over the chord/arpeggio span
      const arch = document.createElementNS(SVG_NS, 'path');
      arch.setAttribute(
        'd',
        `M ${x1.toFixed(1)},${(baseY + 2.5).toFixed(1)} L ${x1.toFixed(1)},${baseY.toFixed(1)} Q ${midX.toFixed(1)},${ctrlY.toFixed(1)} ${x2.toFixed(1)},${baseY.toFixed(1)} L ${x2.toFixed(1)},${(baseY + 2.5).toFixed(1)}`,
      );
      arch.setAttribute('fill', 'none');
      arch.setAttribute('stroke', '#4f46e5');
      arch.setAttribute('stroke-opacity', '0.58');
      arch.setAttribute('stroke-width', '1.35');
      arch.setAttribute('stroke-linecap', 'round');
      arch.setAttribute('stroke-linejoin', 'round');
      g.appendChild(arch);

      // Clean clickable white pill backdrop centered at the arch apex so the label reads effortlessly
      const pillGroup = document.createElementNS(SVG_NS, 'g');
      pillGroup.setAttribute('class', 'clavier-chord-pill-btn');
      pillGroup.setAttribute('data-chord-idx', String(globalIdx));
      pillGroup.setAttribute('pointer-events', 'all');
      pillGroup.style.cursor = 'pointer';

      const pill = document.createElementNS(SVG_NS, 'rect');
      pill.setAttribute('x', (midX - pillW / 2).toFixed(1));
      pill.setAttribute('y', (apexY - pillH / 2 - 0.5).toFixed(1));
      pill.setAttribute('width', pillW.toFixed(1));
      pill.setAttribute('height', pillH.toFixed(1));
      pill.setAttribute('rx', '6');
      pill.setAttribute('fill', 'rgba(255, 255, 255, 0.94)');
      pill.setAttribute('stroke', 'rgba(79, 70, 229, 0.38)');
      pill.setAttribute('stroke-width', '0.9');
      pillGroup.appendChild(pill);

      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', midX.toFixed(1));
      label.setAttribute('y', (apexY + (isCompact ? 2.4 : 2.8)).toFixed(1));
      label.setAttribute('text-anchor', 'middle');
      label.setAttribute('font-size', String(fontSize));
      label.setAttribute('font-weight', '700');
      label.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
      label.setAttribute('fill', '#312e81');
      label.textContent = pillText;
      pillGroup.appendChild(label);

      const tip = document.createElementNS(SVG_NS, 'title');
      tip.textContent = `${sp.romanLabel ? `${sp.romanLabel} (${sp.label})` : sp.label} — click to view chord notes`;
      pillGroup.appendChild(tip);

      g.appendChild(pillGroup);
      layer.appendChild(g);
    }
  }
}

/**
 * Highlights all visible occurrences of the currently hovered or pinned recurring section/motif
 * directly behind the engraved grand staff with a translucent tint and crisp tag badge.
 */
function applyPatternHighlightOverlay(
  osmd: OpenSheetMusicDisplay,
  container: HTMLDivElement | null,
  pattern: RecurringPattern | null | undefined,
  visibleRange?: { start: number; end: number } | null,
): void {
  if (!container) return;
  container.querySelectorAll('.clavier-pattern-layer').forEach((el) => el.remove());
  if (!pattern || pattern.occurrences.length === 0) return;

  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        getVFStave?: () => {
          getX?: () => number;
          getWidth?: () => number;
          getYForLine?: (line: number) => number;
        };
        staffEntries?: Array<{
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return;

  // Map each measureNumber -> matching occurrence metadata
  const occByMeasure = new Map<
    number,
    { occIdx: number; isStart: boolean; hand: 'both' | Hand; transpose: number }
  >();
  pattern.occurrences.forEach((occ, idx) => {
    for (let m = occ.startMeasure; m <= occ.endMeasure; m++) {
      if (!occByMeasure.has(m)) {
        occByMeasure.set(m, {
          occIdx: idx,
          isStart: m === occ.startMeasure,
          hand: occ.hand,
          transpose: occ.transposeSemitones,
        });
      }
    }
  });

  const layerBySvg = new Map<SVGSVGElement, SVGGElement>();
  const getLayer = (svg: SVGSVGElement): SVGGElement => {
    let g = layerBySvg.get(svg);
    if (!g) {
      g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'clavier-pattern-layer');
      g.setAttribute('pointer-events', 'none');
      // Place behind notes so staff lines and noteheads remain razor sharp
      svg.insertBefore(g, svg.firstChild);
      layerBySvg.set(svg, g);
    }
    return g;
  };

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow) || measureRow.length === 0) continue;
    const firstValid = measureRow.find((m) => m && typeof m.MeasureNumber === 'number');
    if (!firstValid || typeof firstValid.MeasureNumber !== 'number') continue;
    const mNum = firstValid.MeasureNumber;
    if (visibleRange && (mNum < visibleRange.start || mNum > visibleRange.end)) continue;

    const match = occByMeasure.get(mNum);
    if (!match) continue;

    // Locate target staves (if single-hand pattern & grand staff, tint ONLY that hand's staff!)
    const totalStaves = measureRow.length;
    const targetStaves = measureRow.filter((_, idx) => {
      if (match.hand === 'both' || totalStaves <= 1) return true;
      const isRh = idx < Math.ceil(totalStaves / 2);
      return match.hand === 'RH' ? isRh : !isRh;
    });

    let minX = Infinity;
    let maxX = -Infinity;
    let topY = Infinity;
    let bottomY = -Infinity;
    let measureSvg: SVGSVGElement | null = null;

    for (const gm of targetStaves) {
      const st = gm?.getVFStave?.();
      if (st) {
        const sx = st.getX?.();
        const sw = st.getWidth?.();
        const y0 = st.getYForLine?.(0);
        const y4 = st.getYForLine?.(4);
        if (typeof sx === 'number' && typeof sw === 'number' && sw > 4) {
          minX = Math.min(minX, sx);
          maxX = Math.max(maxX, sx + sw);
        }
        if (typeof y0 === 'number' && y0 > 0) topY = Math.min(topY, y0);
        if (typeof y4 === 'number' && y4 > 0) bottomY = Math.max(bottomY, y4);
      }
      if (!measureSvg && gm?.staffEntries) {
        for (const se of gm.staffEntries) {
          if (!se.graphicalVoiceEntries) continue;
          for (const gve of se.graphicalVoiceEntries) {
            const el =
              gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
            if (el?.ownerSVGElement) {
              measureSvg = el.ownerSVGElement;
              break;
            }
          }
          if (measureSvg) break;
        }
      }
    }

    if (!measureSvg || !Number.isFinite(minX) || !Number.isFinite(topY) || maxX <= minX + 4) {
      continue;
    }

    const layer = getLayer(measureSvg);
    const rectY = Math.max(4, topY - 10);
    const rectH = Math.max(24, bottomY - topY + 20);

    const wash = document.createElementNS(SVG_NS, 'rect');
    wash.setAttribute('x', minX.toFixed(1));
    wash.setAttribute('y', rectY.toFixed(1));
    wash.setAttribute('width', (maxX - minX).toFixed(1));
    wash.setAttribute('height', rectH.toFixed(1));
    wash.setAttribute('rx', '4');
    wash.setAttribute('fill', pattern.color);
    wash.setAttribute('fill-opacity', match.occIdx === 0 ? '0.14' : '0.10');
    layer.appendChild(wash);

    const topBar = document.createElementNS(SVG_NS, 'line');
    topBar.setAttribute('x1', minX.toFixed(1));
    topBar.setAttribute('x2', maxX.toFixed(1));
    topBar.setAttribute('y1', rectY.toFixed(1));
    topBar.setAttribute('y2', rectY.toFixed(1));
    topBar.setAttribute('stroke', pattern.color);
    topBar.setAttribute('stroke-width', '2.5');
    topBar.setAttribute('stroke-opacity', '0.85');
    layer.appendChild(topBar);

    if (match.isStart) {
      const badgeText =
        match.occIdx === 0
          ? `${pattern.tag} (1st)`
          : match.transpose !== 0
            ? `${pattern.tag} (${match.transpose > 0 ? '+' : ''}${match.transpose}st)`
            : `${pattern.tag} (#${match.occIdx + 1})`;
      const bw = badgeText.length * 5.6 + 10;
      const pill = document.createElementNS(SVG_NS, 'rect');
      pill.setAttribute('x', (minX + 2).toFixed(1));
      pill.setAttribute('y', Math.max(2, rectY - 13).toFixed(1));
      pill.setAttribute('width', bw.toFixed(1));
      pill.setAttribute('height', '13');
      pill.setAttribute('rx', '4');
      pill.setAttribute('fill', pattern.color);
      layer.appendChild(pill);

      const lbl = document.createElementNS(SVG_NS, 'text');
      lbl.setAttribute('x', (minX + 2 + bw / 2).toFixed(1));
      lbl.setAttribute('y', (Math.max(2, rectY - 13) + 9.5).toFixed(1));
      lbl.setAttribute('text-anchor', 'middle');
      lbl.setAttribute('font-size', '8.5');
      lbl.setAttribute('font-weight', '700');
      lbl.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
      lbl.setAttribute('fill', '#0f172a');
      lbl.textContent = badgeText;
      layer.appendChild(lbl);
    }
  }
}

/**
 * Updates live accuracy tinting (emerald/amber/crimson) on Piano Roll note bars
 * without rebuilding the SVG layer.
 */
function updatePianoRollMarks(
  container: HTMLDivElement | null,
  noteMarks: SheetNoteMark[],
): void {
  if (!container) return;
  const bars = container.querySelectorAll<SVGRectElement>('.clavier-pr-bar');
  if (bars.length === 0) return;

  const markMap = new Map<string, SheetNoteStatus>();
  for (const m of noteMarks) {
    const beatKey = Math.round(m.beatInMeasure * 24);
    const key = `${m.measureNumber}:${beatKey}:${m.midi}`;
    const existing = markMap.get(key);
    if (!existing || m.status === 'wrong' || (m.status === 'warn' && existing === 'correct')) {
      markMap.set(key, m.status);
    }
  }

  bars.forEach((rect) => {
    const mNum = rect.getAttribute('data-pr-measure');
    const beatKeyStr = rect.getAttribute('data-pr-beatkey');
    const midi = rect.getAttribute('data-pr-midi');
    const baseFill = rect.getAttribute('data-base-fill') ?? '#0284c7';
    if (!mNum || !beatKeyStr || !midi) return;
    const bk = Number(beatKeyStr);
    const status =
      markMap.get(`${mNum}:${bk}:${midi}`) ??
      markMap.get(`${mNum}:${bk - 1}:${midi}`) ??
      markMap.get(`${mNum}:${bk + 1}:${midi}`);
    rect.setAttribute('fill', status ? NOTE_STATUS_COLORS[status] : baseFill);
  });
}

/**
 * Highlights currently pressed MIDI keys directly on every system's vertical mini keyboard
 * using the RH (sky-blue) / LH (violet) hand colors.
 */
function updatePianoRollPressedKeys(
  container: HTMLDivElement | null,
  pressedMidis?: Set<number>,
): void {
  if (!container) return;
  const keys = container.querySelectorAll<SVGRectElement>('.clavier-pr-key');
  if (keys.length === 0) return;

  keys.forEach((rect) => {
    const midi = Number(rect.getAttribute('data-kb-midi'));
    const isBlack = rect.getAttribute('data-kb-black') === '1';
    const hand = rect.getAttribute('data-kb-hand') === 'LH' ? 'LH' : 'RH';
    const isMiddleC = midi === 60;
    const isPressed = Boolean(pressedMidis && pressedMidis.has(midi));
    if (isPressed) {
      if (hand === 'LH') {
        rect.setAttribute('fill', isBlack ? '#7c3aed' : '#c4b5fd');
      } else {
        rect.setAttribute('fill', isBlack ? '#0284c7' : '#7dd3fc');
      }
    } else if (isBlack) {
      rect.setAttribute('fill', '#1e293b');
    } else {
      rect.setAttribute('fill', isMiddleC ? '#eef2ff' : '#ffffff');
    }
  });
}

/**
 * Moves the live vertical playhead line across the Piano Roll system containing the cursor.
 */
function updatePianoRollPlayhead(
  systems: RenderedPianoRollSystem[],
  cursorMeasureNumber: number | null,
  cursorBeatInMeasure: number,
  measureInfoByNum: Map<number, MeasureInfo>,
): void {
  if (systems.length === 0) return;
  const mInfo = cursorMeasureNumber !== null ? measureInfoByNum.get(cursorMeasureNumber) : undefined;
  const absBeat = mInfo ? mInfo.startBeat + Math.max(0, cursorBeatInMeasure) : null;

  for (const sys of systems) {
    if (cursorMeasureNumber !== null && absBeat !== null && sys.measureNumbers.has(cursorMeasureNumber)) {
      const rawX = systemBeatToX(absBeat, sys.measures);
      if (rawX !== null) {
        const x = Math.max(sys.gridLeftX, Math.min(sys.systemRightX, rawX));
        sys.playheadLine.setAttribute('x1', x.toFixed(1));
        sys.playheadLine.setAttribute('x2', x.toFixed(1));
        sys.playheadLine.setAttribute('opacity', '0.88');
        continue;
      }
    }
    sys.playheadLine.setAttribute('opacity', '0');
  }
}

/**
 * Renders a horizontally correlated Piano Roll study strip (with a vertically oriented
 * mini piano keyboard in the left clef gutter and duration-accurate note bars aligned 1:1
 * with the noteheads directly above) underneath every engraved grand-staff system.
 */
function applyPianoRollOverlay(
  osmd: OpenSheetMusicDisplay,
  container: HTMLDivElement | null,
  showPianoRoll: boolean,
  scoreNotes: NoteEvent[],
  scoreMeasures: MeasureInfo[],
  _colorMode: ColorMode,
  showAutoFingering: boolean,
  noteMarks: SheetNoteMark[],
  pressedMidis: Set<number> | undefined,
  zoom: number,
  stageHeightPx: number,
  visibleRange?: { start: number; end: number } | null,
): RenderedPianoRollSystem[] {
  if (!container) return [];

  // Remove previous Piano Roll layers and restore any expanded SVG viewBox/height
  container.querySelectorAll('.clavier-pianoroll-layer').forEach((el) => el.remove());
  container.querySelectorAll<SVGSVGElement>('svg[data-clavier-orig-vb]').forEach((svg) => {
    const origVb = svg.getAttribute('data-clavier-orig-vb');
    const origH = svg.getAttribute('data-clavier-orig-h');
    if (origVb) svg.setAttribute('viewBox', origVb);
    if (origH) svg.setAttribute('height', origH);
    svg.removeAttribute('data-clavier-orig-vb');
    svg.removeAttribute('data-clavier-orig-h');
  });

  if (!showPianoRoll) return [];

  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        ParentMusicSystem?: { Id?: number };
        parentSourceMeasure?: { Duration?: { RealValue?: number } };
        getVFStave?: () => {
          getX?: () => number;
          getWidth?: () => number;
          getYForLine?: (line: number) => number;
          getNoteStartX?: () => number;
          getNoteEndX?: () => number;
        };
        staffEntries?: Array<{
          relInMeasureTimestamp?: { RealValue?: number };
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList) || measureList.length === 0) return [];

  const measureInfoByNum = indexMeasuresByNumber(scoreMeasures);

  interface CollectedSystem {
    svg: SVGSVGElement;
    key: string;
    topLineY: number;
    bottomLineY: number;
    lowestContentY: number;
    measures: MeasureRollGeometry[];
  }

  const systemsByKey = new Map<string, CollectedSystem>();
  const orderedSystems: CollectedSystem[] = [];

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow) || measureRow.length === 0) continue;
    const firstValid = measureRow.find((m) => m && typeof m.MeasureNumber === 'number');
    if (!firstValid || typeof firstValid.MeasureNumber !== 'number') continue;
    const mNum = firstValid.MeasureNumber;
    if (visibleRange && (mNum < visibleRange.start || mNum > visibleRange.end)) continue;

    let barStartX = Infinity;
    let barEndX = -Infinity;
    let noteStartX = Infinity;
    let topLineY = Infinity;
    let bottomLineY = -Infinity;
    let lowestContentY = -Infinity;
    let measureSvg: SVGSVGElement | null = null;
    let sysId: number | null = null;

    const beatXs = new Map<number, { beat: number; xs: number[] }>();

    for (let staffIdx = 0; staffIdx < measureRow.length; staffIdx++) {
      const gm = measureRow[staffIdx];
      if (!gm) continue;
      if (sysId === null && typeof gm.ParentMusicSystem?.Id === 'number') {
        sysId = gm.ParentMusicSystem.Id;
      }

      const st = gm.getVFStave?.();
      if (st) {
        const sx = st.getX?.();
        const sw = st.getWidth?.();
        const nsx = st.getNoteStartX?.();
        const y0 = st.getYForLine?.(0);
        const y4 = st.getYForLine?.(4);
        if (typeof sx === 'number' && typeof sw === 'number' && sw > 4) {
          barStartX = Math.min(barStartX, sx);
          barEndX = Math.max(barEndX, sx + sw);
        }
        if (typeof nsx === 'number' && nsx > 0) {
          noteStartX = Math.min(noteStartX, nsx);
        }
        if (typeof y0 === 'number' && y0 > 0) topLineY = Math.min(topLineY, y0);
        if (typeof y4 === 'number' && y4 > 0) {
          bottomLineY = Math.max(bottomLineY, y4);
          lowestContentY = Math.max(lowestContentY, y4 + 10);
        }
      }

      if (gm.staffEntries) {
        const isBottomStaff = staffIdx === measureRow.length - 1;
        for (const se of gm.staffEntries) {
          const beat = Math.max(0, (se.relInMeasureTimestamp?.RealValue ?? 0) * 4);
          const beatKey = Math.round(beat * 24);
          if (!se.graphicalVoiceEntries) continue;

          for (const gve of se.graphicalVoiceEntries) {
            const el =
              gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
            if (!el?.ownerSVGElement) continue;
            if (!measureSvg) measureSvg = el.ownerSVGElement;

            // Prefer exact notehead bbox when present; fall back to whole staveNote (e.g. rests)
            const headEl = el.querySelector('.vf-notehead') ?? el;
            try {
              const headBb = (headEl as SVGGraphicsElement).getBBox();
              if (headBb.width > 0) {
                const cx = headBb.x + headBb.width / 2;
                const bucket = beatXs.get(beatKey);
                if (bucket) bucket.xs.push(cx);
                else beatXs.set(beatKey, { beat, xs: [cx] });
              }
              if (isBottomStaff) {
                const fullBb = (el as SVGGraphicsElement).getBBox();
                if (fullBb.height > 0) {
                  // Cap outlier downward extent so a stray huge bbox cannot push the roll off-screen
                  const cappedBottom = Math.min(bottomLineY + 34, fullBb.y + fullBb.height);
                  lowestContentY = Math.max(lowestContentY, cappedBottom);
                }
              }
            } catch {
              // ignore detached SVG element
            }
          }
        }
      }
    }

    if (
      !measureSvg ||
      !Number.isFinite(barStartX) ||
      !Number.isFinite(barEndX) ||
      barEndX <= barStartX + 4 ||
      !Number.isFinite(topLineY) ||
      !Number.isFinite(bottomLineY)
    ) {
      continue;
    }

    const mInfo = measureInfoByNum.get(mNum);
    const durationBeats =
      mInfo?.durationBeats ??
      Math.max(0.5, (firstValid.parentSourceMeasure?.Duration?.RealValue ?? 1) * 4);
    const startBeat = mInfo?.startBeat ?? 0;

    const anchors: BeatXAnchor[] = Array.from(beatXs.values())
      .map((b) => ({
        beat: b.beat,
        x: b.xs.reduce((s, v) => s + v, 0) / b.xs.length,
      }))
      .sort((a, b) => a.beat - b.beat);

    const effectiveNoteStartX = Number.isFinite(noteStartX)
      ? Math.max(barStartX + 4, Math.min(barEndX - 8, noteStartX))
      : barStartX + 12;

    const svgIdx = Array.from(container.querySelectorAll('svg')).indexOf(measureSvg);
    const sysKey = `${svgIdx}:${sysId !== null ? `id_${sysId}` : `y_${Math.round(topLineY / 24)}`}`;

    let sys = systemsByKey.get(sysKey);
    if (!sys) {
      sys = {
        svg: measureSvg,
        key: sysKey,
        topLineY,
        bottomLineY,
        lowestContentY,
        measures: [],
      };
      systemsByKey.set(sysKey, sys);
      orderedSystems.push(sys);
    } else {
      sys.topLineY = Math.min(sys.topLineY, topLineY);
      sys.bottomLineY = Math.max(sys.bottomLineY, bottomLineY);
      sys.lowestContentY = Math.max(sys.lowestContentY, lowestContentY);
    }

    sys.measures.push({
      measureNumber: mNum,
      startBeat,
      durationBeats,
      barStartX,
      noteStartX: effectiveNoteStartX,
      barEndX,
      anchors,
    });
  }

  if (orderedSystems.length === 0) return [];

  // Sort systems top-to-bottom within each SVG so we can measure exact headroom before the next system
  orderedSystems.sort((a, b) => a.topLineY - b.topLineY);

  const layerBySvg = new Map<SVGSVGElement, SVGGElement>();
  const maxNeededBottomBySvg = new Map<SVGSVGElement, number>();
  const getLayer = (svg: SVGSVGElement): SVGGElement => {
    let g = layerBySvg.get(svg);
    if (!g) {
      g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'clavier-pianoroll-layer');
      svg.appendChild(g);
      layerBySvg.set(svg, g);
    }
    return g;
  };

  const renderedSystems: RenderedPianoRollSystem[] = [];

  // Pass 1: Prepare every system's horizontal layout and note bars so we can compute
  // ONE piece-wide constant key size (rowHeight) and uniform Piano Roll height across all rows.
  interface PreparedSystem {
    sys: CollectedSystem;
    systemRightX: number;
    gridLeftX: number;
    kbX: number;
    kbWidth: number;
    rollTopY: number;
    bars: PianoRollBar[];
    nextSysSameSvg?: CollectedSystem;
  }

  const preparedSystems: PreparedSystem[] = [];
  for (let sIdx = 0; sIdx < orderedSystems.length; sIdx++) {
    const sys = orderedSystems[sIdx];
    sys.measures.sort((a, b) => a.barStartX - b.barStartX);
    const firstM = sys.measures[0];
    const lastM = sys.measures[sys.measures.length - 1];
    if (!firstM || !lastM) continue;

    const nextSysSameSvg = orderedSystems
      .slice(sIdx + 1)
      .find((cand) => cand.svg === sys.svg);

    const systemLeftX = firstM.barStartX;
    const systemRightX = lastM.barEndX;

    // Position vertical keyboard cleanly in the clef/key/time-sig gutter so the note grid aligns 1:1 with notes
    const firstAnchorX =
      firstM.anchors.length > 0 ? Math.min(firstM.noteStartX, firstM.anchors[0].x - 4) : firstM.noteStartX;
    const gridLeftX = Math.max(systemLeftX + 28, Math.min(systemRightX - 40, firstAnchorX - 4));
    const rawKbWidth = Math.max(30, Math.min(44, gridLeftX - systemLeftX));
    const kbX = Math.max(2, gridLeftX - rawKbWidth);
    const kbWidth = Math.max(24, gridLeftX - kbX);

    const bars = buildSystemRollBars(
      sys.measures,
      scoreNotes,
      gridLeftX,
      systemRightX,
      showAutoFingering,
    );

    const rollTopY = Math.max(sys.bottomLineY + 14, sys.lowestContentY + 8);
    preparedSystems.push({
      sys,
      systemRightX,
      gridLeftX,
      kbX,
      kbWidth,
      rollTopY,
      bars,
      nextSysSameSvg,
    });
  }

  if (preparedSystems.length === 0) return [];

  // Measure the exact inner height of `.sheet-stage` (minus `.sheet-viewer-shell` vertical padding)
  const stageEl = container.closest('.sheet-stage') as HTMLElement | null;
  const liveStagePx =
    stageEl && stageEl.clientHeight > 120 ? stageEl.clientHeight : Math.max(240, stageHeightPx);
  const innerStageSvg = Math.max(180, liveStagePx - 26) / Math.max(0.5, zoom);

  // Compute ONE uniform Piano Roll height that fits row 1 (from top of SVG), scrolled rows,
  // and every inter-system gap without overflowing `.sheet-stage` or colliding with the next row
  const firstPrep = preparedSystems[0];
  const firstRowAvailSvg = innerStageSvg - firstPrep.rollTopY - 8;
  let maxScrolledHeaderSvg = 0;
  let minBetweenSystemsCap = Infinity;
  for (const p of preparedSystems) {
    maxScrolledHeaderSvg = Math.max(maxScrolledHeaderSvg, p.rollTopY - p.sys.topLineY + 42);
    if (p.nextSysSameSvg) {
      minBetweenSystemsCap = Math.min(
        minBetweenSystemsCap,
        p.nextSysSameSvg.topLineY - 34 - p.rollTopY,
      );
    }
  }
  const scrolledRowAvailSvg = innerStageSvg - maxScrolledHeaderSvg - 8;
  const uniformRollHeightSvg = Math.round(
    Math.max(
      110,
      Math.min(520, firstRowAvailSvg, scrolledRowAvailSvg, minBetweenSystemsCap),
    ),
  );

  // Compute constant key height across ALL rows (showing more unused keyboard in narrow-range rows)
  const pieceLayouts = computeConstantPieceRollLayout(
    preparedSystems.map((p) => p.bars),
    uniformRollHeightSvg,
    11.5,
    6.5,
  );

  for (let pIdx = 0; pIdx < preparedSystems.length; pIdx++) {
    const { sys, systemRightX, gridLeftX, kbX, kbWidth, rollTopY, bars } = preparedSystems[pIdx];
    const { minMidi, maxMidi, rowHeight, totalHeight } = pieceLayouts[pIdx];
    const rollBottomY = rollTopY + totalHeight;

    // Infer dominant hand per MIDI pitch in this system so vertical keyboard presses glow in hand colors
    const midiHandCounts = new Map<number, { rh: number; lh: number }>();
    for (const bar of bars) {
      const c = midiHandCounts.get(bar.midi) ?? { rh: 0, lh: 0 };
      if (bar.hand === 'RH') c.rh++;
      else c.lh++;
      midiHandCounts.set(bar.midi, c);
    }
    const dominantHandForMidi = (midi: number): Hand => {
      const c = midiHandCounts.get(midi);
      if (c) return c.lh > c.rh ? 'LH' : 'RH';
      return midi < 60 ? 'LH' : 'RH';
    };

    maxNeededBottomBySvg.set(
      sys.svg,
      Math.max(maxNeededBottomBySvg.get(sys.svg) ?? 0, rollBottomY + 8),
    );

    const layer = getLayer(sys.svg);
    const sysGroup = document.createElementNS(SVG_NS, 'g');
    sysGroup.setAttribute('class', 'clavier-pr-system');

    // Outer card shadow/border frame
    const frameBg = document.createElementNS(SVG_NS, 'rect');
    frameBg.setAttribute('x', kbX.toFixed(1));
    frameBg.setAttribute('y', rollTopY.toFixed(1));
    frameBg.setAttribute('width', (systemRightX - kbX).toFixed(1));
    frameBg.setAttribute('height', totalHeight.toFixed(1));
    frameBg.setAttribute('rx', '3');
    frameBg.setAttribute('fill', '#f8fafc');
    frameBg.setAttribute('stroke', '#94a3b8');
    frameBg.setAttribute('stroke-width', '0.9');
    sysGroup.appendChild(frameBg);

    const yForMidi = (midi: number) => rollTopY + (maxMidi - midi) * rowHeight;
    const gridWidth = Math.max(10, systemRightX - gridLeftX);

    // 1. Horizontal semitone pitch lanes across the grid
    for (let m = maxMidi; m >= minMidi; m--) {
      const y = yForMidi(m);
      const black = isBlackKeyMidi(m);
      const pc = ((m % 12) + 12) % 12;
      const isMiddleC = m === 60;

      if (black || isMiddleC) {
        const lane = document.createElementNS(SVG_NS, 'rect');
        lane.setAttribute('x', gridLeftX.toFixed(1));
        lane.setAttribute('y', y.toFixed(2));
        lane.setAttribute('width', gridWidth.toFixed(1));
        lane.setAttribute('height', rowHeight.toFixed(2));
        lane.setAttribute('fill', isMiddleC ? '#e0e7ff' : '#e6ecf4');
        lane.setAttribute('fill-opacity', isMiddleC ? '0.68' : '0.82');
        lane.setAttribute('pointer-events', 'none');
        sysGroup.appendChild(lane);
      }

      // Octave C boundary (bottom edge of C) & soft F boundary
      if (m > minMidi && (pc === 0 || pc === 5)) {
        const sepY = y + rowHeight;
        const sep = document.createElementNS(SVG_NS, 'line');
        sep.setAttribute('x1', gridLeftX.toFixed(1));
        sep.setAttribute('x2', systemRightX.toFixed(1));
        sep.setAttribute('y1', sepY.toFixed(2));
        sep.setAttribute('y2', sepY.toFixed(2));
        sep.setAttribute('stroke', pc === 0 ? '#94a3b8' : '#cbd5e1');
        sep.setAttribute('stroke-width', pc === 0 ? '0.85' : '0.55');
        sep.setAttribute('stroke-opacity', pc === 0 ? '0.7' : '0.6');
        sep.setAttribute('pointer-events', 'none');
        sysGroup.appendChild(sep);
      }
    }

    // 2. Vertical beat subdivisions & measure barlines aligned 1:1 with the staff above
    for (let mIdx = 0; mIdx < sys.measures.length; mIdx++) {
      const m = sys.measures[mIdx];

      // Interior quarter-note beat guide lines
      const wholeBeats = Math.floor(m.durationBeats - 1e-3);
      for (let b = 1; b <= wholeBeats; b++) {
        const bx = interpolateBeatToX(b, m.durationBeats, m.anchors, m.noteStartX, m.barEndX);
        if (bx <= gridLeftX + 2 || bx >= systemRightX - 2) continue;
        const beatLine = document.createElementNS(SVG_NS, 'line');
        beatLine.setAttribute('x1', bx.toFixed(1));
        beatLine.setAttribute('x2', bx.toFixed(1));
        beatLine.setAttribute('y1', rollTopY.toFixed(1));
        beatLine.setAttribute('y2', rollBottomY.toFixed(1));
        beatLine.setAttribute('stroke', '#cbd5e1');
        beatLine.setAttribute('stroke-width', '0.7');
        beatLine.setAttribute('stroke-dasharray', '2 2.5');
        beatLine.setAttribute('stroke-opacity', '0.7');
        beatLine.setAttribute('pointer-events', 'none');
        sysGroup.appendChild(beatLine);
      }

      // Measure barline (right edge of every interior measure)
      if (mIdx < sys.measures.length - 1) {
        const barLine = document.createElementNS(SVG_NS, 'line');
        barLine.setAttribute('x1', m.barEndX.toFixed(1));
        barLine.setAttribute('x2', m.barEndX.toFixed(1));
        barLine.setAttribute('y1', rollTopY.toFixed(1));
        barLine.setAttribute('y2', rollBottomY.toFixed(1));
        barLine.setAttribute('stroke', '#64748b');
        barLine.setAttribute('stroke-width', '1.05');
        barLine.setAttribute('stroke-opacity', '0.68');
        barLine.setAttribute('pointer-events', 'none');
        sysGroup.appendChild(barLine);
      }
    }

    // 3. Vertically oriented mini piano keyboard on the left margin
    const kbBg = document.createElementNS(SVG_NS, 'rect');
    kbBg.setAttribute('x', kbX.toFixed(1));
    kbBg.setAttribute('y', rollTopY.toFixed(1));
    kbBg.setAttribute('width', kbWidth.toFixed(1));
    kbBg.setAttribute('height', totalHeight.toFixed(1));
    kbBg.setAttribute('fill', '#ffffff');
    kbBg.setAttribute('stroke', '#94a3b8');
    kbBg.setAttribute('stroke-width', '0.8');
    kbBg.setAttribute('pointer-events', 'none');
    sysGroup.appendChild(kbBg);

    // 3a. White keys (spanning half of adjacent black-key rows just like a physical keyboard)
    for (let m = maxMidi; m >= minMidi; m--) {
      if (isBlackKeyMidi(m)) continue;
      const laneTop = yForMidi(m);
      const laneBottom = laneTop + rowHeight;
      const keyTop =
        m + 1 <= maxMidi && isBlackKeyMidi(m + 1) ? laneTop - rowHeight * 0.5 : laneTop;
      const keyBottom =
        m - 1 >= minMidi && isBlackKeyMidi(m - 1) ? laneBottom + rowHeight * 0.5 : laneBottom;
      const clampedTop = Math.max(rollTopY, keyTop);
      const clampedBottom = Math.min(rollBottomY, keyBottom);
      const kh = Math.max(1, clampedBottom - clampedTop);

      const isMiddleC = m === 60;
      const wk = document.createElementNS(SVG_NS, 'rect');
      wk.setAttribute('class', 'clavier-pr-key');
      wk.setAttribute('data-kb-midi', String(m));
      wk.setAttribute('data-kb-black', '0');
      wk.setAttribute('data-kb-hand', dominantHandForMidi(m));
      wk.setAttribute('x', kbX.toFixed(1));
      wk.setAttribute('y', clampedTop.toFixed(2));
      wk.setAttribute('width', kbWidth.toFixed(1));
      wk.setAttribute('height', kh.toFixed(2));
      wk.setAttribute('fill', isMiddleC ? '#eef2ff' : '#ffffff');
      wk.setAttribute('stroke', '#94a3b8');
      wk.setAttribute('stroke-width', '0.6');
      wk.setAttribute('pointer-events', 'none');
      sysGroup.appendChild(wk);

      // Octave C labels (e.g. C3, C4, C5), plus soft F labels when rows are spacious
      const pc = ((m % 12) + 12) % 12;
      if (pc === 0 || (pc === 5 && rowHeight >= 11)) {
        const oct = Math.floor(m / 12) - 1;
        const lbl = document.createElementNS(SVG_NS, 'text');
        const fontSize = Math.max(6.2, Math.min(10.2, rowHeight * 0.92));
        lbl.setAttribute('x', (gridLeftX - 2.4).toFixed(1));
        lbl.setAttribute('y', (laneTop + rowHeight * 0.5 + fontSize * 0.34).toFixed(2));
        lbl.setAttribute('text-anchor', 'end');
        lbl.setAttribute('font-size', fontSize.toFixed(1));
        lbl.setAttribute('font-weight', isMiddleC ? '800' : pc === 0 ? '700' : '600');
        lbl.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
        lbl.setAttribute('fill', isMiddleC ? '#4f46e5' : pc === 0 ? '#475569' : '#94a3b8');
        lbl.setAttribute('pointer-events', 'none');
        lbl.textContent = pc === 0 ? `C${oct}` : `F${oct}`;
        sysGroup.appendChild(lbl);
      }
    }

    // 3b. Black keys drawn on top (anchored left, facing right into the pitch lanes)
    const blackKeyW = kbWidth * 0.58;
    for (let m = maxMidi; m >= minMidi; m--) {
      if (!isBlackKeyMidi(m)) continue;
      const y = yForMidi(m);
      const bk = document.createElementNS(SVG_NS, 'rect');
      bk.setAttribute('class', 'clavier-pr-key');
      bk.setAttribute('data-kb-midi', String(m));
      bk.setAttribute('data-kb-black', '1');
      bk.setAttribute('data-kb-hand', dominantHandForMidi(m));
      bk.setAttribute('x', kbX.toFixed(1));
      bk.setAttribute('y', (y + 0.15).toFixed(2));
      bk.setAttribute('width', blackKeyW.toFixed(1));
      bk.setAttribute('height', Math.max(1.4, rowHeight - 0.3).toFixed(2));
      bk.setAttribute('rx', '1');
      bk.setAttribute('fill', '#1e293b');
      bk.setAttribute('stroke', '#0f172a');
      bk.setAttribute('stroke-width', '0.5');
      bk.setAttribute('pointer-events', 'none');
      sysGroup.appendChild(bk);
    }

    // Crisp vertical divider separating the vertical keyboard from the note roll grid
    const kbDivider = document.createElementNS(SVG_NS, 'line');
    kbDivider.setAttribute('x1', gridLeftX.toFixed(1));
    kbDivider.setAttribute('x2', gridLeftX.toFixed(1));
    kbDivider.setAttribute('y1', rollTopY.toFixed(1));
    kbDivider.setAttribute('y2', rollBottomY.toFixed(1));
    kbDivider.setAttribute('stroke', '#64748b');
    kbDivider.setAttribute('stroke-width', '1.1');
    kbDivider.setAttribute('pointer-events', 'none');
    sysGroup.appendChild(kbDivider);

    // 4. Horizontally correlated Piano Roll note bars (always using RH/LH hand colors)
    //    plus crisp finger indicator badges rendered on top of every bar
    const fingerLayer = document.createElementNS(SVG_NS, 'g');
    fingerLayer.setAttribute('class', 'clavier-pr-fingers');
    fingerLayer.setAttribute('pointer-events', 'none');
    const placedBadges: Array<{ x: number; y: number }> = [];

    for (const bar of bars) {
      if (bar.midi < minMidi || bar.midi > maxMidi) continue;
      const y = yForMidi(bar.midi) + 0.4;
      const h = Math.max(2.0, rowHeight - 0.8);
      const w = Math.max(4.5, bar.endX - bar.startX);

      // Always color keyboard indications by hand (RH sky-blue, LH violet)
      const baseColor = bar.hand === 'RH' ? SCORE_RH_FINGER_COLOR : SCORE_LH_FINGER_COLOR;
      const badgeColor = bar.hand === 'RH' ? PR_RH_BADGE_COLOR : PR_LH_BADGE_COLOR;

      const beatKey = Math.round(bar.beatInMeasure * 24);
      const barGroup = document.createElementNS(SVG_NS, 'g');
      barGroup.setAttribute('class', 'clavier-pr-bar-group');

      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('class', 'clavier-pr-bar');
      rect.setAttribute('data-pr-measure', String(bar.measureNumber));
      rect.setAttribute('data-pr-beatkey', String(beatKey));
      rect.setAttribute('data-pr-midi', String(bar.midi));
      rect.setAttribute('data-base-fill', baseColor);
      rect.setAttribute('x', bar.startX.toFixed(1));
      rect.setAttribute('y', y.toFixed(2));
      rect.setAttribute('width', w.toFixed(1));
      rect.setAttribute('height', h.toFixed(2));
      rect.setAttribute('rx', w > 7 && h > 3 ? '2' : '1');
      rect.setAttribute('fill', baseColor);
      rect.setAttribute('fill-opacity', '0.9');
      rect.setAttribute('stroke', 'rgba(15, 23, 42, 0.28)');
      rect.setAttribute('stroke-width', '0.6');
      barGroup.appendChild(rect);

      // Subtle bright onset cap on the left edge so attacks stand out from sustained holds
      if (!bar.clippedLeft && w >= 6) {
        const cap = document.createElementNS(SVG_NS, 'rect');
        cap.setAttribute('x', (bar.startX + 0.4).toFixed(1));
        cap.setAttribute('y', (y + 0.4).toFixed(2));
        cap.setAttribute('width', '2.0');
        cap.setAttribute('height', Math.max(1, h - 0.8).toFixed(2));
        cap.setAttribute('rx', '0.8');
        cap.setAttribute('fill', '#ffffff');
        cap.setAttribute('fill-opacity', '0.52');
        cap.setAttribute('pointer-events', 'none');
        barGroup.appendChild(cap);
      }

      // Finger indicator badge rendered cleanly over every bar
      let badgeRightEdge = bar.startX + 3.5;
      if (bar.finger) {
        const badgeSize =
          rowHeight >= 10.5
            ? Math.min(13.5, Math.max(9.2, h * 0.84))
            : Math.max(7.8, Math.min(10.2, rowHeight + 2.2));
        const halfB = badgeSize / 2;
        let bx =
          w >= badgeSize + 6
            ? bar.startX + Math.min(w * 0.42, halfB + 2.6)
            : bar.startX + w / 2;
        const by = y + h / 2;

        // Avoid overlap when two simultaneous notes sit a semitone or whole-step apart
        for (let guard = 0; guard < 3; guard++) {
          const collides = placedBadges.some(
            (p) => Math.abs(p.x - bx) < badgeSize - 0.5 && Math.abs(p.y - by) < badgeSize - 0.5,
          );
          if (!collides) break;
          if (bx + badgeSize + 1 <= bar.endX - 1.5) {
            bx += badgeSize + 1;
          } else {
            bx += 3.8;
          }
        }
        placedBadges.push({ x: bx, y: by });
        badgeRightEdge = bx + halfB + 3.2;

        const badge = document.createElementNS(SVG_NS, 'rect');
        badge.setAttribute('x', (bx - halfB).toFixed(1));
        badge.setAttribute('y', (by - halfB).toFixed(2));
        badge.setAttribute('width', badgeSize.toFixed(1));
        badge.setAttribute('height', badgeSize.toFixed(1));
        badge.setAttribute('rx', halfB.toFixed(1));
        badge.setAttribute('fill', badgeColor);
        badge.setAttribute('stroke', '#ffffff');
        badge.setAttribute('stroke-width', rowHeight >= 10 ? '1.0' : '0.85');
        fingerLayer.appendChild(badge);

        const fFont = Math.max(6.0, Math.min(9.5, badgeSize * 0.74));
        const fTxt = document.createElementNS(SVG_NS, 'text');
        fTxt.setAttribute('x', bx.toFixed(1));
        fTxt.setAttribute('y', (by + fFont * 0.35).toFixed(2));
        fTxt.setAttribute('text-anchor', 'middle');
        fTxt.setAttribute('font-size', fFont.toFixed(1));
        fTxt.setAttribute('font-weight', '800');
        fTxt.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
        fTxt.setAttribute('fill', '#ffffff');
        fTxt.textContent = bar.finger;
        fingerLayer.appendChild(fTxt);
      }

      // Optional subtle pitch label on wider sustained bars to the right of the finger badge
      if (rowHeight >= 4.4 && bar.endX - badgeRightEdge >= 18) {
        const fontSize = Math.max(5.8, Math.min(9.6, h * 0.72));
        const lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('x', badgeRightEdge.toFixed(1));
        lbl.setAttribute('y', (y + h / 2 + fontSize * 0.34).toFixed(2));
        lbl.setAttribute('font-size', fontSize.toFixed(1));
        lbl.setAttribute('font-weight', '700');
        lbl.setAttribute('font-family', 'system-ui, -apple-system, sans-serif');
        lbl.setAttribute('fill', '#ffffff');
        lbl.setAttribute('fill-opacity', '0.94');
        lbl.setAttribute('pointer-events', 'none');
        lbl.textContent = bar.pitchName;
        barGroup.appendChild(lbl);
      }

      // Hover tooltip with exact pitch, hand, measure & hold duration
      const durFmt = Number.isInteger(bar.durationBeats)
        ? `${bar.durationBeats}`
        : bar.durationBeats.toFixed(2).replace(/\.?0+$/, '');
      const tip = document.createElementNS(SVG_NS, 'title');
      tip.textContent = `${bar.pitchName} · ${bar.hand}${bar.finger ? ` (f.${bar.finger})` : ''} · ${durFmt} ${bar.durationBeats === 1 ? 'beat' : 'beats'} · m.${bar.measureNumber}`;
      barGroup.appendChild(tip);

      sysGroup.appendChild(barGroup);
    }

    sysGroup.appendChild(fingerLayer);

    // 5. Live synchronized playhead line (updated smoothly as cursor moves)
    const playhead = document.createElementNS(SVG_NS, 'line');
    playhead.setAttribute('class', 'clavier-pr-playhead');
    playhead.setAttribute('x1', gridLeftX.toFixed(1));
    playhead.setAttribute('x2', gridLeftX.toFixed(1));
    playhead.setAttribute('y1', (rollTopY - 2).toFixed(1));
    playhead.setAttribute('y2', (rollBottomY + 2).toFixed(1));
    playhead.setAttribute('stroke', '#0284c7');
    playhead.setAttribute('stroke-width', '2');
    playhead.setAttribute('stroke-linecap', 'round');
    playhead.setAttribute('opacity', '0');
    playhead.setAttribute('pointer-events', 'none');
    sysGroup.appendChild(playhead);

    // Subtle crisp outer border drawn on top so edges stay razor clean
    const outerStroke = document.createElementNS(SVG_NS, 'rect');
    outerStroke.setAttribute('x', kbX.toFixed(1));
    outerStroke.setAttribute('y', rollTopY.toFixed(1));
    outerStroke.setAttribute('width', (systemRightX - kbX).toFixed(1));
    outerStroke.setAttribute('height', totalHeight.toFixed(1));
    outerStroke.setAttribute('rx', '3');
    outerStroke.setAttribute('fill', 'none');
    outerStroke.setAttribute('stroke', '#94a3b8');
    outerStroke.setAttribute('stroke-width', '0.9');
    outerStroke.setAttribute('pointer-events', 'none');
    sysGroup.appendChild(outerStroke);

    layer.appendChild(sysGroup);

    renderedSystems.push({
      svg: sys.svg,
      measureNumbers: new Set(sys.measures.map((m) => m.measureNumber)),
      measures: sys.measures,
      rollTopY,
      rollBottomY,
      gridLeftX,
      systemRightX,
      playheadLine: playhead,
    });
  }

  // Sync SVG height tightly to the final system's Piano Roll (expanding if clipped,
  // or trimming excess blank OSMD bottom margin so single-row views don't scroll unnecessarily)
  for (const [svg, neededBottom] of maxNeededBottomBySvg.entries()) {
    const vbAttr = svg.getAttribute('viewBox');
    const hAttr = svg.getAttribute('height');
    if (!vbAttr || !hAttr) continue;
    const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
    const oldH = parseFloat(hAttr);
    if (parts.length !== 4 || !Number.isFinite(oldH) || parts[3] <= 0) continue;
    const [vx, vy, vw, vh] = parts;
    if (neededBottom > vh || vh > neededBottom + 6) {
      svg.setAttribute('data-clavier-orig-vb', vbAttr);
      svg.setAttribute('data-clavier-orig-h', hAttr);
      const scaleY = oldH / vh;
      const newVh = Math.ceil(neededBottom);
      const newH = Math.ceil(newVh * scaleY);
      svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${newVh}`);
      svg.setAttribute('height', String(newH));
    }
  }

  // Apply current accuracy marks & live pressed keys immediately
  updatePianoRollMarks(container, noteMarks);
  updatePianoRollPressedKeys(container, pressedMidis);

  return renderedSystems;
}

/**
 * Look-Ahead Sight-Reading Trainer: while playing, gently dims already-passed notes and the
 * currently entered beat column so the player's eyes naturally stay 1–2 beats ahead of their hands.
 * Runs cleanly on existing VexFlow SVG groups with zero OSMD re-engraving.
 */
function applyLookAheadOverlay(
  osmd: OpenSheetMusicDisplay,
  container: HTMLDivElement | null,
  enabled: boolean,
  isPlaying: boolean,
  cursorMeasureNumber: number | null,
  cursorBeatInMeasure: number,
): void {
  if (!container) return;

  // Always restore previously dimmed note elements cleanly when disabled or stopped
  if (!enabled || !isPlaying || cursorMeasureNumber === null) {
    container.querySelectorAll<SVGElement>('[data-clavier-lookahead-dim="1"]').forEach((el) => {
      el.style.opacity = '';
      el.removeAttribute('data-clavier-lookahead-dim');
    });
    return;
  }

  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        staffEntries?: Array<{
          relInMeasureTimestamp?: { RealValue?: number };
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return;

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow)) continue;
    for (const gm of measureRow) {
      if (!gm || typeof gm.MeasureNumber !== 'number' || !gm.staffEntries) continue;
      const mNum = gm.MeasureNumber;
      for (const se of gm.staffEntries) {
        const beat = (se.relInMeasureTimestamp?.RealValue ?? 0) * 4;
        // Dim notes already played AND the currently entered beat (training 1-2 beats look-ahead)
        const shouldDim =
          mNum < cursorMeasureNumber ||
          (mNum === cursorMeasureNumber && beat <= cursorBeatInMeasure + 0.04);
        if (!se.graphicalVoiceEntries) continue;
        for (const gve of se.graphicalVoiceEntries) {
          const el =
            gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
          if (!el) continue;
          if (shouldDim) {
            el.style.opacity = '0.18';
            el.setAttribute('data-clavier-lookahead-dim', '1');
          } else if (el.getAttribute('data-clavier-lookahead-dim') === '1') {
            el.style.opacity = '';
            el.removeAttribute('data-clavier-lookahead-dim');
          }
        }
      }
    }
  }
}

/**
 * Draws subtle relative interval leap callouts (e.g. "+3", "-5", "+8ve") on melodic leaps
 * >= 3 semitones to build intervallic sight-reading fluency without cluttering stepwise runs.
 * Lives in `.clavier-interval-layer` so toggling Intervals is instant with zero OSMD re-engraving.
 */
function applyIntervalCalloutsOverlay(
  osmd: OpenSheetMusicDisplay,
  container: HTMLDivElement | null,
  showIntervalTags: boolean,
  visibleRange?: { start: number; end: number } | null,
): void {
  if (!container) return;
  container.querySelectorAll('.clavier-interval-layer').forEach((el) => el.remove());
  if (!showIntervalTags) return;

  const graphic = osmd.GraphicSheet as unknown as {
    MeasureList?: Array<
      Array<{
        MeasureNumber?: number;
        staffEntries?: Array<{
          graphicalVoiceEntries?: Array<{
            vfStaveNote?: {
              getSVGElement?: () => SVGElement | null;
              attrs?: { el?: SVGElement | null };
            };
            notes?: Array<{
              sourceNote?: {
                Pitch?: { getHalfTone?: () => number };
                NoteTie?: { StartNote?: unknown };
                isRest?: () => boolean;
              };
              vfnote?: [
                { getSVGElement?: () => SVGElement | null; attrs?: { el?: SVGElement | null } },
                number,
              ];
            }>;
          }>;
        }>;
      }>
    >;
  };

  const measureList = graphic?.MeasureList;
  if (!Array.isArray(measureList)) return;

  const layerBySvg = new Map<SVGSVGElement, SVGGElement>();
  const getLayer = (svg: SVGSVGElement): SVGGElement => {
    let g = layerBySvg.get(svg);
    if (!g) {
      g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'clavier-interval-layer');
      g.setAttribute('pointer-events', 'none');
      svg.appendChild(g);
      layerBySvg.set(svg, g);
    }
    return g;
  };

  // Track previous melodic anchor pitch per staff index (0 = RH top voice, 1 = LH bass voice)
  const prevMidiByStaff = new Map<number, number>();
  const placedBoxesBySvg = new Map<
    SVGSVGElement,
    Array<{ x1: number; y1: number; x2: number; y2: number }>
  >();

  for (const measureRow of measureList) {
    if (!Array.isArray(measureRow)) continue;
    for (let staffIdx = 0; staffIdx < measureRow.length; staffIdx++) {
      const gm = measureRow[staffIdx];
      if (!gm || typeof gm.MeasureNumber !== 'number' || !gm.staffEntries) continue;
      if (visibleRange && (gm.MeasureNumber < visibleRange.start || gm.MeasureNumber > visibleRange.end)) {
        continue;
      }

      const isUpperStaff = staffIdx === 0;
      for (const se of gm.staffEntries) {
        if (!se.graphicalVoiceEntries) continue;

        // Collect all sounding noteheads at this beat on this staff; track the outer melody line
        // (highest note on treble staff, lowest note on bass staff) to keep callouts uncluttered
        let chosen: {
          midi: number;
          svg: SVGSVGElement;
          cx: number;
          topY: number;
          bottomY: number;
        } | null = null;

        for (const gve of se.graphicalVoiceEntries) {
          const gveEl =
            gve?.vfStaveNote?.getSVGElement?.() ?? gve?.vfStaveNote?.attrs?.el ?? null;
          if (!gve.notes) continue;
          for (const gNote of gve.notes) {
            if (gNote.sourceNote?.isRest?.()) continue;
            // Skip tied continuations
            const tieStart = gNote.sourceNote?.NoteTie?.StartNote;
            if (tieStart && tieStart !== gNote.sourceNote) continue;
            const halfTone = gNote.sourceNote?.Pitch?.getHalfTone?.();
            if (typeof halfTone !== 'number') continue;
            const midi = halfTone + 12;

            const vfTuple = gNote.vfnote;
            const noteSvg =
              vfTuple?.[0]?.getSVGElement?.() ?? vfTuple?.[0]?.attrs?.el ?? gveEl;
            const keyIndex = vfTuple?.[1] ?? 0;
            const ownerSvg = noteSvg?.ownerSVGElement ?? null;
            if (!noteSvg || !ownerSvg) continue;

            const heads = noteSvg.querySelectorAll('.vf-notehead');
            const headEl = heads[keyIndex] ?? heads[0];
            if (!headEl) continue;

            let bb: DOMRect;
            try {
              bb = (headEl as SVGGraphicsElement).getBBox();
            } catch {
              continue;
            }
            if (bb.width <= 0) continue;

            if (
              !chosen ||
              (isUpperStaff ? midi > chosen.midi : midi < chosen.midi)
            ) {
              chosen = {
                midi,
                svg: ownerSvg,
                cx: bb.x + bb.width / 2,
                topY: bb.y,
                bottomY: bb.y + bb.height,
              };
            }
          }
        }

        if (!chosen) continue;
        const prevMidi = prevMidiByStaff.get(staffIdx);
        prevMidiByStaff.set(staffIdx, chosen.midi);

        if (prevMidi === undefined) continue;
        const delta = chosen.midi - prevMidi;
        const label = formatIntervalLeapLabel(delta);
        if (!label) continue;

        const w = Math.max(17, label.length * 5.2 + 5);
        const h = 11.5;
        const bx = chosen.cx - w / 2;
        const by = delta > 0 ? chosen.topY - h - 3 : chosen.bottomY + 3;

        let placed = placedBoxesBySvg.get(chosen.svg);
        if (!placed) {
          placed = [];
          placedBoxesBySvg.set(chosen.svg, placed);
        }
        // Skip if colliding tightly with an immediately preceding callout badge
        const overlaps = placed.some(
          (p) => bx < p.x2 + 1.5 && bx + w > p.x1 - 1.5 && by < p.y2 + 1 && by + h > p.y1 - 1,
        );
        if (overlaps) continue;
        placed.push({ x1: bx, y1: by, x2: bx + w, y2: by + h });

        const layer = getLayer(chosen.svg);
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', bx.toFixed(1));
        rect.setAttribute('y', by.toFixed(1));
        rect.setAttribute('width', w.toFixed(1));
        rect.setAttribute('height', h.toFixed(1));
        rect.setAttribute('rx', '3');
        rect.setAttribute('fill', delta > 0 ? 'rgba(224, 242, 254, 0.92)' : 'rgba(243, 232, 255, 0.92)');
        rect.setAttribute('stroke', delta > 0 ? '#0284c7' : '#7c3aed');
        rect.setAttribute('stroke-width', '0.75');
        layer.appendChild(rect);

        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', chosen.cx.toFixed(1));
        text.setAttribute('y', (by + h - 2.6).toFixed(1));
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', '8.2');
        text.setAttribute('font-weight', '700');
        text.setAttribute('font-family', 'Inter, system-ui, sans-serif');
        text.setAttribute('fill', delta > 0 ? '#0369a1' : '#6d28d9');
        text.textContent = label;
        layer.appendChild(text);
      }
    }
  }
}

export const SheetMusicViewer: React.FC<SheetMusicViewerProps> = ({
  xmlText,
  startMeasure,
  endMeasure,
  focusLoopOnly,
  showScoreFingerings,
  showAutoFingering,
  showChordHints,
  showRomanNumerals,
  lookAheadMode,
  showIntervalTags = false,
  showPianoRoll,
  scoreNotes,
  scoreMeasures,
  colorMode,
  pressedMidis,
  chordSpans,
  highlightedPattern,
  handFilter,
  keyFifths,
  noteMarks,
  phantomNotes,
  zoom,
  cursorMeasureNumber,
  cursorBeatInMeasure,
  isPlaying,
  onSeekToPosition,
}) => {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const isReadyRef = useRef(false);
  const cursorStepsRef = useRef<Array<{ measure: number; beat: number }>>([]);
  const clickableTargetsRef = useRef<ClickableNoteTarget[]>([]);
  const pianoRollSystemsRef = useRef<RenderedPianoRollSystem[]>([]);
  const currentStepIdxRef = useRef<number>(-1);
  const lastScrolledSystemRef = useRef<number | null>(null);
  const onSeekRef = useRef(onSeekToPosition);
  onSeekRef.current = onSeekToPosition;
  const [activeChordPopover, setActiveChordPopover] = useState<{
    idx: number;
    breakdown: ChordBreakdown;
    left: number;
    top: number;
  } | null>(null);
  const noteMarksRef = useRef(noteMarks);
  noteMarksRef.current = noteMarks;
  const phantomNotesRef = useRef(phantomNotes);
  phantomNotesRef.current = phantomNotes;
  const keyFifthsRef = useRef(keyFifths);
  keyFifthsRef.current = keyFifths;
  const showChordHintsRef = useRef(showChordHints);
  showChordHintsRef.current = showChordHints;
  const showRomanNumeralsRef = useRef(showRomanNumerals);
  showRomanNumeralsRef.current = showRomanNumerals;
  const showIntervalTagsRef = useRef(showIntervalTags);
  showIntervalTagsRef.current = showIntervalTags;
  const showPianoRollRef = useRef(showPianoRoll);
  showPianoRollRef.current = showPianoRoll;
  const scoreNotesRef = useRef(scoreNotes);
  scoreNotesRef.current = scoreNotes;
  const scoreMeasuresRef = useRef(scoreMeasures);
  scoreMeasuresRef.current = scoreMeasures;
  const colorModeRef = useRef(colorMode);
  colorModeRef.current = colorMode;
  const showAutoFingeringRef = useRef(showAutoFingering);
  showAutoFingeringRef.current = showAutoFingering;
  const pressedMidisRef = useRef(pressedMidis);
  pressedMidisRef.current = pressedMidis;
  const cursorMeasureRef = useRef(cursorMeasureNumber);
  cursorMeasureRef.current = cursorMeasureNumber;
  const cursorBeatRef = useRef(cursorBeatInMeasure);
  cursorBeatRef.current = cursorBeatInMeasure;
  const chordSpansRef = useRef(chordSpans);
  chordSpansRef.current = chordSpans;
  const highlightedPatternRef = useRef(highlightedPattern);
  highlightedPatternRef.current = highlightedPattern;
  const focusLoopOnlyRef = useRef(focusLoopOnly);
  focusLoopOnlyRef.current = focusLoopOnly;
  const startMeasureRef = useRef(startMeasure);
  startMeasureRef.current = startMeasure;
  const endMeasureRef = useRef(endMeasure);
  endMeasureRef.current = endMeasure;
  const [renderError, setRenderError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [stageHeightPx, setStageHeightPx] = useState<number>(440);
  const stageHeightPxRef = useRef(stageHeightPx);
  stageHeightPxRef.current = stageHeightPx;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // Observe `.sheet-stage` height when Piano Roll is active so each row's Piano Roll
  // expands dynamically to fill the space between the sheet row and the keyboard below.
  useEffect(() => {
    if (!showPianoRoll) return;
    const stageEl = containerRef.current?.closest('.sheet-stage') as HTMLElement | null;
    if (!stageEl) return;

    const measureNow = () => {
      const h = Math.round(stageEl.clientHeight);
      if (h > 140) {
        setStageHeightPx((prev) => (Math.abs(h - prev) >= 18 ? h : prev));
      }
    };
    measureNow();

    let timer: number | null = null;
    const ro = new ResizeObserver(() => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(measureNow, 160);
    });
    ro.observe(stageEl);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [showPianoRoll]);

  // Load and render score when xmlText, zoom, or focus range changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !xmlText) return;

    let cancelled = false;
    setLoading(true);
    setRenderError(null);
    isReadyRef.current = false;
    cursorStepsRef.current = [];
    clickableTargetsRef.current = [];
    pianoRollSystemsRef.current = [];
    currentStepIdxRef.current = -1;
    lastScrolledSystemRef.current = null;

    container.innerHTML = '';

    const osmd = new OpenSheetMusicDisplay(container, {
      autoResize: true,
      backend: 'svg',
      drawTitle: false,
      drawSubtitle: false,
      drawComposer: false,
      drawCredits: false,
      drawLyricist: false,
      drawMeasureNumbers: true,
      drawMeasureNumbersOnlyAtSystemStart: false,
      drawPartNames: true,
      drawFingerings: showScoreFingerings,
      fingeringPosition: 'above',
      // Use our own container-scoped smooth auto-scroll instead of OSMD's window-level followCursor
      followCursor: false,
      disableCursor: false,
      drawFromMeasureNumber: focusLoopOnly ? startMeasure : 1,
      drawUpToMeasureNumber: focusLoopOnly ? endMeasure : Number.MAX_SAFE_INTEGER,
      cursorsOptions: [
        {
          type: 0,
          color: '#38bdf8',
          alpha: 0.32,
          follow: false,
        },
      ],
    });

    osmdRef.current = osmd;

    (async () => {
      try {
        await osmd.load(xmlText);
        if (cancelled) return;
        // Place all fingerings cleanly above each clef/staff, stacked vertically for chords
        osmd.EngravingRules.RenderFingerings = showScoreFingerings;
        osmd.EngravingRules.FingeringPosition = PLACEMENT_ABOVE;
        osmd.EngravingRules.FingeringPositionFromXML = false;
        osmd.EngravingRules.FingeringInsideStafflines = false;
        osmd.EngravingRules.FingeringTextSize = 1.55;
        osmd.EngravingRules.FingeringOffsetY = 0.15;
        osmd.EngravingRules.FingeringPaddingY = -0.1;
        // Leave clean headroom above systems so tempo headings + arched chord hints never crowd the staff above
        osmd.EngravingRules.PageTopMargin = Math.max(osmd.EngravingRules.PageTopMargin, 5.8);
        if (showPianoRoll) {
          const liveStageEl = container.closest('.sheet-stage') as HTMLElement | null;
          const measuredStageH =
            liveStageEl && liveStageEl.clientHeight > 140
              ? liveStageEl.clientHeight
              : stageHeightPxRef.current;
          const targetRollSvg = computeTargetPianoRollHeightSvg(measuredStageH, zoom, handFilter);
          const rollUnits = targetRollSvg / 10;
          osmd.EngravingRules.MinSkyBottomDistBetweenSystems = Math.max(
            osmd.EngravingRules.MinSkyBottomDistBetweenSystems,
            rollUnits + 5.2,
          );
          osmd.EngravingRules.MinimumDistanceBetweenSystems = Math.max(
            osmd.EngravingRules.MinimumDistanceBetweenSystems,
            rollUnits + 7.0,
          );
          osmd.EngravingRules.PageBottomMargin = Math.max(
            osmd.EngravingRules.PageBottomMargin,
            rollUnits + 1.8,
          );
        } else {
          osmd.EngravingRules.MinSkyBottomDistBetweenSystems = Math.max(
            osmd.EngravingRules.MinSkyBottomDistBetweenSystems,
            5.0,
          );
        }
        osmd.zoom = zoom;

        // Preserve hand coloring, text de-overlap, chord arches, piano roll & note feedback across autoResize re-renders
        const baseRender = osmd.render.bind(osmd);
        osmd.render = () => {
          baseRender();
          if (showScoreFingerings) {
            colorizeSheetFingerings(osmd, handFilter);
          }
          resolveOsmdTextOverlaps(container);
          const visRange = focusLoopOnlyRef.current
            ? { start: startMeasureRef.current, end: endMeasureRef.current }
            : null;
          applyChordHintsOverlay(
            osmd,
            container,
            chordSpansRef.current,
            showChordHintsRef.current,
            showRomanNumeralsRef.current,
            visRange,
          );
          applyIntervalCalloutsOverlay(
            osmd,
            container,
            showIntervalTagsRef.current,
            visRange,
          );
          applyPatternHighlightOverlay(
            osmd,
            container,
            highlightedPatternRef.current,
            visRange,
          );
          applyNoteFeedbackOverlay(
            osmd,
            container,
            noteMarksRef.current,
            phantomNotesRef.current,
            handFilter,
            keyFifthsRef.current,
          );
          pianoRollSystemsRef.current = applyPianoRollOverlay(
            osmd,
            container,
            showPianoRollRef.current,
            scoreNotesRef.current,
            scoreMeasuresRef.current,
            colorModeRef.current,
            showAutoFingeringRef.current,
            noteMarksRef.current,
            pressedMidisRef.current,
            zoomRef.current,
            stageHeightPxRef.current,
            visRange,
          );
          updatePianoRollPlayhead(
            pianoRollSystemsRef.current,
            cursorMeasureRef.current,
            cursorBeatRef.current,
            indexMeasuresByNumber(scoreMeasuresRef.current),
          );
          clickableTargetsRef.current = collectClickableNoteTargets(osmd, visRange);
        };

        osmd.render();
        if (cancelled) return;
        if (osmd.cursor) {
          // Pre-index all cursor positions once so playback always locks onto the
          // exact FLOOR position (currently playing note) without jumping a beat ahead.
          const steps: Array<{ measure: number; beat: number }> = [];
          osmd.cursor.reset();
          let guard = 0;
          while (!osmd.cursor.iterator.EndReached && guard < 12000) {
            guard++;
            const cm = osmd.cursor.iterator.CurrentMeasure;
            if (cm) {
              const relWhole =
                osmd.cursor.iterator.CurrentRelativeInMeasureTimestamp?.RealValue ?? 0;
              steps.push({
                measure: cm.MeasureNumber,
                beat: Math.max(0, relWhole * 4),
              });
            }
            osmd.cursor.next();
          }
          cursorStepsRef.current = steps;
          osmd.cursor.reset();
          osmd.cursor.show();
          currentStepIdxRef.current = 0;
        }
        isReadyRef.current = true;
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setRenderError(err instanceof Error ? err.message : 'Failed to render sheet music');
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      isReadyRef.current = false;
      osmd.AutoResizeEnabled = false;
    };
  }, [
    xmlText,
    zoom,
    showScoreFingerings,
    showPianoRoll,
    showPianoRoll ? stageHeightPx : 0,
    handFilter,
    focusLoopOnly,
    focusLoopOnly ? startMeasure : 0,
    focusLoopOnly ? endMeasure : 0,
  ]);

  // Synchronize OSMD cursor to the EXACT currently playing position (FLOOR <= target beat)
  // and smoothly keep the active system vertically framed inside `.sheet-stage` with look-ahead room below.
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current || !osmd.cursor) return;
    if (cursorMeasureNumber === null) return;

    const steps = cursorStepsRef.current;
    if (steps.length === 0) return;

    const EPS = 0.025;
    // Find the LAST cursor step with (measure, beat) <= (cursorMeasureNumber, cursorBeatInMeasure + EPS)
    let targetIdx = 0;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (
        s.measure < cursorMeasureNumber ||
        (s.measure === cursorMeasureNumber && s.beat <= cursorBeatInMeasure + EPS)
      ) {
        targetIdx = i;
      } else {
        break;
      }
    }

    const cursor = osmd.cursor;
    if (targetIdx !== currentStepIdxRef.current) {
      if (currentStepIdxRef.current < 0 || targetIdx < currentStepIdxRef.current) {
        cursor.reset();
        for (let i = 0; i < targetIdx && !cursor.iterator.EndReached; i++) {
          cursor.next();
        }
      } else {
        const delta = targetIdx - currentStepIdxRef.current;
        for (let i = 0; i < delta && !cursor.iterator.EndReached; i++) {
          cursor.next();
        }
      }

      cursor.show();
      currentStepIdxRef.current = targetIdx;
    }

    // Auto-scroll `.sheet-stage` smoothly so the active system stays in the upper reading zone
    // (leaving the upcoming system visible below for sight-reading ahead!) without scrolling the page.
    const container = containerRef.current;
    const scrollParent = container?.closest('.sheet-stage') as HTMLElement | null;
    const cursorEl = cursor.cursorElement as HTMLElement | undefined;
    if (!scrollParent || !cursorEl) return;

    const parentRect = scrollParent.getBoundingClientRect();
    const cursorRect = cursorEl.getBoundingClientRect();
    if (cursorRect.height <= 0 || parentRect.height <= 0) return;

    const cursorTopRel = cursorRect.top - parentRect.top;
    const cursorBottomRel = cursorRect.bottom - parentRect.top;
    const cursorTopInScroll = scrollParent.scrollTop + cursorTopRel;
    const systemBucket = Math.round(cursorTopInScroll / 32);

    const switchedSystem =
      lastScrolledSystemRef.current !== null && systemBucket !== lastScrolledSystemRef.current;

    if (showPianoRoll) {
      // Single-row study framing: keep the active grand staff right near the top of `.sheet-stage`
      // so its full-height Piano Roll fills the space down to the keyboard section cleanly.
      const idealTopMargin = showChordHintsRef.current ? 40 : 22;
      const activeRollSys = pianoRollSystemsRef.current.find((s) =>
        s.measureNumbers.has(cursorMeasureNumber),
      );
      let rollClippedBottom = false;
      if (activeRollSys) {
        const svgRect = activeRollSys.svg.getBoundingClientRect();
        const vbH = activeRollSys.svg.viewBox?.baseVal?.height;
        if (vbH && vbH > 0 && svgRect.height > 0) {
          const scaleY = svgRect.height / vbH;
          const rollBottomRel = svgRect.top + activeRollSys.rollBottomY * scaleY - parentRect.top;
          rollClippedBottom = rollBottomRel > parentRect.height - 2;
        }
      }
      const isClippedTop = cursorTopRel < 10;
      const misalignedInitial =
        lastScrolledSystemRef.current === null && Math.abs(cursorTopRel - idealTopMargin) > 24;

      if (switchedSystem || isClippedTop || rollClippedBottom || misalignedInitial) {
        const targetTop = Math.max(0, cursorTopInScroll - idealTopMargin);
        scrollParent.scrollTo({
          top: targetTop,
          behavior: misalignedInitial ? 'auto' : 'smooth',
        });
        lastScrolledSystemRef.current = systemBucket;
      } else if (lastScrolledSystemRef.current === null) {
        lastScrolledSystemRef.current = systemBucket;
      }
    } else {
      const idealTopMargin = Math.max(20, Math.min(68, parentRect.height * 0.16));
      const isClippedTop = cursorTopRel < 14;
      const isTooLow = cursorBottomRel > parentRect.height * 0.68;

      if (isClippedTop || isTooLow || (switchedSystem && cursorTopRel > parentRect.height * 0.34)) {
        const targetTop = Math.max(0, cursorTopInScroll - idealTopMargin);
        scrollParent.scrollTo({
          top: targetTop,
          behavior: 'smooth',
        });
        lastScrolledSystemRef.current = systemBucket;
      } else if (lastScrolledSystemRef.current === null) {
        lastScrolledSystemRef.current = systemBucket;
      }
    }
  }, [cursorMeasureNumber, cursorBeatInMeasure, showPianoRoll, loading]);

  // Synchronize Piano Roll playhead line smoothly with the active measure/beat
  useEffect(() => {
    if (!showPianoRoll || !isReadyRef.current) return;
    updatePianoRollPlayhead(
      pianoRollSystemsRef.current,
      cursorMeasureNumber,
      cursorBeatInMeasure,
      indexMeasuresByNumber(scoreMeasures),
    );
  }, [showPianoRoll, cursorMeasureNumber, cursorBeatInMeasure, scoreMeasures, loading]);

  // Rebuild Piano Roll SVG overlay when active voices/notes, color mode, or fingering toggle change
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current) return;
    pianoRollSystemsRef.current = applyPianoRollOverlay(
      osmd,
      containerRef.current,
      showPianoRoll,
      scoreNotes,
      scoreMeasures,
      colorMode,
      showAutoFingering,
      noteMarksRef.current,
      pressedMidisRef.current,
      zoom,
      stageHeightPx,
      focusLoopOnly ? { start: startMeasure, end: endMeasure } : null,
    );
    updatePianoRollPlayhead(
      pianoRollSystemsRef.current,
      cursorMeasureRef.current,
      cursorBeatRef.current,
      indexMeasuresByNumber(scoreMeasures),
    );
  }, [
    showPianoRoll,
    scoreNotes,
    scoreMeasures,
    colorMode,
    showAutoFingering,
    zoom,
    stageHeightPx,
    focusLoopOnly,
    startMeasure,
    endMeasure,
    loading,
  ]);

  // Highlight live pressed MIDI keys on each system's vertical mini keyboard
  useEffect(() => {
    if (!showPianoRoll || !isReadyRef.current) return;
    updatePianoRollPressedKeys(containerRef.current, pressedMidis);
  }, [showPianoRoll, pressedMidis, loading]);

  // Apply arched harmonic chord hints without re-engraving OSMD
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current) return;
    applyChordHintsOverlay(
      osmd,
      containerRef.current,
      chordSpans,
      showChordHints,
      showRomanNumerals,
      focusLoopOnly ? { start: startMeasure, end: endMeasure } : null,
    );
  }, [chordSpans, showChordHints, showRomanNumerals, focusLoopOnly, startMeasure, endMeasure, loading]);

  // Apply Look-Ahead sight-reading veil (dims already-played notes & current beat while playing)
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current) return;
    applyLookAheadOverlay(
      osmd,
      containerRef.current,
      lookAheadMode,
      isPlaying,
      cursorMeasureNumber,
      cursorBeatInMeasure,
    );
  }, [lookAheadMode, isPlaying, cursorMeasureNumber, cursorBeatInMeasure, loading]);

  // Apply Interval Leap Callout badges (+3, -5, +8ve) without re-engraving OSMD
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current) return;
    applyIntervalCalloutsOverlay(
      osmd,
      containerRef.current,
      showIntervalTags,
      focusLoopOnly ? { start: startMeasure, end: endMeasure } : null,
    );
  }, [showIntervalTags, focusLoopOnly, startMeasure, endMeasure, loading]);

  // Apply pattern/section highlight wash without re-engraving OSMD
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current) return;
    applyPatternHighlightOverlay(
      osmd,
      containerRef.current,
      highlightedPattern,
      focusLoopOnly ? { start: startMeasure, end: endMeasure } : null,
    );
  }, [highlightedPattern, focusLoopOnly, startMeasure, endMeasure, loading]);

  // Apply live notehead accuracy colors & phantom misplayed notes without re-engraving OSMD
  useEffect(() => {
    const osmd = osmdRef.current;
    if (!osmd || !isReadyRef.current) return;
    applyNoteFeedbackOverlay(
      osmd,
      containerRef.current,
      noteMarks,
      phantomNotes,
      handFilter,
      keyFifths,
    );
    if (showPianoRoll) {
      updatePianoRollMarks(containerRef.current, noteMarks);
    }
  }, [noteMarks, phantomNotes, handFilter, keyFifths, showPianoRoll, loading]);

  // Close chord info popover when piece/chord visibility changes or Escape is pressed
  useEffect(() => {
    setActiveChordPopover(null);
  }, [xmlText, showChordHints, focusLoopOnly, startMeasure, endMeasure]);

  useEffect(() => {
    if (!activeChordPopover) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setActiveChordPopover(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeChordPopover]);

  const previewChordAudio = (midis: number[]) => {
    audioEngine.ensureContext();
    const now = audioEngine.getCurrentTime() + 0.02;
    midis.forEach((midi, i) => {
      audioEngine.scheduleNote(midi, now + i * 0.06, 0.95, 0.62);
    });
  };

  // Click a chord arch pill to inspect its constituent notes, OR click any note to move the cursor
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const targetEl = e.target as Element | null;

    // 1. Check if the user clicked a chord marker pill (e.g. "C maj", "D min7/C")
    const chordBtn = targetEl?.closest('.clavier-chord-pill-btn') as Element | null;
    if (chordBtn) {
      const idx = Number(chordBtn.getAttribute('data-chord-idx'));
      const sp = Number.isFinite(idx) ? chordSpans[idx] : undefined;
      if (sp) {
        if (activeChordPopover && activeChordPopover.idx === idx) {
          setActiveChordPopover(null);
          return;
        }
        const shellEl = shellRef.current;
        const shellRect = shellEl?.getBoundingClientRect();
        const btnRect = chordBtn.getBoundingClientRect();
        const popW = 248;
        const rawLeft = shellRect ? btnRect.left - shellRect.left + btnRect.width / 2 - popW / 2 : 16;
        const maxLeft = shellRect ? Math.max(8, shellRect.width - popW - 8) : rawLeft;
        const left = Math.max(8, Math.min(maxLeft, rawLeft));
        const top = shellRect ? btnRect.bottom - shellRect.top + 8 : 48;

        setActiveChordPopover({
          idx,
          breakdown: describeChordSpan(sp, keyFifths),
          left,
          top,
        });
        return;
      }
    }

    // Dismiss any open chord popover when clicking elsewhere on the sheet
    if (activeChordPopover) {
      setActiveChordPopover(null);
    }

    const seek = onSeekRef.current;
    if (!seek || !isReadyRef.current) return;
    const targets = clickableTargetsRef.current;
    if (targets.length === 0) return;

    const svg = targetEl?.closest('svg') as SVGSVGElement | null;
    if (!svg) return;

    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());

    const inSvg = targets.filter((t) => t.svg === svg);
    if (inSvg.length === 0) return;

    // Match either a Piano Roll strip click OR the grand-staff vertical band containing the click
    const matchedRollSys = pianoRollSystemsRef.current.find(
      (sys) => sys.svg === svg && svgPt.y >= sys.rollTopY - 4 && svgPt.y <= sys.rollBottomY + 4,
    );
    const inBand = matchedRollSys
      ? inSvg.filter((t) => matchedRollSys.measureNumbers.has(t.measureNumber))
      : inSvg.filter((t) => svgPt.y >= t.topY - 36 && svgPt.y <= t.bottomY + 36);
    const candidates = inBand.length > 0 ? inBand : inSvg;

    let best: ClickableNoteTarget | null = null;
    let bestScore = Infinity;
    for (const t of candidates) {
      const dx = Math.abs(svgPt.x - t.cx);
      const midY = (t.topY + t.bottomY) / 2;
      const dy = inBand.length > 0 ? 0 : Math.abs(svgPt.y - midY);
      const score = dx + dy * 4;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }

    if (best && Math.abs(svgPt.x - best.cx) <= 95) {
      seek(best.measureNumber, best.beatInMeasure);
    }
  };

  // Compact 1-octave keyboard geometry (7 white keys C..B + 5 black keys) for the chord popover
  const MINI_WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];
  const MINI_BLACK_KEYS: Array<{ pc: number; leftPct: number }> = [
    { pc: 1, leftPct: 10.2 },
    { pc: 3, leftPct: 24.5 },
    { pc: 6, leftPct: 53.0 },
    { pc: 8, leftPct: 67.3 },
    { pc: 10, leftPct: 81.6 },
  ];

  return (
    <div ref={shellRef} className="sheet-viewer-shell">
      {loading && (
        <div className="sheet-overlay-msg">Engraving sheet music...</div>
      )}
      {renderError && (
        <div className="sheet-overlay-msg error">Sheet render error: {renderError}</div>
      )}
      <div
        ref={containerRef}
        className="sheet-canvas clickable-sheet"
        onClick={handleCanvasClick}
        title="Click any note to move the cursor, or click a chord marker to see its notes"
      />
      {activeChordPopover && (
        <div
          className="chord-info-popover"
          style={{ left: activeChordPopover.left, top: activeChordPopover.top }}
          role="dialog"
          aria-label={`Chord notes for ${activeChordPopover.breakdown.label}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="chord-pop-header">
            <div>
              <strong className="chord-pop-symbol">
                {activeChordPopover.breakdown.romanLabel
                  ? `${activeChordPopover.breakdown.romanLabel} · ${activeChordPopover.breakdown.label}`
                  : activeChordPopover.breakdown.label}
              </strong>
              <span className="chord-pop-fullname">{activeChordPopover.breakdown.fullName}</span>
            </div>
            <div className="chord-pop-actions">
              <button
                type="button"
                className="chord-pop-btn"
                onClick={() => previewChordAudio(activeChordPopover.breakdown.previewMidis)}
                title="Hear this chord"
              >
                <Volume2 size={13} />
              </button>
              <button
                type="button"
                className="chord-pop-btn"
                onClick={() => setActiveChordPopover(null)}
                title="Close (Esc)"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          <div className="chord-pop-tones">
            {activeChordPopover.breakdown.tones.map((t) => (
              <span
                key={`${t.pc}_${t.degree}`}
                className={`chord-tone-chip ${t.isRoot ? 'is-root' : ''}`}
              >
                <strong>{t.name}</strong>
                <span className="chord-tone-deg">{t.degree}</span>
              </span>
            ))}
          </div>

          {activeChordPopover.breakdown.bassNote && (
            <div className="chord-pop-bass">
              {activeChordPopover.breakdown.bassNote.inversionLabel}
            </div>
          )}

          <div className="chord-mini-kb" aria-hidden="true">
            {MINI_WHITE_PCS.map((pc) => {
              const tone = activeChordPopover.breakdown.tones.find((t) => t.pc === pc);
              const isPedal =
                !tone &&
                activeChordPopover.breakdown.bassNote?.isPedal &&
                activeChordPopover.breakdown.bassNote.pc === pc;
              return (
                <div
                  key={pc}
                  className={`mini-key-white ${
                    tone?.isRoot
                      ? 'is-root'
                      : tone
                        ? 'is-tone'
                        : isPedal
                          ? 'is-pedal'
                          : ''
                  }`}
                >
                  {(tone || isPedal) && (
                    <span>{tone ? tone.name : activeChordPopover.breakdown.bassNote?.name}</span>
                  )}
                </div>
              );
            })}
            {MINI_BLACK_KEYS.map(({ pc, leftPct }) => {
              const tone = activeChordPopover.breakdown.tones.find((t) => t.pc === pc);
              const isPedal =
                !tone &&
                activeChordPopover.breakdown.bassNote?.isPedal &&
                activeChordPopover.breakdown.bassNote.pc === pc;
              return (
                <div
                  key={pc}
                  style={{ left: `${leftPct}%` }}
                  className={`mini-key-black ${
                    tone?.isRoot
                      ? 'is-root'
                      : tone
                        ? 'is-tone'
                        : isPedal
                          ? 'is-pedal'
                          : ''
                  }`}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
