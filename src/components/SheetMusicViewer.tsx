import React, { useEffect, useRef, useState } from 'react';
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import {
  Hand,
  HandFilter,
  SheetHoldStatus,
  SheetNoteMark,
  SheetNoteStatus,
  SheetPhantomNote,
} from '../types/music';

const SCORE_RH_FINGER_COLOR = '#0284c7'; // Crisp sky-blue on white paper (matches RH)
const SCORE_LH_FINGER_COLOR = '#7c3aed'; // Crisp violet on white paper (matches LH)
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
  handFilter: HandFilter;
  keyFifths: number;
  noteMarks: SheetNoteMark[];
  phantomNotes: SheetPhantomNote[];
  zoom: number;
  cursorMeasureNumber: number | null;
  cursorBeatInMeasure: number;
  isPlaying: boolean;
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
              const status =
                markMap.get(`${mNum}:${beatKey}:${midi}`) ??
                markMap.get(`${mNum}:${beatKey - 1}:${midi}`) ??
                markMap.get(`${mNum}:${beatKey + 1}:${midi}`);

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

export const SheetMusicViewer: React.FC<SheetMusicViewerProps> = ({
  xmlText,
  startMeasure,
  endMeasure,
  focusLoopOnly,
  showScoreFingerings,
  handFilter,
  keyFifths,
  noteMarks,
  phantomNotes,
  zoom,
  cursorMeasureNumber,
  cursorBeatInMeasure,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const isReadyRef = useRef(false);
  const cursorStepsRef = useRef<Array<{ measure: number; beat: number }>>([]);
  const currentStepIdxRef = useRef<number>(-1);
  const lastScrolledSystemRef = useRef<number | null>(null);
  const noteMarksRef = useRef(noteMarks);
  noteMarksRef.current = noteMarks;
  const phantomNotesRef = useRef(phantomNotes);
  phantomNotesRef.current = phantomNotes;
  const keyFifthsRef = useRef(keyFifths);
  keyFifthsRef.current = keyFifths;
  const [renderError, setRenderError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Load and render score when xmlText, zoom, or focus range changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !xmlText) return;

    let cancelled = false;
    setLoading(true);
    setRenderError(null);
    isReadyRef.current = false;
    cursorStepsRef.current = [];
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
        osmd.zoom = zoom;

        // Preserve hand coloring & note feedback overlay across autoResize re-renders as well as initial render
        const baseRender = osmd.render.bind(osmd);
        osmd.render = () => {
          baseRender();
          if (showScoreFingerings) {
            colorizeSheetFingerings(osmd, handFilter);
          }
          applyNoteFeedbackOverlay(
            osmd,
            container,
            noteMarksRef.current,
            phantomNotesRef.current,
            handFilter,
            keyFifthsRef.current,
          );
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

    const idealTopMargin = Math.max(20, Math.min(68, parentRect.height * 0.16));
    const isClippedTop = cursorTopRel < 14;
    const isTooLow = cursorBottomRel > parentRect.height * 0.68;
    const switchedSystem =
      lastScrolledSystemRef.current !== null && systemBucket !== lastScrolledSystemRef.current;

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
  }, [cursorMeasureNumber, cursorBeatInMeasure, loading]);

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
  }, [noteMarks, phantomNotes, handFilter, keyFifths, loading]);

  return (
    <div className="sheet-viewer-shell">
      {loading && (
        <div className="sheet-overlay-msg">Engraving sheet music...</div>
      )}
      {renderError && (
        <div className="sheet-overlay-msg error">Sheet render error: {renderError}</div>
      )}
      <div ref={containerRef} className="sheet-canvas" />
    </div>
  );
};
