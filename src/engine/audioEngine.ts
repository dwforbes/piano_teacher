import { CacheStorage, ElectricPiano, Soundfont, SplendidGrandPiano, Versilian } from 'smplr';
import {
  ReferencePitchId,
  TemperamentId,
  getMidiDetuneCents,
} from './temperament';

export type SoundInstrumentId =
  | 'synth_piano'
  | 'synth_harpsichord'
  | 'grand_piano'
  | 'steinway_b'
  | 'kawai_grand'
  | 'knight_upright'
  | 'yamaha_upright'
  | 'honkytonk_piano'
  | 'harpsichord_flemish_full'
  | 'harpsichord_flemish_8'
  | 'harpsichord_french'
  | 'harpsichord_italian'
  | 'harpsichord_english_lute'
  | 'harpsichord'
  | 'renaissance_organ'
  | 'church_organ'
  | 'reed_organ'
  | 'clavinet'
  | 'electric_piano'
  | 'celesta'
  | 'strings';

export interface InstrumentOption {
  id: SoundInstrumentId;
  label: string;
  group: 'Acoustic Pianos' | 'Historic Harpsichords' | 'Organs & Ensemble' | 'Instant (Offline)';
}

export const INSTRUMENT_OPTIONS: InstrumentOption[] = [
  // Acoustic Pianos
  { id: 'grand_piano', label: 'Concert Grand Piano (Splendid)', group: 'Acoustic Pianos' },
  { id: 'steinway_b', label: 'Steinway Model B Grand', group: 'Acoustic Pianos' },
  { id: 'kawai_grand', label: 'Kawai Grand Piano', group: 'Acoustic Pianos' },
  { id: 'knight_upright', label: 'Knight Upright Piano', group: 'Acoustic Pianos' },
  { id: 'yamaha_upright', label: 'Yamaha Upright Piano', group: 'Acoustic Pianos' },
  { id: 'honkytonk_piano', label: 'Honky-Tonk Piano', group: 'Acoustic Pianos' },
  // Historic Harpsichords
  {
    id: 'harpsichord_flemish_full',
    label: 'Flemish Harpsichord (Full)',
    group: 'Historic Harpsichords',
  },
  {
    id: 'harpsichord_flemish_8',
    label: "Flemish Harpsichord (8' Single)",
    group: 'Historic Harpsichords',
  },
  { id: 'harpsichord_french', label: 'French Harpsichord', group: 'Historic Harpsichords' },
  { id: 'harpsichord_italian', label: 'Italian Harpsichord', group: 'Historic Harpsichords' },
  {
    id: 'harpsichord_english_lute',
    label: 'English Harpsichord (Lute Stop)',
    group: 'Historic Harpsichords',
  },
  { id: 'harpsichord', label: 'Harpsichord (Soundfont)', group: 'Historic Harpsichords' },
  // Organs & Ensemble
  { id: 'renaissance_organ', label: 'Renaissance Positive Organ', group: 'Organs & Ensemble' },
  { id: 'church_organ', label: 'Church Pipe Organ', group: 'Organs & Ensemble' },
  { id: 'reed_organ', label: 'Reed Organ', group: 'Organs & Ensemble' },
  { id: 'clavinet', label: 'Clavinet', group: 'Organs & Ensemble' },
  { id: 'electric_piano', label: 'Electric Piano (EP200)', group: 'Organs & Ensemble' },
  { id: 'celesta', label: 'Celesta', group: 'Organs & Ensemble' },
  { id: 'strings', label: 'String Ensemble', group: 'Organs & Ensemble' },
  // Instant (Offline)
  { id: 'synth_piano', label: 'Instant Piano (Synth)', group: 'Instant (Offline)' },
  { id: 'synth_harpsichord', label: 'Instant Harpsichord (Synth)', group: 'Instant (Offline)' },
];

/** Harpsichords and pipe/positive organs have mechanically consistent touch dynamics */
const FIXED_DYNAMICS_INSTRUMENTS = new Set<SoundInstrumentId>([
  'harpsichord_flemish_full',
  'harpsichord_flemish_8',
  'harpsichord_french',
  'harpsichord_italian',
  'harpsichord_english_lute',
  'harpsichord',
  'renaissance_organ',
  'church_organ',
  'reed_organ',
]);

interface ActiveVoice {
  stop: (releaseSec?: number) => void;
}

interface SampledPlayer {
  start(sample: {
    note: number;
    time?: number;
    duration?: number;
    velocity?: number;
    detune?: number;
  }): (time?: number) => void;
  stop(sample?: number | string | { stopId?: string | number; time?: number }): void;
}

function midiToFreq(midi: number, detuneCents = 0): number {
  return 440 * Math.pow(2, (midi - 69 + detuneCents / 100) / 12);
}

/**
 * smplr's SFZ loader (`Versilian`) ignores `trigger=release`, `on_locc64`, and `locc64=65`,
 * causing VCSL harpsichords & pianos to fire percussive key-release jack-clack samples
 * (some boosted to +17 dB / +51 dB!) and duplicate pedal-down layers simultaneously ON KEY-DOWN.
 * This predicate identifies those non-attack / duplicate regions so we strip them cleanly.
 */
export function isExcludedVcslSample(sampleName: string): boolean {
  // Exclude all key-release jack/damper noise samples and sustain-pedal thump samples
  if (/(^|\/)(Releases|Rel|Pedal)(\/|$)/i.test(sampleName)) return true;
  // Exclude Steinway B's duplicate CC64 pedal-down sustain layer (keep its clean NoSus layer)
  if (/Grand Piano,\s*Steinway B\/Sus\//i.test(sampleName)) return true;
  return false;
}

function stripNonAttackVcslRegions(vcsl: Versilian): void {
  const internal = vcsl as unknown as {
    player?: {
      instrument?: {
        groups?: Array<{
          regions?: Array<{ sampleName?: string }>;
        }>;
      };
      buffers?: Record<string, AudioBuffer>;
    };
  };

  const groups = internal.player?.instrument?.groups;
  if (!Array.isArray(groups)) return;

  const removedNames = new Set<string>();
  for (const grp of groups) {
    if (!Array.isArray(grp.regions)) continue;
    grp.regions = grp.regions.filter((r) => {
      const name = r.sampleName ?? '';
      if (name && isExcludedVcslSample(name)) {
        removedNames.add(name);
        return false;
      }
      return true;
    });
  }

  // Free decoded AudioBuffers for removed release/pedal samples
  const buffers = internal.player?.buffers;
  if (buffers) {
    for (const name of removedNames) {
      delete buffers[name];
    }
  }
}

/**
 * Bakes a phase-aligned, raised-cosine crossfaded seamless loop directly into decoded PCM
 * channel buffers for sustained instruments (e.g. Church Organ & Reed Organ).
 *
 * Why this is needed: MusyngKite's external `*-loop.json` metadata dumps unscaled SF2 sample
 * offsets identically across 5-octave spans (e.g. A0–C5 all `[19248, 57022]`) onto lossy
 * OGG/MP3 pre-rendered notes, and Web Audio's `AudioBufferSourceNode` performs a hard
 * zero-crossfade jump at `loopEnd -> loopStart`, producing a sharp rhythmic click on every wrap.
 *
 * By locating the steady sustained body, phase-aligning `loopEnd` via cross-correlation, and
 * baking an 80ms Hann crossfade from the pre-loop audio into the end of the loop, the wrap
 * from `loopEnd - 1` to `loopStart` becomes continuous in both amplitude and slope (zero click).
 */
export function bakeSeamlessLoopChannelData(
  channels: Float32Array[],
  sampleRate: number,
): { loopStart: number; loopEnd: number } | null {
  const ch0 = channels[0];
  if (!ch0 || sampleRate <= 0) return null;
  const totalLen = ch0.length;
  const durationSec = totalLen / sampleRate;
  if (durationSec < 0.85) return null;

  // Measure RMS energy in 20ms windows to isolate the steady sustained organ body
  const winLen = Math.max(64, Math.round(0.02 * sampleRate));
  const numWins = Math.floor(totalLen / winLen);
  if (numWins < 20) return null;

  const rms = new Float32Array(numWins);
  let peakRms = 0;
  const attackSkipWins = Math.floor(0.15 / 0.02);
  for (let w = 0; w < numWins; w++) {
    let sumSq = 0;
    const base = w * winLen;
    for (let i = 0; i < winLen; i++) {
      const s = ch0[base + i];
      sumSq += s * s;
    }
    const r = Math.sqrt(sumSq / winLen);
    rms[w] = r;
    if (w >= attackSkipWins && r > peakRms) peakRms = r;
  }
  if (peakRms < 1e-4) return null;

  // Find longest steady sustain region (>= 55% of peak RMS) after the initial 0.30s pipe attack
  const minStartWin = Math.min(numWins - 1, Math.floor(0.3 / 0.02));
  const thresh = peakRms * 0.55;
  let sustainStartWin = -1;
  let sustainEndWin = -1;
  for (let w = minStartWin; w < numWins; w++) {
    if (rms[w] >= thresh) {
      if (sustainStartWin < 0) sustainStartWin = w;
      sustainEndWin = w;
    } else if (sustainStartWin >= 0 && sustainEndWin - sustainStartWin >= 20) {
      break;
    }
  }
  if (sustainStartWin < 0) return null;

  const sustainStartIdx = sustainStartWin * winLen;
  // Pull back slightly from the start of the fade-out tail
  const sustainEndIdx = Math.min(
    totalLen - Math.round(0.05 * sampleRate),
    Math.max(sustainStartIdx, (sustainEndWin - 4) * winLen),
  );
  const sustainLen = sustainEndIdx - sustainStartIdx;
  if (sustainLen < Math.round(0.45 * sampleRate)) return null;

  const xfSamples = Math.min(
    Math.round(0.08 * sampleRate),
    Math.floor(sustainLen * 0.22),
  );
  if (xfSamples < 128) return null;

  const loopStartIdx = sustainStartIdx + xfSamples;
  const maxLoopLen = Math.round(1.6 * sampleRate);
  const searchRadius = Math.min(
    Math.round(0.025 * sampleRate),
    Math.floor((sustainEndIdx - loopStartIdx) * 0.15),
  );
  const rawLoopEndIdx = Math.min(sustainEndIdx - searchRadius - 1, loopStartIdx + maxLoopLen);
  if (rawLoopEndIdx - loopStartIdx < Math.round(0.32 * sampleRate)) return null;

  // Phase-align `loopEnd` to `loopStart` using normalized cross-correlation over a 15ms window
  const corrLen = Math.min(Math.round(0.015 * sampleRate), xfSamples);
  const refStart = loopStartIdx - corrLen;
  let refEnergy = 0;
  for (let i = 0; i < corrLen; i++) {
    const v = ch0[refStart + i];
    refEnergy += v * v;
  }

  let bestLoopEndIdx = rawLoopEndIdx;
  if (refEnergy > 1e-8 && searchRadius > 4) {
    const evalCorr = (candEnd: number): number => {
      const cStart = candEnd - corrLen;
      let dot = 0;
      let cEnergy = 0;
      for (let i = 0; i < corrLen; i++) {
        const a = ch0[refStart + i];
        const b = ch0[cStart + i];
        dot += a * b;
        cEnergy += b * b;
      }
      if (cEnergy <= 1e-8) return -1;
      return dot / Math.sqrt(refEnergy * cEnergy);
    };

    let bestScore = -2;
    // Coarse pass (step 2 samples) then fine refinement (±2 samples)
    for (let off = -searchRadius; off <= searchRadius; off += 2) {
      const cand = rawLoopEndIdx + off;
      const sc = evalCorr(cand);
      if (sc > bestScore) {
        bestScore = sc;
        bestLoopEndIdx = cand;
      }
    }
    const coarseBest = bestLoopEndIdx;
    for (let off = -2; off <= 2; off++) {
      const cand = coarseBest + off;
      if (cand >= rawLoopEndIdx - searchRadius && cand <= rawLoopEndIdx + searchRadius) {
        const sc = evalCorr(cand);
        if (sc > bestScore) {
          bestScore = sc;
          bestLoopEndIdx = cand;
        }
      }
    }
  }

  // Bake raised-cosine (Hann) crossfade into the last `xfSamples` before `bestLoopEndIdx`
  // using the `xfSamples` immediately preceding `loopStartIdx` so wrap-around is exact & click-free
  for (const ch of channels) {
    if (ch.length < bestLoopEndIdx) continue;
    const tailBase = bestLoopEndIdx - xfSamples;
    const preBase = loopStartIdx - xfSamples;
    for (let k = 0; k < xfSamples; k++) {
      const t = (k + 1) / (xfSamples + 1);
      const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
      ch[tailBase + k] = (1 - w) * ch[tailBase + k] + w * ch[preBase + k];
    }
  }

  return {
    loopStart: loopStartIdx / sampleRate,
    loopEnd: bestLoopEndIdx / sampleRate,
  };
}

function applySeamlessSoundfontLoops(sf: Soundfont): void {
  const internal = sf as unknown as {
    player?: { buffers?: Record<string, AudioBuffer> };
    group?: {
      regions?: Array<{
        sampleName?: string;
        sample?: { loop?: boolean; loopStart?: number; loopEnd?: number };
      }>;
    };
  };

  const buffers = internal.player?.buffers;
  const regions = internal.group?.regions;
  if (!buffers || !Array.isArray(regions)) return;

  const bakedBySample = new Map<string, { loopStart: number; loopEnd: number } | null>();
  for (const region of regions) {
    const name = region.sampleName;
    if (!name) continue;
    let loop = bakedBySample.get(name);
    if (loop === undefined) {
      const buf = buffers[name];
      if (buf) {
        const channels: Float32Array[] = [];
        for (let c = 0; c < buf.numberOfChannels; c++) {
          channels.push(buf.getChannelData(c));
        }
        loop = bakeSeamlessLoopChannelData(channels, buf.sampleRate);
      } else {
        loop = null;
      }
      bakedBySample.set(name, loop);
    }
    if (loop) {
      region.sample = {
        ...(region.sample ?? {}),
        loop: true,
        loopStart: loop.loopStart,
        loopEnd: loop.loopEnd,
      };
    }
  }
}

/**
 * Low-latency Web Audio Multi-Instrument Engine:
 * - Zero-latency offline synths (Warm Piano + Plucked Harpsichord)
 * - Cached sampled instruments via smplr (Grand Piano, Harpsichord, Pipe Organ,
 *   Reed Organ, Clavinet, Electric Piano, Celesta, String Ensemble)
 * - Crisp metronome click generator & Sustain pedal (CC64) support
 */
export class PianoAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private storage: CacheStorage | null = null;

  private activeLiveVoices = new Map<number, ActiveVoice>();
  private sustainedNotes = new Set<number>();
  private sustainDown = false;
  private scheduledStops: Array<() => void> = [];

  private loadedPlayers = new Map<SoundInstrumentId, SampledPlayer>();
  private loadingPromises = new Map<SoundInstrumentId, Promise<SampledPlayer>>();
  private currentInstrument: SoundInstrumentId = 'synth_piano';
  private instrumentRequestGen = 0;
  private temperament: TemperamentId = 'equal';
  private referencePitch: ReferencePitchId = '440';
  private volume = 0.75;

  public ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.15;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private getStorage(): CacheStorage | undefined {
    if (typeof caches === 'undefined') return undefined;
    if (!this.storage) {
      this.storage = new CacheStorage('clavierlab-smplr-v1');
    }
    return this.storage;
  }

  public getCurrentTime(): number {
    return this.ensureContext().currentTime;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  public getInstrument(): SoundInstrumentId {
    return this.currentInstrument;
  }

  public setTemperament(id: TemperamentId): void {
    this.temperament = id;
  }

  public getTemperament(): TemperamentId {
    return this.temperament;
  }

  public setReferencePitch(ref: ReferencePitchId): void {
    this.referencePitch = ref;
  }

  public getReferencePitch(): ReferencePitchId {
    return this.referencePitch;
  }

  private getDetuneCents(midi: number): number {
    return getMidiDetuneCents(midi, this.temperament, this.referencePitch);
  }

  public isInstrumentLoaded(id: SoundInstrumentId): boolean {
    if (id === 'synth_piano' || id === 'synth_harpsichord') return true;
    return this.loadedPlayers.has(id);
  }

  public async setInstrument(id: SoundInstrumentId): Promise<boolean> {
    const reqGen = ++this.instrumentRequestGen;

    if (id === 'synth_piano' || id === 'synth_harpsichord') {
      this.stopLiveVoices();
      this.currentInstrument = id;
      return true;
    }

    if (this.loadedPlayers.has(id)) {
      this.stopLiveVoices();
      this.currentInstrument = id;
      return true;
    }

    try {
      let loadPromise = this.loadingPromises.get(id);
      if (!loadPromise) {
        loadPromise = this.loadSampledInstrument(id);
        this.loadingPromises.set(id, loadPromise);
      }
      const player = await loadPromise;
      this.loadedPlayers.set(id, player);
      this.loadingPromises.delete(id);
      // If the user already switched to a newer instrument while this one was downloading,
      // keep the samples cached but don't overwrite their newer selection.
      if (reqGen !== this.instrumentRequestGen) {
        return false;
      }
      this.stopLiveVoices();
      this.currentInstrument = id;
      return true;
    } catch {
      this.loadingPromises.delete(id);
      return false;
    }
  }

  private async loadSampledInstrument(id: SoundInstrumentId): Promise<SampledPlayer> {
    const ctx = this.ensureContext();
    const destination = this.compressor ?? ctx.destination;
    const storage = this.getStorage();

    if (id === 'grand_piano') {
      const piano = new SplendidGrandPiano(ctx, { destination, storage });
      await piano.load;
      return piano;
    }

    if (id === 'electric_piano') {
      const ep = new ElectricPiano(ctx, {
        instrument: 'WurlitzerEP200',
        destination,
        storage,
      });
      await ep.load;
      return {
        start: (sample) => {
          ep.start(sample);
          return () => ep.stop(sample.note);
        },
        stop: (sample) => {
          if (typeof sample === 'number' || typeof sample === 'string') {
            ep.stop(sample);
          } else {
            ep.stop();
          }
        },
      };
    }

    const versilianMap: Partial<Record<SoundInstrumentId, string>> = {
      steinway_b: 'Chordophones/Zithers/Grand Piano, Steinway B',
      kawai_grand: 'Chordophones/Zithers/Grand Piano, Kawai',
      knight_upright: 'Chordophones/Zithers/Upright Piano, Knight',
      yamaha_upright: 'Chordophones/Zithers/Upright Piano, Yamaha',
      harpsichord_flemish_full: 'Chordophones/Zithers/Harpsichord, Flemish - Full',
      harpsichord_flemish_8: "Chordophones/Zithers/Harpsichord, Flemish - 8'",
      harpsichord_french: 'Chordophones/Zithers/Harpsichord, French',
      harpsichord_italian: 'Chordophones/Zithers/Harpsichord, Italian',
      harpsichord_english_lute: 'Chordophones/Zithers/Harpsichord, English - Lute',
      renaissance_organ: 'Aerophones/Edge-blown Aerophones/Renaissance Organ - Full',
    };

    const vcslInstrument = versilianMap[id];
    if (vcslInstrument) {
      const vcsl = new Versilian(ctx, {
        instrument: vcslInstrument,
        destination,
        storage,
      });
      await vcsl.load;
      stripNonAttackVcslRegions(vcsl);
      return vcsl;
    }

    const soundfontMap: Record<string, { instrument: string; seamlessLoop: boolean }> = {
      honkytonk_piano: { instrument: 'honkytonk_piano', seamlessLoop: false },
      harpsichord: { instrument: 'harpsichord', seamlessLoop: false },
      // MusyngKite's external `*-loop.json` uses unscaled SF2 sample indices copied across 5-octave spans
      // onto lossy OGG/MP3 notes, causing hard clicks (Church Organ) or ~26 Hz buzzing (Reed Organ).
      // Instead we load raw buffers (`loadLoopData: false`) and bake phase-aligned 80ms crossfaded loops!
      church_organ: { instrument: 'church_organ', seamlessLoop: true },
      reed_organ: { instrument: 'reed_organ', seamlessLoop: true },
      clavinet: { instrument: 'clavinet', seamlessLoop: false },
      celesta: { instrument: 'celesta', seamlessLoop: false },
      strings: { instrument: 'string_ensemble_1', seamlessLoop: false },
    };

    const spec = soundfontMap[id];
    if (!spec) {
      throw new Error(`Unknown sampled instrument: ${id}`);
    }
    const sf = new Soundfont(ctx, {
      instrument: spec.instrument,
      kit: 'MusyngKite',
      loadLoopData: false,
      destination,
      storage,
    });
    await sf.load;
    if (spec.seamlessLoop) {
      applySeamlessSoundfontLoops(sf);
    }
    return sf;
  }

  public setSustain(down: boolean): void {
    this.sustainDown = down;
    if (!down) {
      for (const midi of this.sustainedNotes) {
        const voice = this.activeLiveVoices.get(midi);
        if (voice) {
          voice.stop(0.18);
          this.activeLiveVoices.delete(midi);
        }
      }
      this.sustainedNotes.clear();
    }
  }

  /** Trigger a live note from the user's MIDI controller or virtual keyboard */
  public noteOn(midi: number, velocity = 0.78): void {
    const ctx = this.ensureContext();
    this.sustainedNotes.delete(midi);

    const prev = this.activeLiveVoices.get(midi);
    if (prev) {
      prev.stop(0.04);
      this.activeLiveVoices.delete(midi);
    }

    const detune = this.getDetuneCents(midi);
    const sampled = this.loadedPlayers.get(this.currentInstrument);
    if (sampled) {
      // Harpsichords & pipe/positive organs have naturally consistent touch dynamics
      const effectiveVel = FIXED_DYNAMICS_INSTRUMENTS.has(this.currentInstrument)
        ? Math.max(0.72, velocity)
        : velocity;
      const stopFn = sampled.start({
        note: midi,
        velocity: Math.round(Math.max(18, Math.min(127, effectiveVel * 127))),
        detune,
      });
      this.activeLiveVoices.set(midi, {
        stop: () => stopFn(),
      });
      return;
    }

    const voice =
      this.currentInstrument === 'synth_harpsichord'
        ? this.createHarpsichordSynthVoice(ctx, midi, velocity, ctx.currentTime, undefined, detune)
        : this.createPianoSynthVoice(ctx, midi, velocity, ctx.currentTime, undefined, detune);
    this.activeLiveVoices.set(midi, voice);
  }

  public noteOff(midi: number): void {
    if (this.sustainDown) {
      this.sustainedNotes.add(midi);
      return;
    }
    const voice = this.activeLiveVoices.get(midi);
    if (voice) {
      const release = this.currentInstrument === 'synth_harpsichord' ? 0.08 : 0.22;
      voice.stop(release);
      this.activeLiveVoices.delete(midi);
    }
  }

  /** Schedule a backing/preview note at an exact AudioContext timestamp. */
  public scheduleNote(
    midi: number,
    startTimeSec: number,
    durationSec: number,
    velocity = 0.55,
  ): void {
    const ctx = this.ensureContext();
    const safeStart = Math.max(ctx.currentTime, startTimeSec);
    const safeDur = Math.max(0.05, durationSec);

    const detune = this.getDetuneCents(midi);
    const sampled = this.loadedPlayers.get(this.currentInstrument);
    if (sampled) {
      const stopFn = sampled.start({
        note: midi,
        time: safeStart,
        duration: safeDur,
        velocity: Math.round(Math.max(18, Math.min(127, velocity * 127))),
        detune,
      });
      this.scheduledStops.push(() => stopFn());
      return;
    }

    const voice =
      this.currentInstrument === 'synth_harpsichord'
        ? this.createHarpsichordSynthVoice(ctx, midi, velocity, safeStart, safeDur, detune)
        : this.createPianoSynthVoice(ctx, midi, velocity, safeStart, safeDur, detune);
    this.scheduledStops.push(() => voice.stop(0.03));
  }

  /** Stop all live held & sustained notes */
  public stopLiveVoices(): void {
    this.sustainDown = false;
    this.sustainedNotes.clear();
    for (const voice of this.activeLiveVoices.values()) {
      try {
        voice.stop(0.03);
      } catch {
        // ignore
      }
    }
    this.activeLiveVoices.clear();
  }

  /** Cancel all scheduled backing/listen notes AND scheduled metronome clicks */
  public stopScheduledNotes(): void {
    for (const stop of this.scheduledStops) {
      try {
        stop();
      } catch {
        // ignore already-stopped nodes
      }
    }
    this.scheduledStops = [];

    // Also flush any queued/active scheduled events on every loaded smplr instrument
    // (smplr queues future timed starts internally, so player.stop() prevents orphaned playback)
    for (const player of this.loadedPlayers.values()) {
      try {
        player.stop();
      } catch {
        // ignore
      }
    }
  }

  /** Hard-stop everything (scheduled playback, metronome, and live voices) */
  public stopAll(): void {
    this.stopScheduledNotes();
    this.stopLiveVoices();
  }

  /**
   * Soft, crisp low/high woodblock percussion cue for pitch-free Rhythm-Tap Mode
   * (distinct lower pitch for LH taps, brighter higher pitch for RH taps).
   */
  public playRhythmTapCue(hand: 'LH' | 'RH', velocity = 0.78): void {
    const ctx = this.ensureContext();
    const t = ctx.currentTime;
    const vel = Math.max(0.25, Math.min(1, velocity));

    const osc = ctx.createOscillator();
    const body = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = 'triangle';
    body.type = 'sine';
    const baseFreq = hand === 'LH' ? 420 : 780;
    osc.frequency.setValueAtTime(baseFreq * 1.12, t);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.88, t + 0.045);
    body.frequency.setValueAtTime(baseFreq * 2.02, t);
    body.frequency.exponentialRampToValueAtTime(baseFreq * 1.65, t + 0.03);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(baseFreq * 1.35, t);
    filter.Q.setValueAtTime(2.6, t);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.28 * vel, t + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);

    osc.connect(filter);
    body.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain ?? ctx.destination);

    osc.start(t);
    body.start(t);
    osc.stop(t + 0.075);
    body.stop(t + 0.075);
  }

  /**
   * Crisp metronome click (tracked in scheduledStops so stopping immediately cancels future clicks).
   * Supports 'accent' (downbeat), 'beat' (main beat), and 'sub' (soft off-beat "&" subdivision tick).
   */
  public playMetronomeClick(
    kind: boolean | 'accent' | 'beat' | 'sub',
    whenSec?: number,
    trackInScheduled = true,
  ): () => void {
    const level: 'accent' | 'beat' | 'sub' =
      typeof kind === 'boolean' ? (kind ? 'accent' : 'beat') : kind;
    const ctx = this.ensureContext();
    const t = whenSec !== undefined ? Math.max(ctx.currentTime, whenSec) : ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    if (level === 'accent') {
      osc.frequency.setValueAtTime(1320, t);
      osc.frequency.exponentialRampToValueAtTime(660, t + 0.035);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.28, t + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    } else if (level === 'beat') {
      osc.frequency.setValueAtTime(880, t);
      osc.frequency.exponentialRampToValueAtTime(440, t + 0.035);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.17, t + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);
    } else {
      // Subtle off-beat "&" subdivision tick
      osc.frequency.setValueAtTime(660, t);
      osc.frequency.exponentialRampToValueAtTime(380, t + 0.022);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.085, t + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);
    }

    osc.connect(gain);
    gain.connect(this.masterGain ?? ctx.destination);

    osc.start(t);
    osc.stop(t + 0.055);

    let canceled = false;
    const cancel = () => {
      if (canceled) return;
      canceled = true;
      try {
        gain.gain.cancelScheduledValues(ctx.currentTime);
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        osc.stop(ctx.currentTime);
        osc.disconnect();
        gain.disconnect();
      } catch {
        // already stopped
      }
    };
    if (trackInScheduled) {
      this.scheduledStops.push(cancel);
    }
    return cancel;
  }

  /** Warm harmonic piano-like Web Audio synth voice */
  private createPianoSynthVoice(
    ctx: AudioContext,
    midi: number,
    velocity: number,
    startTime: number,
    fixedDurationSec?: number,
    detuneCents = 0,
  ): ActiveVoice {
    const freq = midiToFreq(midi, detuneCents);
    const outNode = this.compressor ?? ctx.destination;

    const noteGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';

    const peakCutoff = Math.min(8000, freq * (4 + velocity * 7));
    const sustainCutoff = Math.min(3200, freq * 2.4);
    filter.frequency.setValueAtTime(peakCutoff, startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, sustainCutoff), startTime + 0.35);
    filter.Q.value = 0.8;

    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, startTime);

    const g1 = ctx.createGain();
    g1.gain.value = 0.72;
    const g2 = ctx.createGain();
    g2.gain.value = 0.22;
    const g3 = ctx.createGain();
    g3.gain.value = 0.06;

    osc1.connect(g1);
    osc2.connect(g2);
    osc3.connect(g3);
    g1.connect(filter);
    g2.connect(filter);
    g3.connect(filter);

    filter.connect(noteGain);
    noteGain.connect(outNode);

    const decayTime = Math.max(1.2, 4.2 - ((midi - 36) / 60) * 2.4);
    const peakGain = Math.min(0.45, 0.1 + velocity * 0.32);

    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
    noteGain.gain.exponentialRampToValueAtTime(peakGain * 0.45, startTime + 0.18);
    noteGain.gain.exponentialRampToValueAtTime(0.0008, startTime + decayTime);

    osc1.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);

    let released = false;

    const scheduleRelease = (when: number, releaseSec: number, force = false) => {
      if (released && !force) return;
      released = true;
      const now = Math.max(ctx.currentTime, when);
      try {
        noteGain.gain.cancelScheduledValues(now);
        // If canceling a future scheduled note before it even started, silence immediately
        if (force && ctx.currentTime < startTime) {
          noteGain.gain.setValueAtTime(0.0001, ctx.currentTime);
          osc1.stop(ctx.currentTime);
          osc2.stop(ctx.currentTime);
          osc3.stop(ctx.currentTime);
          noteGain.disconnect();
          return;
        }
        noteGain.gain.setValueAtTime(Math.max(0.0001, noteGain.gain.value), now);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, now + releaseSec);
        const end = now + releaseSec + 0.03;
        osc1.stop(end);
        osc2.stop(end);
        osc3.stop(end);
      } catch {
        // ignore already-stopped nodes
      }
    };

    if (fixedDurationSec !== undefined) {
      // Schedule natural note end WITHOUT locking out an early force-stop on Pause/Stop
      const endStart = startTime + fixedDurationSec;
      noteGain.gain.setValueAtTime(Math.max(0.0001, peakGain * 0.35), endStart);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, endStart + 0.16);
      const naturalEnd = endStart + 0.19;
      osc1.stop(naturalEnd);
      osc2.stop(naturalEnd);
      osc3.stop(naturalEnd);
    } else {
      const autoStopTime = startTime + decayTime + 0.2;
      osc1.stop(autoStopTime);
      osc2.stop(autoStopTime);
      osc3.stop(autoStopTime);
    }

    return {
      stop: (releaseSec = 0.18) => scheduleRelease(ctx.currentTime, releaseSec, true),
    };
  }

  /** Crisp plucked-string Baroque Harpsichord offline synth (8' + subtle 4' register) */
  private createHarpsichordSynthVoice(
    ctx: AudioContext,
    midi: number,
    velocity: number,
    startTime: number,
    fixedDurationSec?: number,
    detuneCents = 0,
  ): ActiveVoice {
    const freq = midiToFreq(midi, detuneCents);
    const outNode = this.compressor ?? ctx.destination;

    const noteGain = ctx.createGain();
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.setValueAtTime(Math.min(260, freq * 0.8), startTime);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(Math.min(11500, freq * 14), startTime);
    lowpass.frequency.exponentialRampToValueAtTime(Math.min(4800, freq * 5.2), startTime + 0.25);
    lowpass.Q.value = 1.6;

    // 8' choir (sawtooth for rich plucked harmonics) + slight detuned chorus + 4' upper octave shimmer
    const osc8a = ctx.createOscillator();
    osc8a.type = 'sawtooth';
    osc8a.frequency.setValueAtTime(freq, startTime);

    const osc8b = ctx.createOscillator();
    osc8b.type = 'sawtooth';
    osc8b.frequency.setValueAtTime(freq * 1.0018, startTime);

    const osc4 = ctx.createOscillator();
    osc4.type = 'triangle';
    osc4.frequency.setValueAtTime(freq * 2, startTime);

    const g8a = ctx.createGain();
    g8a.gain.value = 0.45;
    const g8b = ctx.createGain();
    g8b.gain.value = 0.35;
    const g4 = ctx.createGain();
    g4.gain.value = 0.22;

    osc8a.connect(g8a);
    osc8b.connect(g8b);
    osc4.connect(g4);
    g8a.connect(highpass);
    g8b.connect(highpass);
    g4.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(noteGain);
    noteGain.connect(outNode);

    const decayTime = Math.max(0.8, 2.6 - ((midi - 36) / 60) * 1.5);
    // Harpsichords have minimal velocity sensitivity (authentic mechanical pluck)
    const peakGain = 0.24 + velocity * 0.08;

    noteGain.gain.setValueAtTime(0.0001, startTime);
    noteGain.gain.linearRampToValueAtTime(peakGain, startTime + 0.003);
    noteGain.gain.exponentialRampToValueAtTime(peakGain * 0.55, startTime + 0.12);
    noteGain.gain.exponentialRampToValueAtTime(0.0008, startTime + decayTime);

    osc8a.start(startTime);
    osc8b.start(startTime);
    osc4.start(startTime);

    let released = false;
    const scheduleRelease = (when: number, releaseSec: number, force = false) => {
      if (released && !force) return;
      released = true;
      const now = Math.max(ctx.currentTime, when);
      try {
        noteGain.gain.cancelScheduledValues(now);
        if (force && ctx.currentTime < startTime) {
          noteGain.gain.setValueAtTime(0.0001, ctx.currentTime);
          osc8a.stop(ctx.currentTime);
          osc8b.stop(ctx.currentTime);
          osc4.stop(ctx.currentTime);
          noteGain.disconnect();
          return;
        }
        noteGain.gain.setValueAtTime(Math.max(0.0001, noteGain.gain.value), now);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, now + releaseSec);
        const end = now + releaseSec + 0.02;
        osc8a.stop(end);
        osc8b.stop(end);
        osc4.stop(end);
      } catch {
        // ignore
      }
    };

    if (fixedDurationSec !== undefined) {
      const endStart = startTime + fixedDurationSec;
      noteGain.gain.setValueAtTime(Math.max(0.0001, peakGain * 0.4), endStart);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, endStart + 0.07);
      const naturalEnd = endStart + 0.09;
      osc8a.stop(naturalEnd);
      osc8b.stop(naturalEnd);
      osc4.stop(naturalEnd);
    } else {
      const autoStop = startTime + decayTime + 0.15;
      osc8a.stop(autoStop);
      osc8b.stop(autoStop);
      osc4.stop(autoStop);
    }

    return {
      stop: (releaseSec = 0.08) => scheduleRelease(ctx.currentTime, releaseSec, true),
    };
  }
}

export const audioEngine = new PianoAudioEngine();
