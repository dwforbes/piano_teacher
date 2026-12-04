import React, { useEffect, useRef, useState } from 'react';
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';

const SCORE_RH_FINGER_COLOR = '#0284c7'; // Crisp sky-blue on white paper (matches RH)
const SCORE_LH_FINGER_COLOR = '#7c3aed'; // Crisp violet on white paper (matches LH)
const PLACEMENT_ABOVE = 0; // OSMD PlacementEnum.Above

interface SheetMusicViewerProps {
  xmlText: string;
  startMeasure: number;
  endMeasure: number;
  focusLoopOnly: boolean;
  showScoreFingerings: boolean;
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
function colorizeSheetFingerings(osmd: OpenSheetMusicDisplay): void {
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
      const isRh = totalStaves <= 1 ? true : staffIdx < Math.ceil(totalStaves / 2);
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

export const SheetMusicViewer: React.FC<SheetMusicViewerProps> = ({
  xmlText,
  startMeasure,
  endMeasure,
  focusLoopOnly,
  showScoreFingerings,
  zoom,
  cursorMeasureNumber,
  cursorBeatInMeasure,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const isReadyRef = useRef(false);
  const cursorStepsRef = useRef<Array<{ measure: number; beat: number }>>([]);
  const currentStepIdxRef = useRef<number>(-1);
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
      followCursor: !focusLoopOnly,
      disableCursor: false,
      drawFromMeasureNumber: focusLoopOnly ? startMeasure : 1,
      drawUpToMeasureNumber: focusLoopOnly ? endMeasure : Number.MAX_SAFE_INTEGER,
      cursorsOptions: [
        {
          type: 0,
          color: '#38bdf8',
          alpha: 0.32,
          follow: !focusLoopOnly,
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

        // Preserve hand coloring across autoResize re-renders as well as initial render
        const baseRender = osmd.render.bind(osmd);
        osmd.render = () => {
          baseRender();
          if (showScoreFingerings) {
            colorizeSheetFingerings(osmd);
          }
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
    focusLoopOnly,
    focusLoopOnly ? startMeasure : 0,
    focusLoopOnly ? endMeasure : 0,
  ]);

  // Synchronize OSMD cursor to the EXACT currently playing position (FLOOR <= target beat)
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

    if (targetIdx === currentStepIdxRef.current) return;

    const cursor = osmd.cursor;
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
  }, [cursorMeasureNumber, cursorBeatInMeasure, loading]);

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
