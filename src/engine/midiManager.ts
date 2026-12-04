export interface MidiNoteEvent {
  type: 'noteon' | 'noteoff';
  channel: number; // 1..16
  midi: number;
  velocity: number; // 0..1
  timestampMs: number;
  deviceId: string;
  deviceName: string;
}

export interface MidiControlEvent {
  channel: number; // 1..16
  controller: number;
  value: number; // 0..127
  timestampMs: number;
}

export interface MidiRawSignal {
  kind: 'cc' | 'mmc' | 'note';
  channel?: number; // 1..16
  number: number; // CC number, MMC command byte, or MIDI note number
  value: number; // 0..127 (127 for MMC triggers)
  label: string;
  timestampMs: number;
}

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
}

export type MidiStatus = 'unsupported' | 'idle' | 'denied' | 'connected' | 'no-devices';

type NoteListener = (ev: MidiNoteEvent) => void;
type ControlListener = (ev: MidiControlEvent) => void;
type RawSignalListener = (sig: MidiRawSignal) => void;
type StateListener = (state: {
  status: MidiStatus;
  devices: MidiDeviceInfo[];
  selectedDeviceId: string | null;
  sysexEnabled: boolean;
  error?: string;
}) => void;

const MMC_LABELS: Record<number, string> = {
  0x01: 'MMC Stop',
  0x02: 'MMC Play',
  0x03: 'MMC Deferred Play',
  0x04: 'MMC Forward',
  0x05: 'MMC Rewind',
  0x06: 'MMC Record',
  0x09: 'MMC Pause',
};

export class MidiManager {
  private access: MIDIAccess | null = null;
  private initPromise: Promise<void> | null = null;
  private selectedDeviceId: string | null = null; // null = listen to all inputs
  private sysexEnabled = false;
  private noteListeners = new Set<NoteListener>();
  private controlListeners = new Set<ControlListener>();
  private rawListeners = new Set<RawSignalListener>();
  private stateListeners = new Set<StateListener>();
  private status: MidiStatus = 'idle';
  private error: string | undefined;

  // Deduplication & keybed contact-bounce protection
  private activeNotes = new Set<number>();
  private lastNoteOnMs = new Map<number, number>();
  private lastNoteOffMs = new Map<number, number>();

  public async init(): Promise<void> {
    // Single-flight guard: prevents React StrictMode double-mount from requesting
    // two separate MIDIAccess handles in Chrome and firing every MIDI note twice!
    if (this.access) {
      this.emitState();
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.doInit();
    try {
      await this.initPromise;
    } finally {
      if (!this.access) {
        this.initPromise = null;
      }
    }
  }

  private async doInit(): Promise<void> {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      this.status = 'unsupported';
      this.error = 'Web MIDI API is not supported in this browser. Use Chrome, Edge, or Brave.';
      this.emitState();
      return;
    }

    // Try sysex: true first so hardware MMC transport buttons work if the browser permits;
    // transparently fall back to sysex: false if SysEx is unavailable/declined.
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: true });
      this.sysexEnabled = true;
    } catch {
      try {
        this.access = await navigator.requestMIDIAccess({ sysex: false });
        this.sysexEnabled = false;
      } catch (err) {
        this.status = 'denied';
        this.error = err instanceof Error ? err.message : 'MIDI permission denied';
        this.emitState();
        return;
      }
    }

    this.access.onstatechange = () => {
      this.bindInputs();
    };
    this.bindInputs();
  }

  public getDevices(): MidiDeviceInfo[] {
    if (!this.access) return [];
    const list: MidiDeviceInfo[] = [];
    this.access.inputs.forEach((input) => {
      list.push({
        id: input.id,
        name: input.name || 'Unnamed MIDI Device',
        manufacturer: input.manufacturer || '',
        state: input.state,
      });
    });
    return list;
  }

  public selectDevice(deviceId: string | null): void {
    this.selectedDeviceId = deviceId;
    this.emitState();
  }

  public onNote(listener: NoteListener): () => void {
    this.noteListeners.add(listener);
    return () => this.noteListeners.delete(listener);
  }

  public onControl(listener: ControlListener): () => void {
    this.controlListeners.add(listener);
    return () => this.controlListeners.delete(listener);
  }

  public onRawSignal(listener: RawSignalListener): () => void {
    this.rawListeners.add(listener);
    return () => this.rawListeners.delete(listener);
  }

  public onStateChange(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    listener({
      status: this.status,
      devices: this.getDevices(),
      selectedDeviceId: this.selectedDeviceId,
      sysexEnabled: this.sysexEnabled,
      error: this.error,
    });
    return () => this.stateListeners.delete(listener);
  }

  private bindInputs(): void {
    if (!this.access) return;
    const devices = this.getDevices();

    // Auto-prefer Alesis QX61 if connected and nothing explicitly chosen yet
    if (this.selectedDeviceId === null && devices.length > 0) {
      const alesis = devices.find((d) => /alesis|qx61|qx/i.test(d.name));
      if (alesis) {
        this.selectedDeviceId = alesis.id;
      }
    } else if (
      this.selectedDeviceId !== null &&
      !devices.some((d) => d.id === this.selectedDeviceId)
    ) {
      this.selectedDeviceId = devices.length > 0 ? devices[0].id : null;
    }

    this.access.inputs.forEach((input) => {
      input.onmidimessage = (msg: MIDIMessageEvent) => {
        if (this.selectedDeviceId && input.id !== this.selectedDeviceId) return;
        this.handleMidiMessage(msg, input);
      };
    });

    this.status = devices.length > 0 ? 'connected' : 'no-devices';
    this.error = undefined;
    this.emitState();
  }

  private handleMidiMessage(msg: MIDIMessageEvent, input: MIDIInput): void {
    const data = msg.data;
    if (!data || data.length < 2) return;

    const statusByte = data[0];
    const timestampMs = typeof msg.timeStamp === 'number' && msg.timeStamp > 0 ? msg.timeStamp : performance.now();
    const dedupNowMs = performance.now();

    // Handle MIDI Machine Control (MMC) SysEx: F0 7F <deviceId> 06 <cmd> F7
    if (statusByte === 0xf0 && data.length >= 6 && data[1] === 0x7f && data[3] === 0x06) {
      const cmd = data[4];
      const sig: MidiRawSignal = {
        kind: 'mmc',
        number: cmd,
        value: 127,
        label: MMC_LABELS[cmd] ?? `MMC 0x${cmd.toString(16).toUpperCase()}`,
        timestampMs,
      };
      this.rawListeners.forEach((fn) => fn(sig));
      return;
    }

    const command = statusByte & 0xf0;
    const channel = (statusByte & 0x0f) + 1;
    const data1 = data[1];
    const data2 = data.length > 2 ? data[2] : 0;

    if (command === 0x90 && data2 > 0) {
      // Deduplicate double-triggers (dual-channel / multi-port / rubber-dome press bounce)
      // and spurious low-velocity release-bounce glitches right after NoteOff.
      const prevOn = this.lastNoteOnMs.get(data1);
      if (prevOn !== undefined && dedupNowMs - prevOn < 45) {
        return;
      }
      if (this.activeNotes.has(data1) && prevOn !== undefined && dedupNowMs - prevOn < 75) {
        return;
      }
      const prevOff = this.lastNoteOffMs.get(data1);
      if (prevOff !== undefined && dedupNowMs - prevOff < 55 && data2 <= 12) {
        return;
      }

      this.activeNotes.add(data1);
      this.lastNoteOnMs.set(data1, dedupNowMs);

      const sig: MidiRawSignal = {
        kind: 'note',
        channel,
        number: data1,
        value: data2,
        label: `Ch${channel} Note ${data1}`,
        timestampMs,
      };
      this.rawListeners.forEach((fn) => fn(sig));

      const ev: MidiNoteEvent = {
        type: 'noteon',
        channel,
        midi: data1,
        velocity: Math.min(1, Math.max(0.05, data2 / 127)),
        timestampMs,
        deviceId: input.id,
        deviceName: input.name || 'MIDI Input',
      };
      this.noteListeners.forEach((fn) => fn(ev));
    } else if (command === 0x80 || (command === 0x90 && data2 === 0)) {
      // Ignore duplicate NoteOff messages if the note is already released
      if (!this.activeNotes.has(data1)) {
        return;
      }
      this.activeNotes.delete(data1);
      this.lastNoteOffMs.set(data1, dedupNowMs);

      const ev: MidiNoteEvent = {
        type: 'noteoff',
        channel,
        midi: data1,
        velocity: 0,
        timestampMs,
        deviceId: input.id,
        deviceName: input.name || 'MIDI Input',
      };
      this.noteListeners.forEach((fn) => fn(ev));
    } else if (command === 0xb0) {
      const sig: MidiRawSignal = {
        kind: 'cc',
        channel,
        number: data1,
        value: data2,
        label: `CC ${data1}`,
        timestampMs,
      };
      this.rawListeners.forEach((fn) => fn(sig));

      const ev: MidiControlEvent = {
        channel,
        controller: data1,
        value: data2,
        timestampMs,
      };
      this.controlListeners.forEach((fn) => fn(ev));
    }
  }

  private emitState(): void {
    const payload = {
      status: this.status,
      devices: this.getDevices(),
      selectedDeviceId: this.selectedDeviceId,
      sysexEnabled: this.sysexEnabled,
      error: this.error,
    };
    this.stateListeners.forEach((fn) => fn(payload));
  }
}

export const midiManager = new MidiManager();
