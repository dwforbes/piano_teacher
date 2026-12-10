import { ColorMode, HandFilter, HintMode, PracticeMode } from '../types/music';
import { INSTRUMENT_OPTIONS, SoundInstrumentId } from './audioEngine';
import { ReferencePitchId, TEMPERAMENT_OPTIONS, TemperamentId } from './temperament';

export interface UserSettings {
  instrumentId: SoundInstrumentId;
  volume: number;
  temperamentId: TemperamentId;
  referencePitch: ReferencePitchId;
  mode: PracticeMode;
  handFilter: HandFilter;
  loopRepeat: boolean;
  focusLoopOnly: boolean;
  tempoPercent: number;
  metronomeOn: boolean;
  metronomeSubdivide: boolean;
  metronomeDropout: boolean;
  countInOn: boolean;
  backingOn: boolean;
  autoRampOn: boolean;
  autoWeanHints: boolean;
  lookAheadMode: boolean;
  rhythmTapOnly: boolean;
  waitPaced: boolean;
  enforceSustainHold: boolean;
  trackTouch: boolean;
  expressiveTempo: boolean;
  keyRangeKey: '61' | '76' | '88';
  colorMode: ColorMode;
  hintMode: HintMode;
  hintOpacity: number;
  showNoteLabels: boolean;
  showKeySigMarks: boolean;
  showAutoFingering: boolean;
  showScoreFingerings: boolean;
  showChordHints: boolean;
  showRomanNumerals: boolean;
  showIntervalTags: boolean;
  showPedalGuide: boolean;
  showPianoRoll: boolean;
  zoom: number;
  selectedStarterId: string;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  instrumentId: 'synth_piano',
  volume: 0.75,
  temperamentId: 'equal',
  referencePitch: '440',
  mode: 'wait',
  handFilter: 'both',
  loopRepeat: false,
  focusLoopOnly: true,
  tempoPercent: 65,
  metronomeOn: true,
  metronomeSubdivide: false,
  metronomeDropout: false,
  countInOn: true,
  backingOn: true,
  autoRampOn: true,
  autoWeanHints: false,
  lookAheadMode: false,
  rhythmTapOnly: false,
  waitPaced: true,
  enforceSustainHold: false,
  trackTouch: false,
  expressiveTempo: true,
  keyRangeKey: '61',
  colorMode: 'hand',
  hintMode: 'always',
  hintOpacity: 0.75,
  showNoteLabels: false,
  showKeySigMarks: true,
  showAutoFingering: true,
  showScoreFingerings: true,
  showChordHints: true,
  showRomanNumerals: false,
  showIntervalTags: false,
  showPedalGuide: false,
  showPianoRoll: false,
  zoom: 0.95,
  selectedStarterId: 'starter_ode_to_joy',
};

const SETTINGS_STORAGE_KEY = 'clavierlab_settings_v1';

const VALID_INSTRUMENTS = new Set<string>(INSTRUMENT_OPTIONS.map((o) => o.id));
const VALID_TEMPERAMENTS = new Set<string>(TEMPERAMENT_OPTIONS.map((t) => t.id));
const VALID_PITCHES = new Set<string>(['440', '415']);
const VALID_MODES = new Set<string>(['wait', 'rhythm', 'listen']);
const VALID_HAND_FILTERS = new Set<string>(['both', 'RH', 'LH']);
const VALID_KEY_RANGES = new Set<string>(['61', '76', '88']);
const VALID_COLOR_MODES = new Set<string>(['hand', 'voice']);
const VALID_HINT_MODES = new Set<string>(['always', 'fade', 'hesitation', 'off']);

export function loadUserSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_USER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;

    return {
      instrumentId:
        typeof parsed.instrumentId === 'string' && VALID_INSTRUMENTS.has(parsed.instrumentId)
          ? (parsed.instrumentId as SoundInstrumentId)
          : DEFAULT_USER_SETTINGS.instrumentId,
      volume:
        typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
          ? parsed.volume
          : DEFAULT_USER_SETTINGS.volume,
      temperamentId:
        typeof parsed.temperamentId === 'string' && VALID_TEMPERAMENTS.has(parsed.temperamentId)
          ? (parsed.temperamentId as TemperamentId)
          : DEFAULT_USER_SETTINGS.temperamentId,
      referencePitch:
        typeof parsed.referencePitch === 'string' && VALID_PITCHES.has(parsed.referencePitch)
          ? (parsed.referencePitch as ReferencePitchId)
          : DEFAULT_USER_SETTINGS.referencePitch,
      mode:
        typeof parsed.mode === 'string' && VALID_MODES.has(parsed.mode)
          ? (parsed.mode as PracticeMode)
          : DEFAULT_USER_SETTINGS.mode,
      handFilter:
        typeof parsed.handFilter === 'string' && VALID_HAND_FILTERS.has(parsed.handFilter)
          ? (parsed.handFilter as HandFilter)
          : DEFAULT_USER_SETTINGS.handFilter,
      loopRepeat:
        typeof parsed.loopRepeat === 'boolean'
          ? parsed.loopRepeat
          : DEFAULT_USER_SETTINGS.loopRepeat,
      focusLoopOnly:
        typeof parsed.focusLoopOnly === 'boolean'
          ? parsed.focusLoopOnly
          : DEFAULT_USER_SETTINGS.focusLoopOnly,
      tempoPercent:
        typeof parsed.tempoPercent === 'number' && parsed.tempoPercent >= 25 && parsed.tempoPercent <= 120
          ? parsed.tempoPercent
          : DEFAULT_USER_SETTINGS.tempoPercent,
      metronomeOn:
        typeof parsed.metronomeOn === 'boolean'
          ? parsed.metronomeOn
          : DEFAULT_USER_SETTINGS.metronomeOn,
      metronomeSubdivide:
        typeof parsed.metronomeSubdivide === 'boolean'
          ? parsed.metronomeSubdivide
          : DEFAULT_USER_SETTINGS.metronomeSubdivide,
      metronomeDropout:
        typeof parsed.metronomeDropout === 'boolean'
          ? parsed.metronomeDropout
          : DEFAULT_USER_SETTINGS.metronomeDropout,
      countInOn:
        typeof parsed.countInOn === 'boolean'
          ? parsed.countInOn
          : DEFAULT_USER_SETTINGS.countInOn,
      backingOn:
        typeof parsed.backingOn === 'boolean'
          ? parsed.backingOn
          : DEFAULT_USER_SETTINGS.backingOn,
      autoRampOn:
        typeof parsed.autoRampOn === 'boolean'
          ? parsed.autoRampOn
          : DEFAULT_USER_SETTINGS.autoRampOn,
      autoWeanHints:
        typeof parsed.autoWeanHints === 'boolean'
          ? parsed.autoWeanHints
          : DEFAULT_USER_SETTINGS.autoWeanHints,
      lookAheadMode:
        typeof parsed.lookAheadMode === 'boolean'
          ? parsed.lookAheadMode
          : DEFAULT_USER_SETTINGS.lookAheadMode,
      rhythmTapOnly:
        typeof parsed.rhythmTapOnly === 'boolean'
          ? parsed.rhythmTapOnly
          : DEFAULT_USER_SETTINGS.rhythmTapOnly,
      waitPaced:
        typeof parsed.waitPaced === 'boolean'
          ? parsed.waitPaced
          : DEFAULT_USER_SETTINGS.waitPaced,
      enforceSustainHold:
        typeof parsed.enforceSustainHold === 'boolean'
          ? parsed.enforceSustainHold
          : DEFAULT_USER_SETTINGS.enforceSustainHold,
      trackTouch:
        typeof parsed.trackTouch === 'boolean'
          ? parsed.trackTouch
          : DEFAULT_USER_SETTINGS.trackTouch,
      expressiveTempo:
        typeof parsed.expressiveTempo === 'boolean'
          ? parsed.expressiveTempo
          : DEFAULT_USER_SETTINGS.expressiveTempo,
      keyRangeKey:
        typeof parsed.keyRangeKey === 'string' && VALID_KEY_RANGES.has(parsed.keyRangeKey)
          ? (parsed.keyRangeKey as '61' | '76' | '88')
          : DEFAULT_USER_SETTINGS.keyRangeKey,
      colorMode:
        typeof parsed.colorMode === 'string' && VALID_COLOR_MODES.has(parsed.colorMode)
          ? (parsed.colorMode as ColorMode)
          : DEFAULT_USER_SETTINGS.colorMode,
      hintMode:
        typeof parsed.hintMode === 'string' && VALID_HINT_MODES.has(parsed.hintMode)
          ? (parsed.hintMode as HintMode)
          : DEFAULT_USER_SETTINGS.hintMode,
      hintOpacity:
        typeof parsed.hintOpacity === 'number' && parsed.hintOpacity >= 0 && parsed.hintOpacity <= 1
          ? parsed.hintOpacity
          : DEFAULT_USER_SETTINGS.hintOpacity,
      showNoteLabels:
        typeof parsed.showNoteLabels === 'boolean'
          ? parsed.showNoteLabels
          : DEFAULT_USER_SETTINGS.showNoteLabels,
      showKeySigMarks:
        typeof parsed.showKeySigMarks === 'boolean'
          ? parsed.showKeySigMarks
          : DEFAULT_USER_SETTINGS.showKeySigMarks,
      showAutoFingering:
        typeof parsed.showAutoFingering === 'boolean'
          ? parsed.showAutoFingering
          : DEFAULT_USER_SETTINGS.showAutoFingering,
      showScoreFingerings:
        typeof parsed.showScoreFingerings === 'boolean'
          ? parsed.showScoreFingerings
          : DEFAULT_USER_SETTINGS.showScoreFingerings,
      showChordHints:
        typeof parsed.showChordHints === 'boolean'
          ? parsed.showChordHints
          : DEFAULT_USER_SETTINGS.showChordHints,
      showRomanNumerals:
        typeof parsed.showRomanNumerals === 'boolean'
          ? parsed.showRomanNumerals
          : DEFAULT_USER_SETTINGS.showRomanNumerals,
      showIntervalTags:
        typeof parsed.showIntervalTags === 'boolean'
          ? parsed.showIntervalTags
          : DEFAULT_USER_SETTINGS.showIntervalTags,
      showPedalGuide:
        typeof parsed.showPedalGuide === 'boolean'
          ? parsed.showPedalGuide
          : DEFAULT_USER_SETTINGS.showPedalGuide,
      showPianoRoll:
        typeof parsed.showPianoRoll === 'boolean'
          ? parsed.showPianoRoll
          : DEFAULT_USER_SETTINGS.showPianoRoll,
      zoom:
        typeof parsed.zoom === 'number' && parsed.zoom >= 0.6 && parsed.zoom <= 1.5
          ? parsed.zoom
          : DEFAULT_USER_SETTINGS.zoom,
      selectedStarterId:
        typeof parsed.selectedStarterId === 'string' && parsed.selectedStarterId.length > 0
          ? parsed.selectedStarterId
          : DEFAULT_USER_SETTINGS.selectedStarterId,
    };
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
}

export function saveUserSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}
