import React, { useEffect, useRef, useState } from 'react';
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';

interface SheetMusicViewerProps {
  xmlText: string;
  startMeasure: number;
  endMeasure: number;
  focusLoopOnly: boolean;
  zoom: number;
  cursorMeasureNumber: number | null;
  cursorBeatInMeasure: number;
  isPlaying: boolean;
}

export const SheetMusicViewer: React.FC<SheetMusicViewerProps> = ({
  xmlText,
  startMeasure,
  endMeasure,
  focusLoopOnly,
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
        osmd.zoom = zoom;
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
    };
  }, [xmlText, zoom, focusLoopOnly, focusLoopOnly ? startMeasure : 0, focusLoopOnly ? endMeasure : 0]);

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
