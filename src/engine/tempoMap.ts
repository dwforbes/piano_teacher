import { TempoEvent } from '../types/music';

/**
 * Piecewise-constant tempo map that converts exact musical beats <-> wall-clock seconds,
 * supporting mid-piece tempo changes (Largo, stretto, rit., a tempo, smorzando) while
 * cleanly scaling by the user's Tempo % slider (`tempoScale`, e.g. 0.65 for 65%).
 */
export class TempoMap {
  private segments: Array<{ startBeat: number; startSec: number; bpm: number }> = [];
  private loopStartBeat: number;

  constructor(params: {
    loopStartBeat: number;
    defaultBpm: number;
    tempoScale: number; // e.g. 0.25..1.20
    tempoEvents: TempoEvent[];
    useVariableTempo: boolean;
  }) {
    this.loopStartBeat = params.loopStartBeat;
    const scale = Math.max(0.2, params.tempoScale);

    if (!params.useVariableTempo || params.tempoEvents.length === 0) {
      this.segments = [
        {
          startBeat: params.loopStartBeat,
          startSec: 0,
          bpm: Math.max(18, params.defaultBpm * scale),
        },
      ];
      return;
    }

    const sorted = [...params.tempoEvents].sort((a, b) => a.beat - b.beat);

    // Determine effective BPM right at loopStartBeat
    let startBpm = params.defaultBpm;
    for (const ev of sorted) {
      if (ev.beat <= params.loopStartBeat + 1e-4) {
        startBpm = ev.bpm;
      } else {
        break;
      }
    }

    const segs: Array<{ startBeat: number; startSec: number; bpm: number }> = [
      {
        startBeat: params.loopStartBeat,
        startSec: 0,
        bpm: Math.max(18, startBpm * scale),
      },
    ];

    for (const ev of sorted) {
      if (ev.beat <= params.loopStartBeat + 1e-4) continue;
      const prev = segs[segs.length - 1];
      const nextBpm = Math.max(18, ev.bpm * scale);
      if (Math.abs(nextBpm - prev.bpm) < 0.2) continue;
      const dtBeats = ev.beat - prev.startBeat;
      const nextStartSec = prev.startSec + dtBeats * (60 / prev.bpm);
      segs.push({
        startBeat: ev.beat,
        startSec: nextStartSec,
        bpm: nextBpm,
      });
    }

    this.segments = segs;
  }

  /** Converts a score beat (>= loopStartBeat) to seconds relative to loop start */
  public beatToSeconds(beat: number): number {
    if (beat <= this.loopStartBeat) {
      const first = this.segments[0];
      return (beat - this.loopStartBeat) * (60 / first.bpm);
    }
    let seg = this.segments[0];
    for (let i = 1; i < this.segments.length; i++) {
      if (this.segments[i].startBeat <= beat + 1e-6) {
        seg = this.segments[i];
      } else {
        break;
      }
    }
    return seg.startSec + (beat - seg.startBeat) * (60 / seg.bpm);
  }

  /** Converts elapsed seconds since loop start back to exact score beat */
  public secondsToBeat(sec: number): number {
    if (sec <= 0) {
      const first = this.segments[0];
      return this.loopStartBeat + sec * (first.bpm / 60);
    }
    let seg = this.segments[0];
    for (let i = 1; i < this.segments.length; i++) {
      if (this.segments[i].startSec <= sec + 1e-6) {
        seg = this.segments[i];
      } else {
        break;
      }
    }
    return seg.startBeat + (sec - seg.startSec) * (seg.bpm / 60);
  }

  /** Effective scaled BPM at a given score beat */
  public bpmAtBeat(beat: number): number {
    let seg = this.segments[0];
    for (let i = 1; i < this.segments.length; i++) {
      if (this.segments[i].startBeat <= beat + 1e-6) {
        seg = this.segments[i];
      } else {
        break;
      }
    }
    return seg.bpm;
  }

  /** True if there are multiple distinct tempos inside the loop range */
  public hasTempoChanges(): boolean {
    return this.segments.length > 1;
  }
}
