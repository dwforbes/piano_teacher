import { RecordedTake, RecordedTakeNote } from '../types/music';
import { audioEngine } from './audioEngine';

export interface RawTakeEvent {
  type: 'noteon' | 'noteoff' | 'sustain';
  timeSec: number;
  midi?: number;
  velocity?: number;
  sustainDown?: boolean;
}

/**
 * Converts a chronological stream of raw noteon/noteoff/CC64 events captured during a Rhythm pass
 * into clean sounding `RecordedTakeNote[]` with authentic sustain-pedal-extended durations.
 */
export function buildRecordedTakeNotes(
  events: RawTakeEvent[],
  totalDurationSec: number,
): RecordedTakeNote[] {
  const sorted = events.slice().sort((a, b) => a.timeSec - b.timeSec);
  const activeKeyDown = new Map<number, { startSec: number; velocity: number }>();
  const pedalSustained = new Map<number, { startSec: number; velocity: number }>();
  let sustainDown = false;
  const notes: RecordedTakeNote[] = [];

  const finalize = (midi: number, startSec: number, endSec: number, velocity: number) => {
    const clampedStart = Math.max(0, startSec);
    const dur = Math.max(0.08, Math.min(8, endSec - clampedStart));
    notes.push({
      midi,
      startSec: clampedStart,
      durationSec: dur,
      velocity: Math.max(0.12, Math.min(1, velocity)),
    });
  };

  for (const ev of sorted) {
    const t = Math.max(0, ev.timeSec);
    if (ev.type === 'noteon' && typeof ev.midi === 'number') {
      // Re-striking a note ends any prior sounding instance of that pitch
      const prevDown = activeKeyDown.get(ev.midi);
      if (prevDown) {
        finalize(ev.midi, prevDown.startSec, t, prevDown.velocity);
      }
      const prevPed = pedalSustained.get(ev.midi);
      if (prevPed) {
        finalize(ev.midi, prevPed.startSec, t, prevPed.velocity);
        pedalSustained.delete(ev.midi);
      }
      activeKeyDown.set(ev.midi, { startSec: t, velocity: ev.velocity ?? 0.72 });
    } else if (ev.type === 'noteoff' && typeof ev.midi === 'number') {
      const prevDown = activeKeyDown.get(ev.midi);
      if (prevDown) {
        activeKeyDown.delete(ev.midi);
        if (sustainDown) {
          pedalSustained.set(ev.midi, prevDown);
        } else {
          finalize(ev.midi, prevDown.startSec, t, prevDown.velocity);
        }
      }
    } else if (ev.type === 'sustain') {
      const nextDown = Boolean(ev.sustainDown);
      if (sustainDown && !nextDown) {
        for (const [midi, info] of pedalSustained.entries()) {
          finalize(midi, info.startSec, t, info.velocity);
        }
        pedalSustained.clear();
      }
      sustainDown = nextDown;
    }
  }

  const endCap = Math.max(totalDurationSec, 0.25);
  for (const [midi, info] of activeKeyDown.entries()) {
    finalize(midi, info.startSec, Math.max(info.startSec + 0.15, endCap), info.velocity);
  }
  for (const [midi, info] of pedalSustained.entries()) {
    finalize(midi, info.startSec, Math.max(info.startSec + 0.15, endCap), info.velocity);
  }

  return notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
}

export type TakePlaybackMode = 'idle' | 'user' | 'reference';

class TakePlaybackController {
  private endTimer: number | null = null;
  private mode: TakePlaybackMode = 'idle';

  stop(onStateChange?: (mode: TakePlaybackMode) => void): void {
    if (this.endTimer !== null) {
      window.clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    audioEngine.stopScheduledNotes();
    this.mode = 'idle';
    onStateChange?.('idle');
  }

  play(
    take: RecordedTake,
    mode: 'user' | 'reference',
    onStateChange: (mode: TakePlaybackMode) => void,
  ): void {
    this.stop();
    const notes = mode === 'user' ? take.userNotes : take.referenceNotes;
    if (notes.length === 0) {
      onStateChange('idle');
      return;
    }

    audioEngine.ensureContext();
    const baseTime = audioEngine.getCurrentTime() + 0.06;
    let maxEnd = 0;

    for (const n of notes) {
      const start = Math.max(0, n.startSec);
      const dur = Math.max(0.08, n.durationSec);
      audioEngine.scheduleNote(n.midi, baseTime + start, dur, n.velocity);
      if (start + dur > maxEnd) maxEnd = start + dur;
    }

    this.mode = mode;
    onStateChange(mode);

    const totalMs = Math.round((Math.max(take.durationSec, maxEnd) + 0.25) * 1000);
    this.endTimer = window.setTimeout(() => {
      this.endTimer = null;
      this.mode = 'idle';
      onStateChange('idle');
    }, totalMs);
  }

  getMode(): TakePlaybackMode {
    return this.mode;
  }
}

export const takePlayer = new TakePlaybackController();
