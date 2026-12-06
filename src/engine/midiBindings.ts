import { MidiRawSignal } from './midiManager';

export type MidiActionId =
  | 'playPause'
  | 'stop'
  | 'prevPhrase'
  | 'nextPhrase'
  | 'toggleLoop'
  | 'restartLoop'
  | 'cycleMode'
  | 'toggleFocusLoop'
  | 'toggleMetronome'
  | 'tempoDown'
  | 'tempoUp'
  | 'tempoKnob'
  | 'hintOpacityKnob'
  | 'volumeKnob';

export interface MidiBindingSpec {
  kind: 'cc' | 'mmc' | 'note';
  number: number; // CC number, MMC command byte, or MIDI note number
  channel?: number; // required for 'note' bindings (e.g. drum pads on Ch10)
  label: string;
}

export interface MidiActionDefinition {
  id: MidiActionId;
  label: string;
  description: string;
  continuous?: boolean;
}

export const MIDI_ACTION_DEFS: MidiActionDefinition[] = [
  { id: 'playPause', label: 'Play / Stop', description: 'Start or stop the current practice loop' },
  { id: 'stop', label: 'Stop', description: 'Stop playback and silence audio immediately' },
  { id: 'prevPhrase', label: 'Back (Prev Loop)', description: 'Shift loop range backward by phrase span' },
  { id: 'nextPhrase', label: 'Forward (Next Loop)', description: 'Shift loop range forward by phrase span' },
  { id: 'toggleLoop', label: 'Loop Toggle', description: 'Toggle continuous repeat at the end of the selected bars' },
  { id: 'restartLoop', label: 'Restart Phrase', description: 'Restart playback from the first selected measure' },
  { id: 'cycleMode', label: 'Cycle Mode', description: 'Switch Wait → Rhythm → Listen' },
  { id: 'toggleFocusLoop', label: 'Focus Loop Toggle', description: 'Switch between Focus Loop and Full Score' },
  { id: 'toggleMetronome', label: 'Toggle Metronome', description: 'Turn metronome clicks on or off' },
  { id: 'tempoDown', label: 'Tempo -5%', description: 'Decrease practice tempo by 5%' },
  { id: 'tempoUp', label: 'Tempo +5%', description: 'Increase practice tempo by 5%' },
  {
    id: 'tempoKnob',
    label: 'Tempo Knob / Fader',
    description: 'Continuous CC knob/fader (25%–120% tempo)',
    continuous: true,
  },
  {
    id: 'hintOpacityKnob',
    label: 'Hint Opacity Fader',
    description: 'Continuous CC knob/fader (fades key hints 0–100%)',
    continuous: true,
  },
  {
    id: 'volumeKnob',
    label: 'Tab Volume Fader',
    description: 'Continuous CC slider/knob (0%–100% master tab volume)',
    continuous: true,
  },
];

export type MidiBindingsMap = Record<MidiActionId, MidiBindingSpec[]>;

const STORAGE_KEY = 'clavierlab_midi_bindings_v1';

/**
 * Factory Alesis QX61 transport defaults:
 * Supports BOTH standard QX61 MIDI CC transport numbers (CC 114–119)
 * AND MIDI Machine Control (MMC) SysEx transport commands out of the box.
 */
export function getDefaultAlesisQx61Bindings(): MidiBindingsMap {
  return {
    playPause: [
      { kind: 'cc', number: 118, label: 'CC 118' },
      { kind: 'mmc', number: 0x02, label: 'MMC Play' },
    ],
    stop: [
      { kind: 'cc', number: 117, label: 'CC 117' },
      { kind: 'mmc', number: 0x01, label: 'MMC Stop' },
    ],
    prevPhrase: [
      { kind: 'cc', number: 115, label: 'CC 115' },
      { kind: 'mmc', number: 0x05, label: 'MMC Rewind' },
    ],
    nextPhrase: [
      { kind: 'cc', number: 116, label: 'CC 116' },
      { kind: 'mmc', number: 0x04, label: 'MMC Forward' },
    ],
    toggleLoop: [
      { kind: 'cc', number: 114, label: 'CC 114' },
    ],
    restartLoop: [],
    cycleMode: [
      { kind: 'cc', number: 119, label: 'CC 119' },
      { kind: 'mmc', number: 0x06, label: 'MMC Record' },
    ],
    toggleFocusLoop: [],
    toggleMetronome: [],
    tempoDown: [],
    tempoUp: [],
    tempoKnob: [],
    hintOpacityKnob: [],
    volumeKnob: [],
  };
}

export function loadMidiBindings(): MidiBindingsMap {
  const defaults = getDefaultAlesisQx61Bindings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MidiBindingsMap>;
    const merged: MidiBindingsMap = { ...defaults };
    for (const def of MIDI_ACTION_DEFS) {
      if (Array.isArray(parsed[def.id])) {
        merged[def.id] = parsed[def.id]!;
      }
    }
    // Migrate legacy factory default where CC 114 was bound to restartLoop before toggleLoop existed
    if (
      parsed.toggleLoop === undefined &&
      merged.restartLoop.length === 1 &&
      merged.restartLoop[0].kind === 'cc' &&
      merged.restartLoop[0].number === 114
    ) {
      merged.restartLoop = [];
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function saveMidiBindings(map: MidiBindingsMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function resetMidiBindings(): MidiBindingsMap {
  const defaults = getDefaultAlesisQx61Bindings();
  saveMidiBindings(defaults);
  return defaults;
}

export function signalToBindingSpec(sig: MidiRawSignal): MidiBindingSpec {
  return {
    kind: sig.kind,
    number: sig.number,
    channel: sig.kind === 'note' ? sig.channel : undefined,
    label: sig.label,
  };
}

export function bindingMatchesSignal(binding: MidiBindingSpec, sig: MidiRawSignal): boolean {
  if (binding.kind !== sig.kind) return false;
  if (binding.number !== sig.number) return false;
  if (binding.kind === 'note' && binding.channel !== undefined && sig.channel !== binding.channel) {
    return false;
  }
  return true;
}

/**
 * Checks whether a MIDI NoteOn on (channel, midi) is bound to a transport action
 * (e.g., an Alesis QX61 drum pad mapped via MIDI Learn), so it won't sound as a piano key.
 */
export function isNoteBoundToAction(
  channel: number,
  midi: number,
  bindings: MidiBindingsMap,
): boolean {
  for (const def of MIDI_ACTION_DEFS) {
    for (const b of bindings[def.id]) {
      if (b.kind === 'note' && b.number === midi && (b.channel === undefined || b.channel === channel)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Finds all actions matching an incoming raw MIDI signal.
 * For discrete button actions, CC triggers only fire when `value >= 64` (press edge),
 * ignoring `value === 0` button-release messages.
 */
export function matchMidiActions(
  sig: MidiRawSignal,
  bindings: MidiBindingsMap,
): Array<{ action: MidiActionId; continuous: boolean; value: number }> {
  const hits: Array<{ action: MidiActionId; continuous: boolean; value: number }> = [];

  for (const def of MIDI_ACTION_DEFS) {
    const list = bindings[def.id];
    if (!list || list.length === 0) continue;

    for (const b of list) {
      if (!bindingMatchesSignal(b, sig)) continue;
      if (def.continuous) {
        if (sig.kind === 'cc') {
          hits.push({ action: def.id, continuous: true, value: sig.value });
        }
      } else {
        // Button action: ignore CC release (value < 64)
        if (sig.kind === 'cc' && sig.value < 64) continue;
        hits.push({ action: def.id, continuous: false, value: sig.value });
      }
      break;
    }
  }

  return hits;
}
