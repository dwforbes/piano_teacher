import JSZip from 'jszip';
import { assignAutoFingerings } from './fingeringSolver';
import { analyzeDifficulty } from './difficultyAnalyzer';
import {
  ChordSlice,
  Hand,
  HandFilter,
  KeySignatureInfo,
  MeasureInfo,
  NoteEvent,
  ParsedScore,
  TempoEvent,
  VOICE_COLORS,
  VoiceInfo,
} from '../types/music';

const DYNAMICS_VELOCITY: Record<string, number> = {
  ppp: 0.22,
  pp: 0.32,
  p: 0.44,
  mp: 0.56,
  mf: 0.68,
  f: 0.80,
  ff: 0.92,
  fff: 0.98,
  fp: 0.78,
  sfz: 0.90,
  sf: 0.88,
  rfz: 0.86,
};

const STEP_TO_SEMITONE: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const SHARP_ORDER: Array<{ natural: string; altered: string; pc: number }> = [
  { natural: 'F', altered: 'F♯', pc: 6 },
  { natural: 'C', altered: 'C♯', pc: 1 },
  { natural: 'G', altered: 'G♯', pc: 8 },
  { natural: 'D', altered: 'D♯', pc: 3 },
  { natural: 'A', altered: 'A♯', pc: 10 },
  { natural: 'E', altered: 'E♯', pc: 5 },
  { natural: 'B', altered: 'B♯', pc: 0 },
];

const FLAT_ORDER: Array<{ natural: string; altered: string; pc: number }> = [
  { natural: 'B', altered: 'B♭', pc: 10 },
  { natural: 'E', altered: 'E♭', pc: 3 },
  { natural: 'A', altered: 'A♭', pc: 8 },
  { natural: 'D', altered: 'D♭', pc: 1 },
  { natural: 'G', altered: 'G♭', pc: 6 },
  { natural: 'C', altered: 'C♭', pc: 11 },
  { natural: 'F', altered: 'F♭', pc: 4 },
];

const KEY_NAMES_BY_FIFTHS: Record<
  number,
  { major: string; minor: string; majorPc: number; minorPc: number }
> = {
  '-7': { major: 'C♭ major', minor: 'A♭ minor', majorPc: 11, minorPc: 8 },
  '-6': { major: 'G♭ major', minor: 'E♭ minor', majorPc: 6, minorPc: 3 },
  '-5': { major: 'D♭ major', minor: 'B♭ minor', majorPc: 1, minorPc: 10 },
  '-4': { major: 'A♭ major', minor: 'F minor', majorPc: 8, minorPc: 5 },
  '-3': { major: 'E♭ major', minor: 'C minor', majorPc: 3, minorPc: 0 },
  '-2': { major: 'B♭ major', minor: 'G minor', majorPc: 10, minorPc: 7 },
  '-1': { major: 'F major', minor: 'D minor', majorPc: 5, minorPc: 2 },
  '0': { major: 'C major', minor: 'A minor', majorPc: 0, minorPc: 9 },
  '1': { major: 'G major', minor: 'E minor', majorPc: 7, minorPc: 4 },
  '2': { major: 'D major', minor: 'B minor', majorPc: 2, minorPc: 11 },
  '3': { major: 'A major', minor: 'F♯ minor', majorPc: 9, minorPc: 6 },
  '4': { major: 'E major', minor: 'C♯ minor', majorPc: 4, minorPc: 1 },
  '5': { major: 'B major', minor: 'G♯ minor', majorPc: 11, minorPc: 8 },
  '6': { major: 'F♯ major', minor: 'D♯ minor', majorPc: 6, minorPc: 3 },
  '7': { major: 'C♯ major', minor: 'A♯ minor', majorPc: 1, minorPc: 10 },
};

export function buildKeySignatureInfo(
  fifthsRaw: number,
  explicitMode?: string | null,
  titleHint?: string,
  anchorMidis?: number[],
): KeySignatureInfo {
  const fifths = Math.max(-7, Math.min(7, Math.round(fifthsRaw)));
  const info = KEY_NAMES_BY_FIFTHS[fifths] ?? KEY_NAMES_BY_FIFTHS[0];
  const count = Math.abs(fifths);
  const symbol: '♯' | '♭' | '' = fifths > 0 ? '♯' : fifths < 0 ? '♭' : '';
  const suffix = count === 0 ? 'no ♯/♭' : `${count}${symbol}`;

  // Determine Major vs Minor cleanly
  let resolvedMode: 'major' | 'minor' | 'both' = 'both';
  if (explicitMode?.toLowerCase() === 'major') {
    resolvedMode = 'major';
  } else if (explicitMode?.toLowerCase() === 'minor') {
    resolvedMode = 'minor';
  } else if (titleHint && /\bminor\b/i.test(titleHint)) {
    resolvedMode = 'minor';
  } else if (titleHint && /\bmajor\b/i.test(titleHint)) {
    resolvedMode = 'major';
  } else if (anchorMidis && anchorMidis.length > 0) {
    // Check final/opening lowest tonic notes against major vs relative minor pitch class
    let majScore = 0;
    let minScore = 0;
    for (const m of anchorMidis) {
      const pc = ((m % 12) + 12) % 12;
      if (pc === info.majorPc) majScore++;
      if (pc === info.minorPc) minScore++;
    }
    if (minScore > majScore) resolvedMode = 'minor';
    else if (majScore > minScore) resolvedMode = 'major';
  }

  const keyName =
    resolvedMode === 'major'
      ? info.major
      : resolvedMode === 'minor'
        ? info.minor
        : `${info.major} / ${info.minor}`;

  const mods =
    fifths > 0
      ? SHARP_ORDER.slice(0, count).map((x) => ({
          natural: x.natural,
          altered: x.altered,
          midiPitchClass: x.pc,
        }))
      : fifths < 0
        ? FLAT_ORDER.slice(0, count).map((x) => ({
            natural: x.natural,
            altered: x.altered,
            midiPitchClass: x.pc,
          }))
        : [];

  return {
    fifths,
    label: `${keyName} (${suffix})`,
    relativeLabel: `${info.major} / ${info.minor}`,
    accidentalSymbol: symbol,
    modifications: mods,
  };
}

export function midiToPitchName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  const note = MIDI_NOTE_NAMES[((midi % 12) + 12) % 12];
  return `${note}${octave}`;
}

export function pitchToMidi(step: string, alter: number, octave: number): number {
  const base = STEP_TO_SEMITONE[step.toUpperCase()] ?? 0;
  return (octave + 1) * 12 + base + alter;
}

/**
 * Extracts MusicXML text from a File (.xml, .musicxml, or compressed .mxl)
 */
export async function extractMusicXmlFromFile(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.mxl')) {
    const buffer = await file.arrayBuffer();
    return extractMusicXmlFromMxlBuffer(buffer);
  }
  return file.text();
}

export async function extractMusicXmlFromMxlBuffer(buffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const parser = new DOMParser();
    const doc = parser.parseFromString(containerXml, 'application/xml');
    const rootfile = doc.querySelector('rootfile');
    const fullPath = rootfile?.getAttribute('full-path');
    if (fullPath && zip.file(fullPath)) {
      return zip.file(fullPath)!.async('string');
    }
  }
  // Fallback: find first .xml or .musicxml not in META-INF
  for (const path of Object.keys(zip.files)) {
    if (
      !path.startsWith('META-INF/') &&
      (path.endsWith('.xml') || path.endsWith('.musicxml'))
    ) {
      return zip.files[path].async('string');
    }
  }
  throw new Error('Could not find a MusicXML document inside the .mxl archive.');
}

function getDirectChildText(el: Element, tagName: string): string | null {
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].tagName === tagName) {
      return el.children[i].textContent?.trim() ?? null;
    }
  }
  return null;
}

function getDirectChild(el: Element, tagName: string): Element | null {
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].tagName === tagName) {
      return el.children[i];
    }
  }
  return null;
}

function simpleHash(str: string): string {
  let hash = 5381;
  for (let i = 0; i < Math.min(str.length, 4000); i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36);
}

/**
 * Parses a MusicXML string into a clean polyphonic ParsedScore model
 * supporting multiple staves, multiple parts, voices, chords, backups, forwards, and ties.
 */
export function parseMusicXml(xmlText: string, explicitId?: string): ParsedScore {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error(`Invalid MusicXML: ${parseError.textContent?.slice(0, 140)}`);
  }

  const workTitle =
    doc.querySelector('work > work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    'Untitled Piece';

  const composer =
    doc.querySelector('identification > creator[type="composer"]')?.textContent?.trim() ||
    doc.querySelector('identification > creator')?.textContent?.trim() ||
    'Unknown Composer';

  const partElements = Array.from(doc.querySelectorAll('score-partwise > part'));
  if (partElements.length === 0) {
    throw new Error('No <part> elements found. Only score-partwise MusicXML is supported.');
  }

  // First pass: determine measure grid from the first part (and scan tempo markings)
  const firstPartMeasures = Array.from(partElements[0].children).filter(
    (c) => c.tagName === 'measure',
  );

  let defaultTempoBpm = 72;
  let currentTempoBpm = 72;
  let foundExplicitTempo = false;
  let currentBeats = 4;
  let currentBeatType = 4;
  let currentKeyFifths = 0;
  let initialKeyFifths = 0;
  let initialKeyMode: string | null = null;
  let foundInitialKey = false;
  let runningBeat = 0;

  const measures: MeasureInfo[] = [];

  for (let mIdx = 0; mIdx < firstPartMeasures.length; mIdx++) {
    const mEl = firstPartMeasures[mIdx];
    const numAttr = mEl.getAttribute('number');
    const parsedNum = numAttr ? parseInt(numAttr, 10) : mIdx + 1;
    const displayNum = Number.isFinite(parsedNum) ? parsedNum : mIdx + 1;

    // Check key signature inside attributes
    const keyEl = mEl.querySelector('attributes > key');
    if (keyEl) {
      const f = parseInt(getDirectChildText(keyEl, 'fifths') ?? '', 10);
      if (Number.isFinite(f)) {
        currentKeyFifths = f;
        if (!foundInitialKey) {
          initialKeyFifths = f;
          initialKeyMode = getDirectChildText(keyEl, 'mode');
          foundInitialKey = true;
        }
      }
    }

    // Check time signature inside attributes
    const timeEl = mEl.querySelector('attributes > time');
    if (timeEl) {
      const b = parseInt(getDirectChildText(timeEl, 'beats') ?? '', 10);
      const bt = parseInt(getDirectChildText(timeEl, 'beat-type') ?? '', 10);
      if (Number.isFinite(b) && b > 0 && Number.isFinite(bt) && bt > 0) {
        currentBeats = b;
        currentBeatType = bt;
      }
    }

    // Check tempo in sound or metronome
    const soundTempoEl = mEl.querySelector('sound[tempo]');
    if (soundTempoEl) {
      const t = parseFloat(soundTempoEl.getAttribute('tempo') ?? '');
      if (Number.isFinite(t) && t > 10 && t < 400) {
        currentTempoBpm = t;
        if (!foundExplicitTempo) {
          defaultTempoBpm = t;
          foundExplicitTempo = true;
        }
      }
    } else {
      const perMinEl = mEl.querySelector('direction > direction-type > metronome > per-minute');
      if (perMinEl) {
        const t = parseFloat(perMinEl.textContent ?? '');
        if (Number.isFinite(t) && t > 10 && t < 400) {
          currentTempoBpm = t;
          if (!foundExplicitTempo) {
            defaultTempoBpm = t;
            foundExplicitTempo = true;
          }
        }
      }
    }

    // Quarter-note duration of this measure
    const nominalDurationBeats = currentBeats * (4 / currentBeatType);

    measures.push({
      index: mIdx,
      number: displayNum,
      startBeat: runningBeat,
      durationBeats: nominalDurationBeats,
      timeSigBeats: currentBeats,
      timeSigBeatType: currentBeatType,
      tempoBpm: currentTempoBpm,
      keyFifths: currentKeyFifths,
    });

    runningBeat += nominalDurationBeats;
  }

  // Second pass: parse notes, tempo events, and dynamics across all parts
  const rawNotes: NoteEvent[] = [];
  const tempoEvents: TempoEvent[] = [];
  let noteCounter = 0;

  // Keep track of open tied notes by `${partIndex}:${staff}:${voice}:${midi}`
  const openTies = new Map<string, NoteEvent>();

  for (let pIdx = 0; pIdx < partElements.length; pIdx++) {
    const partEl = partElements[pIdx];
    const partMeasures = Array.from(partEl.children).filter((c) => c.tagName === 'measure');
    let divisions = 1;
    let totalStaves = 1;
    let currentDynamicVel = 0.68; // mf default

    for (let mIdx = 0; mIdx < partMeasures.length; mIdx++) {
      const mEl = partMeasures[mIdx];
      const mInfo = measures[mIdx];
      if (!mInfo) continue;

      let cursorDivs = 0;
      let lastNonChordStartDivs = 0;
      let maxDivsInMeasure = 0;

      for (let i = 0; i < mEl.children.length; i++) {
        const child = mEl.children[i];

        if (child.tagName === 'direction') {
          // Extract dynamic markings (pp..ff) and mid-measure / per-measure tempo changes
          const dynEl = child.querySelector('direction-type > dynamics');
          if (dynEl && dynEl.children.length > 0) {
            const dynTag = dynEl.children[0].tagName.toLowerCase();
            if (dynTag in DYNAMICS_VELOCITY) {
              currentDynamicVel = DYNAMICS_VELOCITY[dynTag];
            }
          }

          if (pIdx === 0) {
            const soundEl = child.querySelector('sound[tempo]');
            const perMinEl = child.querySelector('direction-type > metronome > per-minute');
            const wordsText = child.querySelector('direction-type > words')?.textContent?.trim();
            const parsedTempo = soundEl
              ? parseFloat(soundEl.getAttribute('tempo') ?? '')
              : perMinEl
                ? parseFloat(perMinEl.textContent ?? '')
                : NaN;
            if (Number.isFinite(parsedTempo) && parsedTempo > 10 && parsedTempo < 400) {
              const evBeat = mInfo.startBeat + cursorDivs / Math.max(1, divisions);
              tempoEvents.push({
                beat: evBeat,
                bpm: parsedTempo,
                measureNumber: mInfo.number,
                label: wordsText || undefined,
              });
            }
          }
        } else if (child.tagName === 'sound' && pIdx === 0) {
          const parsedTempo = parseFloat(child.getAttribute('tempo') ?? '');
          if (Number.isFinite(parsedTempo) && parsedTempo > 10 && parsedTempo < 400) {
            const evBeat = mInfo.startBeat + cursorDivs / Math.max(1, divisions);
            tempoEvents.push({
              beat: evBeat,
              bpm: parsedTempo,
              measureNumber: mInfo.number,
            });
          }
        } else if (child.tagName === 'attributes') {
          const divText = getDirectChildText(child, 'divisions');
          if (divText) {
            const d = parseFloat(divText);
            if (Number.isFinite(d) && d > 0) divisions = d;
          }
          const stavesText = getDirectChildText(child, 'staves');
          if (stavesText) {
            const s = parseInt(stavesText, 10);
            if (Number.isFinite(s) && s > 0) totalStaves = s;
          }
        } else if (child.tagName === 'backup') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs = Math.max(0, cursorDivs - dur);
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'forward') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs += dur;
          lastNonChordStartDivs = cursorDivs;
          if (cursorDivs > maxDivsInMeasure) maxDivsInMeasure = cursorDivs;
        } else if (child.tagName === 'note') {
          // Skip grace notes from rhythmic timeline
          if (getDirectChild(child, 'grace')) continue;

          const isChord = Boolean(getDirectChild(child, 'chord'));
          const isRest = Boolean(getDirectChild(child, 'rest'));
          const durDivs = parseFloat(getDirectChildText(child, 'duration') ?? '0');

          const noteStartDivs = isChord ? lastNonChordStartDivs : cursorDivs;
          if (!isChord) {
            lastNonChordStartDivs = cursorDivs;
            cursorDivs += durDivs;
            if (cursorDivs > maxDivsInMeasure) maxDivsInMeasure = cursorDivs;
          }

          if (isRest) continue;

          const pitchEl = getDirectChild(child, 'pitch');
          if (!pitchEl) continue;

          const step = getDirectChildText(pitchEl, 'step') ?? 'C';
          const alter = parseInt(getDirectChildText(pitchEl, 'alter') ?? '0', 10) || 0;
          const octave = parseInt(getDirectChildText(pitchEl, 'octave') ?? '4', 10);
          const midi = pitchToMidi(step, alter, octave);

          const staff = parseInt(getDirectChildText(child, 'staff') ?? '1', 10) || 1;
          const voiceRaw = getDirectChildText(child, 'voice') ?? '1';
          const voiceKey = partElements.length > 1 ? `p${pIdx}:v${voiceRaw}` : `s${staff}:v${voiceRaw}`;

          // Determine hand:
          // - Single grand-staff piano part: staff 1 = RH, staff >= 2 = LH
          // - Multi-part score (e.g. 6-part open score): top half of parts = RH, bottom half = LH
          let hand: Hand;
          if (partElements.length === 1 && totalStaves >= 2) {
            hand = staff <= 1 ? 'RH' : 'LH';
          } else if (partElements.length > 1) {
            hand = pIdx < Math.ceil(partElements.length / 2) ? 'RH' : 'LH';
          } else {
            hand = midi >= 60 ? 'RH' : 'LH';
          }

          // Inspect ties
          let tieStart = false;
          let tieStop = false;
          for (let j = 0; j < child.children.length; j++) {
            const sub = child.children[j];
            if (sub.tagName === 'tie') {
              const tType = sub.getAttribute('type');
              if (tType === 'start') tieStart = true;
              if (tType === 'stop') tieStop = true;
            }
          }

          // Inspect fingering
          const fingeringEl = child.querySelector('notations > technical > fingering');
          const fingering = fingeringEl?.textContent?.trim() || undefined;

          const beatInMeasure = noteStartDivs / divisions;
          const durationBeats = Math.max(0.0625, durDivs / divisions);
          const startBeat = mInfo.startBeat + beatInMeasure;

          const tieKey = `${pIdx}:${staff}:${voiceRaw}:${midi}`;
          const existingTiedOrigin = tieStop ? openTies.get(tieKey) : undefined;
          const isTiedContinuation = Boolean(tieStop && existingTiedOrigin);

          if (existingTiedOrigin) {
            existingTiedOrigin.soundingDurationBeats += durationBeats;
            if (!tieStart) {
              openTies.delete(tieKey);
            }
          }

          const noteEvent: NoteEvent = {
            id: `n_${noteCounter++}`,
            measureIndex: mIdx,
            measureNumber: mInfo.number,
            beatInMeasure,
            startBeat,
            durationBeats,
            soundingDurationBeats: durationBeats,
            midi,
            pitchName: midiToPitchName(midi),
            hand,
            staff,
            partIndex: pIdx,
            voiceKey,
            voiceIndex: 1, // populated below
            isTiedContinuation,
            dynamicVelocity: currentDynamicVel,
            fingering,
          };

          if (tieStart && !isTiedContinuation) {
            openTies.set(tieKey, noteEvent);
          }

          rawNotes.push(noteEvent);
        }
      }

      // Handle anacrusis / pickup measure duration adjustment for measure 0 if shorter than nominal
      if (pIdx === 0 && mIdx === 0 && maxDivsInMeasure > 0) {
        const actualBeats = maxDivsInMeasure / divisions;
        if (actualBeats < mInfo.durationBeats - 0.01) {
          const delta = mInfo.durationBeats - actualBeats;
          mInfo.durationBeats = actualBeats;
          for (let k = 1; k < measures.length; k++) {
            measures[k].startBeat -= delta;
          }
        }
      }
    }
  }

  // Group voices, sort highest average pitch -> lowest average pitch (Soprano = Voice 1 ... Bass = Voice N)
  const voiceStats = new Map<
    string,
    { sumMidi: number; count: number; handVotes: Record<Hand, number> }
  >();
  for (const n of rawNotes) {
    const entry = voiceStats.get(n.voiceKey) ?? {
      sumMidi: 0,
      count: 0,
      handVotes: { RH: 0, LH: 0 },
    };
    entry.sumMidi += n.midi;
    entry.count += 1;
    entry.handVotes[n.hand] += 1;
    voiceStats.set(n.voiceKey, entry);
  }

  const sortedVoiceEntries = Array.from(voiceStats.entries())
    .map(([voiceKey, st]) => ({
      voiceKey,
      avgMidi: st.sumMidi / Math.max(1, st.count),
      noteCount: st.count,
      hand: (st.handVotes.RH >= st.handVotes.LH ? 'RH' : 'LH') as Hand,
    }))
    .sort((a, b) => b.avgMidi - a.avgMidi);

  const voiceKeyToIndex = new Map<string, number>();
  const voices: VoiceInfo[] = sortedVoiceEntries.map((v, idx) => {
    const voiceIndex = idx + 1;
    voiceKeyToIndex.set(v.voiceKey, voiceIndex);
    return {
      voiceKey: v.voiceKey,
      voiceIndex,
      label: `Voice ${voiceIndex}`,
      hand: v.hand,
      color: VOICE_COLORS[idx % VOICE_COLORS.length],
      noteCount: v.noteCount,
      avgMidi: v.avgMidi,
    };
  });

  let minMidi = 127;
  let maxMidi = 0;

  for (const n of rawNotes) {
    n.voiceIndex = voiceKeyToIndex.get(n.voiceKey) ?? 1;
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
  }

  rawNotes.sort((a, b) => {
    if (Math.abs(a.startBeat - b.startBeat) > 1e-4) return a.startBeat - b.startBeat;
    return a.midi - b.midi;
  });

  // Compute ergonomic auto-fingerings for both hands (preserving any explicit score fingerings)
  const fingeringAnalysis = assignAutoFingerings(rawNotes);

  // Gather first & final lowest notes to infer major vs relative minor when MusicXML omits <mode>
  const anchorMidis: number[] = [];
  if (rawNotes.length > 0) {
    const firstBeat = rawNotes[0].startBeat;
    const firstSliceNotes = rawNotes.filter((n) => Math.abs(n.startBeat - firstBeat) < 0.05);
    anchorMidis.push(Math.min(...firstSliceNotes.map((n) => n.midi)));

    const lastBeat = rawNotes[rawNotes.length - 1].startBeat;
    const lastSliceNotes = rawNotes.filter((n) => Math.abs(n.startBeat - lastBeat) < 0.05);
    anchorMidis.push(Math.min(...lastSliceNotes.map((n) => n.midi)));
  }

  const keySignature = buildKeySignatureInfo(
    initialKeyFifths,
    initialKeyMode,
    workTitle,
    anchorMidis,
  );

  const difficulty = analyzeDifficulty({
    notes: rawNotes,
    bpm: defaultTempoBpm,
    keySignature,
    precomputedFingering: fingeringAnalysis,
  });

  // Deduplicate tempoEvents at the same beat (keep last declared at that beat)
  tempoEvents.sort((a, b) => a.beat - b.beat);
  const dedupedTempos: TempoEvent[] = [];
  for (const ev of tempoEvents) {
    const prev = dedupedTempos[dedupedTempos.length - 1];
    if (prev && Math.abs(prev.beat - ev.beat) < 1e-3) {
      dedupedTempos[dedupedTempos.length - 1] = ev;
    } else {
      dedupedTempos.push(ev);
    }
  }

  return {
    id: explicitId ?? `custom_${simpleHash(xmlText)}`,
    title: workTitle,
    composer,
    xmlText,
    defaultTempoBpm,
    tempoEvents: dedupedTempos,
    keySignature,
    difficulty,
    measures,
    notes: rawNotes,
    voices,
    minMidi: rawNotes.length > 0 ? minMidi : 36,
    maxMidi: rawNotes.length > 0 ? maxMidi : 96,
  };
}

/**
 * Filters an already-parsed MusicXML Document in place so only the requested
 * single hand ('RH' or 'LH') remains in the engraved score.
 * - Grand-staff single-part scores: removes the other staff & clef, sets <staves>1</staves>,
 *   rewrites kept notes/directions to staff 1, and reconstructs exact <backup>/<forward>
 *   timelines per kept voice so beats and measure numbers stay 100% aligned.
 * - Multi-part open scores: removes parts (and <score-part> declarations) of the other hand.
 */
function filterDocToSingleHand(doc: Document, hand: Hand): void {
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  if (parts.length === 0) return;

  // Multi-part score (e.g., open-score counterpoint): remove non-target parts
  if (parts.length > 1) {
    const splitIdx = Math.ceil(parts.length / 2);
    const removedPartIds = new Set<string>();
    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      const partHand: Hand = pIdx < splitIdx ? 'RH' : 'LH';
      if (partHand !== hand) {
        const pid = parts[pIdx].getAttribute('id');
        if (pid) removedPartIds.add(pid);
        parts[pIdx].parentElement?.removeChild(parts[pIdx]);
      }
    }
    if (removedPartIds.size > 0) {
      const scoreParts = Array.from(doc.querySelectorAll('score-partwise > part-list > score-part'));
      for (const sp of scoreParts) {
        const pid = sp.getAttribute('id');
        if (pid && removedPartIds.has(pid)) {
          sp.parentElement?.removeChild(sp);
        }
      }
    }
    return;
  }

  // Single-part score: only prune if it actually has >= 2 staves
  const partEl = parts[0];
  const hasMultiStaff = Array.from(partEl.querySelectorAll('attributes > staves')).some(
    (el) => (parseInt(el.textContent?.trim() ?? '1', 10) || 1) >= 2,
  );
  if (!hasMultiStaff) return;

  const targetStaff = hand === 'RH' ? 1 : 2;
  const partMeasures = Array.from(partEl.children).filter((c) => c.tagName === 'measure');

  let divisions = 1;
  let currentBeats = 4;
  let currentBeatType = 4;

  interface TimedElement {
    startDivs: number;
    el: Element;
  }
  interface TimedNote {
    startDivs: number;
    durDivs: number;
    isChord: boolean;
    isGrace: boolean;
    el: Element;
  }

  for (const mEl of partMeasures) {
    const startItems: Element[] = [];
    const endBarlines: Element[] = [];
    const timedMeta: TimedElement[] = []; // mid-measure attributes & directions
    const voiceBuckets = new Map<string, TimedNote[]>();
    const voiceOrder: string[] = [];

    let cursorDivs = 0;
    let lastNonChordStartDivs = 0;

    const children = Array.from(mEl.children);
    for (const child of children) {
      const tag = child.tagName;

      if (tag === 'attributes') {
        const divText = getDirectChildText(child, 'divisions');
        if (divText) {
          const d = parseFloat(divText);
          if (Number.isFinite(d) && d > 0) divisions = d;
        }
        const timeEl = getDirectChild(child, 'time');
        if (timeEl) {
          const b = parseInt(getDirectChildText(timeEl, 'beats') ?? '', 10);
          const bt = parseInt(getDirectChildText(timeEl, 'beat-type') ?? '', 10);
          if (Number.isFinite(b) && b > 0 && Number.isFinite(bt) && bt > 0) {
            currentBeats = b;
            currentBeatType = bt;
          }
        }

        // Collapse <staves>2</staves> -> <staves>1</staves>
        const stavesEl = getDirectChild(child, 'staves');
        if (stavesEl) {
          stavesEl.textContent = '1';
        }

        // Keep only the target staff's <clef> and renumber to "1"
        const clefs = Array.from(child.children).filter((c) => c.tagName === 'clef');
        for (const clef of clefs) {
          const numAttr = clef.getAttribute('number');
          const clefStaff = numAttr ? parseInt(numAttr, 10) || 1 : 1;
          if (clefStaff !== targetStaff) {
            child.removeChild(clef);
          } else {
            clef.setAttribute('number', '1');
          }
        }

        // Filter any staff-details for the removed staff
        const staffDetails = Array.from(child.children).filter((c) => c.tagName === 'staff-details');
        for (const sd of staffDetails) {
          const numAttr = sd.getAttribute('number');
          const sdStaff = numAttr ? parseInt(numAttr, 10) || 1 : 1;
          if (sdStaff !== targetStaff) {
            child.removeChild(sd);
          } else if (numAttr) {
            sd.setAttribute('number', '1');
          }
        }

        // Only keep <attributes> if it still has meaningful children
        if (child.children.length > 0) {
          if (cursorDivs === 0) {
            startItems.push(child);
          } else {
            timedMeta.push({ startDivs: cursorDivs, el: child });
          }
        }
      } else if (tag === 'print') {
        const layouts = Array.from(child.children).filter((c) => c.tagName === 'staff-layout');
        for (const sl of layouts) {
          const numAttr = sl.getAttribute('number');
          const slStaff = numAttr ? parseInt(numAttr, 10) || 1 : 1;
          if (slStaff !== targetStaff) {
            child.removeChild(sl);
          } else if (numAttr) {
            sl.setAttribute('number', '1');
          }
        }
        startItems.push(child);
      } else if (tag === 'barline') {
        if (child.getAttribute('location') === 'left') {
          startItems.push(child);
        } else {
          endBarlines.push(child);
        }
      } else if (tag === 'direction') {
        const staffEl = getDirectChild(child, 'staff');
        const dirStaff = staffEl ? parseInt(staffEl.textContent?.trim() ?? '1', 10) || 1 : null;
        // Always keep piece-wide expressive/tempo directions (Largo, stretto, metronome, dynamics)
        const isGlobalExpression = Boolean(
          child.querySelector('sound[tempo], direction-type > metronome, direction-type > words, direction-type > rehearsal, direction-type > dynamics'),
        );
        if (isGlobalExpression || dirStaff === null || dirStaff === targetStaff) {
          if (staffEl) staffEl.textContent = '1';
          timedMeta.push({ startDivs: cursorDivs, el: child });
        }
      } else if (tag === 'sound') {
        timedMeta.push({ startDivs: cursorDivs, el: child });
      } else if (tag === 'backup') {
        const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
        cursorDivs = Math.max(0, cursorDivs - dur);
        lastNonChordStartDivs = cursorDivs;
      } else if (tag === 'forward') {
        const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
        cursorDivs += dur;
        lastNonChordStartDivs = cursorDivs;
      } else if (tag === 'note') {
        const isGrace = Boolean(getDirectChild(child, 'grace'));
        const isChord = Boolean(getDirectChild(child, 'chord'));
        const durDivs = isGrace ? 0 : parseFloat(getDirectChildText(child, 'duration') ?? '0');
        const noteStartDivs = isChord ? lastNonChordStartDivs : cursorDivs;

        if (!isChord && !isGrace) {
          lastNonChordStartDivs = cursorDivs;
          cursorDivs += durDivs;
        }

        const staffEl = getDirectChild(child, 'staff');
        const noteStaff = staffEl ? parseInt(staffEl.textContent?.trim() ?? '1', 10) || 1 : 1;
        if (noteStaff !== targetStaff) continue;

        if (staffEl) staffEl.textContent = '1';
        const voiceRaw = getDirectChildText(child, 'voice') ?? '1';
        let bucket = voiceBuckets.get(voiceRaw);
        if (!bucket) {
          bucket = [];
          voiceBuckets.set(voiceRaw, bucket);
          voiceOrder.push(voiceRaw);
        }
        bucket.push({
          startDivs: noteStartDivs,
          durDivs,
          isChord,
          isGrace,
          el: child,
        });
      }
    }

    // Clear and re-emit clean single-staff measure children
    while (mEl.firstChild) {
      mEl.removeChild(mEl.firstChild);
    }

    for (const el of startItems) {
      mEl.appendChild(el);
    }

    // Sort timed directions/mid-measure attributes by startDivs (stable)
    timedMeta.sort((a, b) => a.startDivs - b.startDivs);
    let metaIdx = 0;

    if (voiceOrder.length === 0) {
      // No notes or rests on targetStaff in this measure -> emit a clean whole-measure rest
      for (const m of timedMeta) {
        mEl.appendChild(m.el);
      }
      const measureTotalDivs = Math.max(
        1,
        Math.round(divisions * currentBeats * (4 / Math.max(1, currentBeatType))),
      );
      const restNote = doc.createElement('note');
      const restTag = doc.createElement('rest');
      restTag.setAttribute('measure', 'yes');
      restNote.appendChild(restTag);
      const durEl = doc.createElement('duration');
      durEl.textContent = String(measureTotalDivs);
      restNote.appendChild(durEl);
      const voiceEl = doc.createElement('voice');
      voiceEl.textContent = '1';
      restNote.appendChild(voiceEl);
      const staffEl = doc.createElement('staff');
      staffEl.textContent = '1';
      restNote.appendChild(staffEl);
      mEl.appendChild(restNote);
    } else {
      let prevVoiceCursor = 0;
      for (let vIdx = 0; vIdx < voiceOrder.length; vIdx++) {
        const items = voiceBuckets.get(voiceOrder[vIdx])!;
        if (vIdx > 0 && prevVoiceCursor > 0) {
          const backupEl = doc.createElement('backup');
          const durEl = doc.createElement('duration');
          durEl.textContent = String(Math.round(prevVoiceCursor));
          backupEl.appendChild(durEl);
          mEl.appendChild(backupEl);
        }

        let vCursor = 0;
        let lastEmittedStartDivs: number | null = null;
        for (const item of items) {
          // If a cross-staff chord lost its base note on the other staff, promote this note
          let effectiveIsChord = item.isChord;
          if (
            effectiveIsChord &&
            (lastEmittedStartDivs === null || Math.abs(lastEmittedStartDivs - item.startDivs) > 1e-3)
          ) {
            const chordTag = getDirectChild(item.el, 'chord');
            if (chordTag) item.el.removeChild(chordTag);
            effectiveIsChord = false;
          }

          // On the primary kept voice, interleave directions at their exact beat offsets
          if (vIdx === 0) {
            while (metaIdx < timedMeta.length && timedMeta[metaIdx].startDivs <= item.startDivs + 1e-3) {
              mEl.appendChild(timedMeta[metaIdx].el);
              metaIdx++;
            }
          }

          if (!effectiveIsChord && !item.isGrace && item.startDivs > vCursor + 1e-3) {
            const gap = Math.round(item.startDivs - vCursor);
            if (gap > 0) {
              const fwdEl = doc.createElement('forward');
              const durEl = doc.createElement('duration');
              durEl.textContent = String(gap);
              fwdEl.appendChild(durEl);
              mEl.appendChild(fwdEl);
              vCursor += gap;
            }
          }

          mEl.appendChild(item.el);
          if (!effectiveIsChord && !item.isGrace) {
            lastEmittedStartDivs = item.startDivs;
            vCursor = item.startDivs + item.durDivs;
          }
        }

        if (vIdx === 0) {
          while (metaIdx < timedMeta.length) {
            mEl.appendChild(timedMeta[metaIdx].el);
            metaIdx++;
          }
        }
        prevVoiceCursor = vCursor;
      }
    }

    for (const bl of endBarlines) {
      mEl.appendChild(bl);
    }
  }
}

const BINARY_BEAT_UNITS = [4, 2, 1, 0.5, 0.25, 0.125, 0.0625];

function isBinaryBeatDuration(beats: number): boolean {
  if (beats <= 0) return false;
  for (const unit of BINARY_BEAT_UNITS) {
    if (Math.abs(beats - unit) < 1e-3) return true;
  }
  return false;
}

/**
 * Ensures every <time-modification> tuplet run has explicit
 * <notations><tuplet type="start|stop" number="1"/></notations> tags.
 * OSMD requires explicit <tuplet> notation tags to create VexFlow Tuplets;
 * without them, VexFlow lays out triplet eighths as uncompressed eighths
 * (4.5 beats in a 3/4 bar), causing bar overflow and out-of-order cursor jumps.
 */
function ensureTupletNotations(doc: Document): void {
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  const beamableTypes = new Set(['eighth', '16th', '32nd', '64th']);

  for (const partEl of parts) {
    const partMeasures = Array.from(partEl.children).filter((c) => c.tagName === 'measure');
    let divisions = 1;

    for (const mEl of partMeasures) {
      for (const child of Array.from(mEl.children)) {
        if (child.tagName === 'attributes') {
          const divText = getDirectChildText(child, 'divisions');
          if (divText) {
            const d = parseFloat(divText);
            if (Number.isFinite(d) && d > 0) divisions = d;
          }
        }
      }

      // Group non-chord, non-grace notes by voice
      const voiceNotes = new Map<string, Element[]>();
      for (const child of Array.from(mEl.children)) {
        if (child.tagName !== 'note') continue;
        if (getDirectChild(child, 'chord') || getDirectChild(child, 'grace')) continue;
        const voice = getDirectChildText(child, 'voice') ?? '1';
        let list = voiceNotes.get(voice);
        if (!list) {
          list = [];
          voiceNotes.set(voice, list);
        }
        list.push(child);
      }

      const attachTuplet = (group: Element[]) => {
        if (group.length < 2) return;
        const addTag = (noteEl: Element, type: 'start' | 'stop') => {
          let notations = getDirectChild(noteEl, 'notations');
          if (!notations) {
            notations = doc.createElement('notations');
            noteEl.appendChild(notations);
          }
          const tup = doc.createElement('tuplet');
          tup.setAttribute('type', type);
          tup.setAttribute('number', '1');
          notations.appendChild(tup);
        };
        addTag(group[0], 'start');
        addTag(group[group.length - 1], 'stop');

        // Also beam contiguous pitched short notes within the tuplet if none are beamed yet
        const alreadyBeamed = group.some((n) => Boolean(getDirectChild(n, 'beam')));
        if (!alreadyBeamed) {
          const beamableIndices: number[] = [];
          for (let i = 0; i < group.length; i++) {
            const n = group[i];
            const isRest = Boolean(getDirectChild(n, 'rest'));
            const nType = getDirectChildText(n, 'type') ?? '';
            if (!isRest && beamableTypes.has(nType)) {
              beamableIndices.push(i);
            }
          }
          if (beamableIndices.length >= 2) {
            const contiguous =
              beamableIndices[beamableIndices.length - 1] - beamableIndices[0] + 1 ===
              beamableIndices.length;
            if (contiguous) {
              for (let k = 0; k < beamableIndices.length; k++) {
                const n = group[beamableIndices[k]];
                const beamEl = doc.createElement('beam');
                beamEl.setAttribute('number', '1');
                beamEl.textContent =
                  k === 0 ? 'begin' : k === beamableIndices.length - 1 ? 'end' : 'continue';
                const notations = getDirectChild(n, 'notations');
                if (notations) {
                  n.insertBefore(beamEl, notations);
                } else {
                  n.appendChild(beamEl);
                }
              }
            }
          }
        }
      };

      for (const notesInVoice of voiceNotes.values()) {
        // Skip voices in this measure that already have explicit <notations><tuplet> tags
        if (notesInVoice.some((n) => Boolean(n.querySelector('notations > tuplet')))) {
          continue;
        }

        let group: Element[] = [];
        let groupDur = 0;
        let groupKey = '';

        const flushGroup = () => {
          if (group.length >= 2) {
            attachTuplet(group);
          }
          group = [];
          groupDur = 0;
          groupKey = '';
        };

        for (const noteEl of notesInVoice) {
          const tm = getDirectChild(noteEl, 'time-modification');
          if (!tm) {
            flushGroup();
            continue;
          }
          const act = getDirectChildText(tm, 'actual-notes') ?? '3';
          const norm = getDirectChildText(tm, 'normal-notes') ?? '2';
          const key = `${act}:${norm}`;
          const dur = parseFloat(getDirectChildText(noteEl, 'duration') ?? '0');

          if (group.length > 0 && groupKey !== key) {
            flushGroup();
          }

          groupKey = key;
          group.push(noteEl);
          groupDur += dur;

          if (group.length >= 2 && isBinaryBeatDuration(groupDur / Math.max(1, divisions))) {
            flushGroup();
          }
        }
        flushGroup();
      }
    }
  }
}

/**
 * Merges co-located tempo `<words>` + `<metronome>` markings (e.g. "Adagio sostenuto" + "♩ = 56")
 * into one clean single-line tempo label and separates co-located `<words>` + `<dynamics>`
 * so OSMD never draws two expression directions directly on top of each other.
 */
function cleanOverlappingDirections(doc: Document): void {
  const BEAT_UNIT_GLYPH: Record<string, string> = {
    whole: '𝅝',
    half: '𝅗𝅥',
    quarter: '♩',
    eighth: '♪',
    '16th': '𝅘𝅥𝅯',
  };

  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  for (const part of parts) {
    const measures = Array.from(part.children).filter((c) => c.tagName === 'measure');
    for (const mEl of measures) {
      // Group <direction> children by approximate musical position (count of non-chord notes elapsed)
      let posKey = 0;
      const directionsByPos = new Map<number, Element[]>();
      for (const child of Array.from(mEl.children)) {
        if (child.tagName === 'note' && !getDirectChild(child, 'chord') && !getDirectChild(child, 'grace')) {
          posKey++;
        } else if (child.tagName === 'backup') {
          posKey = Math.max(0, posKey - 1);
        } else if (child.tagName === 'direction') {
          const arr = directionsByPos.get(posKey);
          if (arr) arr.push(child);
          else directionsByPos.set(posKey, [child]);
        }
      }

      for (const dirs of directionsByPos.values()) {
        // 1. Merge co-located above-staff <words> + <metronome> into one readable tempo heading
        let wordsEl: Element | null = null;
        const metronomeDirs: Array<{ dir: Element; dt: Element; metro: Element }> = [];

        for (const dir of dirs) {
          const placement = (dir.getAttribute('placement') ?? 'above').toLowerCase();
          for (const dt of Array.from(dir.children).filter((c) => c.tagName === 'direction-type')) {
            const w = getDirectChild(dt, 'words');
            if (w && placement !== 'below' && (w.textContent ?? '').trim().length > 0 && !wordsEl) {
              wordsEl = w;
            }
            const metro = getDirectChild(dt, 'metronome');
            if (metro) {
              metronomeDirs.push({ dir, dt, metro });
            }
          }
        }

        if (wordsEl && metronomeDirs.length > 0) {
          const firstMetro = metronomeDirs[0].metro;
          const unit = (getDirectChildText(firstMetro, 'beat-unit') ?? 'quarter').trim().toLowerCase();
          const hasDot = Boolean(getDirectChild(firstMetro, 'beat-unit-dot'));
          const perMin = (getDirectChildText(firstMetro, 'per-minute') ?? '').trim();
          const curText = (wordsEl.textContent ?? '').trim();

          if (perMin && !curText.includes('=')) {
            const glyph = BEAT_UNIT_GLYPH[unit] ?? '♩';
            wordsEl.textContent = `${curText} (${glyph}${hasDot ? '.' : ''} = ${perMin})`;
          }

          // Remove redundant <metronome> graphic elements so they don't overlap the merged text
          for (const { dir, dt } of metronomeDirs) {
            dt.parentElement?.removeChild(dt);
            const remainingTypes = Array.from(dir.children).filter(
              (c) => c.tagName === 'direction-type',
            );
            if (remainingTypes.length === 0) {
              dir.parentElement?.removeChild(dir);
            }
          }
        }

        // 2. Deduplicate / separate <words> + <dynamics> sharing the exact same <direction>
        for (const dir of dirs) {
          if (!dir.parentElement) continue;
          const dts = Array.from(dir.children).filter((c) => c.tagName === 'direction-type');
          const wordsDt = dts.find((dt) => Boolean(getDirectChild(dt, 'words')));
          const dynDt = dts.find((dt) => Boolean(getDirectChild(dt, 'dynamics')));
          if (!wordsDt || !dynDt) continue;

          const wordsNode = getDirectChild(wordsDt, 'words');
          const dynNode = getDirectChild(dynDt, 'dynamics');
          const wordsText = (wordsNode?.textContent ?? '').trim();
          const dynTag = dynNode?.children[0]?.tagName?.toLowerCase() ?? '';

          // If the expression text already names the exact dynamic (e.g. "sempre pp e senza sordino"),
          // remove the redundant stacked dynamic glyph so it doesn't collide with the italic text.
          if (
            dynTag &&
            wordsText &&
            new RegExp(`(^|\\s)${dynTag}(\\s|$)`, 'i').test(wordsText)
          ) {
            dynDt.parentElement?.removeChild(dynDt);
          } else if (wordsNode && !wordsNode.getAttribute('relative-x')) {
            // Otherwise nudge the expression text slightly right of the dynamic symbol
            wordsNode.setAttribute('relative-x', '22');
          }
        }
      }
    }
  }
}

export interface VoiceStemSlot {
  id: number;
  voice: string;
  startBeat: number;
  endBeat: number;
  avgMidi: number;
  hasExplicitStem: boolean;
  isBeamable: boolean;
}

/**
 * Computes collision-free stem directions ('up' | 'down') for polyphonic notes sharing a staff
 * when explicit `<stem>` tags are missing in MusicXML.
 * Higher-pitched overlapping voices always stem UP and lower-pitched overlapping voices always
 * stem DOWN — fixing inverted stems in MIDI-converted fugues/counterpoint where voice 1 & 2 cross.
 */
export function resolveMultiVoiceStemDirections(
  slots: VoiceStemSlot[],
): Map<number, 'up' | 'down'> {
  const result = new Map<number, 'up' | 'down'>();
  const distinctVoices = new Set(slots.map((s) => s.voice));
  if (distinctVoices.size < 2) return result;

  // Group slots per voice into beat-coherent stem groups so auto-beamed 8ths/16ths share one direction
  const byVoice = new Map<string, VoiceStemSlot[]>();
  for (const s of slots) {
    const arr = byVoice.get(s.voice);
    if (arr) arr.push(s);
    else byVoice.set(s.voice, [s]);
  }

  interface StemGroup {
    voice: string;
    startBeat: number;
    endBeat: number;
    avgMidi: number;
    slots: VoiceStemSlot[];
  }
  const groups: StemGroup[] = [];

  for (const [voice, vSlots] of byVoice) {
    vSlots.sort((a, b) => a.startBeat - b.startBeat);
    let cur: VoiceStemSlot[] = [];

    const flush = () => {
      if (cur.length === 0) return;
      const startBeat = cur[0].startBeat;
      const endBeat = Math.max(...cur.map((x) => x.endBeat));
      const avgMidi = cur.reduce((acc, x) => acc + x.avgMidi, 0) / cur.length;
      groups.push({ voice, startBeat, endBeat, avgMidi, slots: cur });
      cur = [];
    };

    for (const sl of vSlots) {
      if (!sl.isBeamable) {
        flush();
        groups.push({
          voice,
          startBeat: sl.startBeat,
          endBeat: sl.endBeat,
          avgMidi: sl.avgMidi,
          slots: [sl],
        });
        continue;
      }

      if (cur.length > 0) {
        const prev = cur[cur.length - 1];
        const sameBeat = Math.floor(prev.startBeat + 1e-4) === Math.floor(sl.startBeat + 1e-4);
        const contiguous = sl.startBeat - prev.endBeat < 0.05;
        const hugeRegisterJump = Math.abs(sl.avgMidi - prev.avgMidi) >= 10;
        if (!sameBeat || !contiguous || hugeRegisterJump) {
          flush();
        }
      }
      cur.push(sl);
    }
    flush();
  }

  const EPS = 1e-4;
  for (const grp of groups) {
    if (grp.slots.every((s) => s.hasExplicitStem)) continue;

    // Gather overlapping slots from OTHER voices on the same staff
    let weightedMidiSum = 0;
    let totalOverlap = 0;
    const otherVoices = new Set<string>();
    for (const other of slots) {
      if (other.voice === grp.voice) continue;
      if (other.startBeat < grp.endBeat - EPS && other.endBeat > grp.startBeat + EPS) {
        const ov = Math.min(other.endBeat, grp.endBeat) - Math.max(other.startBeat, grp.startBeat);
        if (ov > EPS) {
          weightedMidiSum += other.avgMidi * ov;
          totalOverlap += ov;
          otherVoices.add(other.voice);
        }
      }
    }

    if (totalOverlap <= EPS) continue;

    const otherAvgMidi = weightedMidiSum / totalOverlap;
    let dir: 'up' | 'down';
    if (grp.avgMidi > otherAvgMidi + 0.05) {
      dir = 'up';
    } else if (grp.avgMidi < otherAvgMidi - 0.05) {
      dir = 'down';
    } else {
      // Exact unison tie-breaker: lower numeric voice index stems UP
      const myNum = parseInt(grp.voice, 10) || 1;
      const minOtherNum = Math.min(...Array.from(otherVoices).map((v) => parseInt(v, 10) || 99));
      dir = myNum <= minOtherNum ? 'up' : 'down';
    }

    for (const sl of grp.slots) {
      if (!sl.hasExplicitStem) {
        result.set(sl.id, dir);
      }
    }
  }

  return result;
}

/** Converts a natural diatonic index (octave * 7 + stepIndex) into MusicXML step & octave */
function diatonicToStepOctave(diatonic: number): { step: string; octave: number } {
  const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  const octave = Math.floor(diatonic / 7);
  const step = STEPS[((diatonic % 7) + 7) % 7];
  return { step, octave };
}

function midiToApproxDiatonic(midi: number): number {
  const PC_TO_STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
  const octave = Math.floor(midi / 12) - 1;
  const pc = ((midi % 12) + 12) % 12;
  return octave * 7 + PC_TO_STEP[pc];
}

/**
 * Predicts the actual VexFlow staff line (1.0 = bottom line .. 5.0 = top line) where OSMD
 * renders a MusicXML `<rest><display-step>/<display-octave>` glyph.
 *
 * OSMD's `VexFlowConverter` passes rest keys without setting `clef` on `StaveNote` and shifts
 * bass/treble rest octaves such that bass rests <= F3 render 1 full line lower than nominal
 * (and treble rests <= F5 render 2 full lines lower, >= G5 render 1 full line lower).
 */
export function predictOsmdRestLine(clef: 'G' | 'F', displayDiatonic: number): number {
  if (clef === 'F') {
    const nominal = 1.0 + (displayDiatonic - 18) * 0.5; // G2 (18) = line 1.0
    return displayDiatonic <= 24 ? nominal - 1.0 : nominal;
  }
  const nominal = 1.0 + (displayDiatonic - 30) * 0.5; // E4 (30) = line 1.0
  return displayDiatonic <= 38 ? nominal - 2.0 : nominal - 1.0;
}

/**
 * Chooses a `<display-step>` / `<display-octave>` for an unpositioned multi-voice rest that
 * accounts for OSMD's actual rest-line offset and the tall downward tail of 16th/8th rests
 * (~1.75 staff lines below the anchor line, ~0.85 lines above), guaranteeing zero overlap
 * with simultaneous notes while staying as close to the staff interior as possible.
 */
export function chooseMultiVoiceRestDisplayPitch(
  clef: 'G' | 'F',
  otherMinDiatonic: number,
  otherMaxDiatonic: number,
  isUpperVoice: boolean,
): { step: string; octave: number; predictedLine: number } {
  const baseDiatonic = clef === 'F' ? 18 : 30; // G2 (bass line 1) or E4 (treble line 1)
  const otherMinLine = 1.0 + (otherMinDiatonic - baseDiatonic) * 0.5;
  const otherMaxLine = 1.0 + (otherMaxDiatonic - baseDiatonic) * 0.5;

  // Required anchor lines for >= 0.6 staff lines (~6px) clear margin past notehead [L-0.55..L+0.55]:
  // - Above note: rest bottom (L - 1.75) >= otherMaxLine + 1.15  =>  L >= otherMaxLine + 2.9
  // - Below note: rest top    (L + 0.85) <= otherMinLine - 1.15  =>  L <= otherMinLine - 2.0
  const minAboveLine = otherMaxLine + 2.9;
  const maxBelowLine = otherMinLine - 2.0;

  // Search candidate display diatonic values around the staff to find the cleanest non-overlapping
  // above-note and below-note anchors (using OSMD's exact empirical rendered rest line!)
  let bestAbove: { d: number; line: number; dist: number } | null = null;
  let bestBelow: { d: number; line: number; dist: number } | null = null;

  for (let d = baseDiatonic - 8; d <= baseDiatonic + 18; d++) {
    const line = predictOsmdRestLine(clef, d);
    const dist = Math.abs(line - 3.0);
    if (line >= minAboveLine - 1e-6) {
      if (!bestAbove || dist < bestAbove.dist - 1e-6) {
        bestAbove = { d, line, dist };
      }
    }
    if (line <= maxBelowLine + 1e-6) {
      if (!bestBelow || dist < bestBelow.dist - 1e-6) {
        bestBelow = { d, line, dist };
      }
    }
  }

  let chosen = bestAbove ?? bestBelow ?? { d: baseDiatonic + 4, line: 3.0, dist: 0 };
  if (bestAbove && bestBelow) {
    if (bestAbove.dist < bestBelow.dist - 0.1) {
      chosen = bestAbove;
    } else if (bestBelow.dist < bestAbove.dist - 0.1) {
      chosen = bestBelow;
    } else {
      chosen = isUpperVoice ? bestAbove : bestBelow;
    }
  }

  const { step, octave } = diatonicToStepOctave(chosen.d);
  return { step, octave, predictedLine: chosen.line };
}

/**
 * Injects pitch-aware `<stem>up</stem>` / `<stem>down</stem>` tags and clean `<display-step>` /
 * `<display-octave>` rest anchors on multi-voice staves lacking explicit positioning, preventing
 * opposite-voice stem collisions and rests drifting far below the bass clef (e.g. Prelude in C).
 */
function normalizeMultiVoiceStems(doc: Document): void {
  const BEAMABLE_TYPES = new Set(['eighth', '16th', '32nd', '64th', '128th']);
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));

  for (const part of parts) {
    const measures = Array.from(part.children).filter((c) => c.tagName === 'measure');
    let divisions = 1;
    const clefByStaff = new Map<string, 'G' | 'F'>([
      ['1', 'G'],
      ['2', 'F'],
    ]);

    for (const mEl of measures) {
      let cursorDivs = 0;
      let lastNonChordStartDivs = 0;

      // Collect vertical chord/note entries and unpositioned rests grouped by staff
      interface XmlNoteSlot {
        id: number;
        voice: string;
        startBeat: number;
        endBeat: number;
        midis: number[];
        elements: Element[];
        hasExplicitStem: boolean;
        isBeamable: boolean;
        isWhole: boolean;
      }

      interface XmlRestSlot {
        voice: string;
        startBeat: number;
        endBeat: number;
        restEl: Element;
      }

      const byStaff = new Map<string, XmlNoteSlot[]>();
      const restsByStaff = new Map<string, XmlRestSlot[]>();
      const lastSlotByStaffVoice = new Map<string, XmlNoteSlot>();
      let nextId = 1;

      for (const child of Array.from(mEl.children)) {
        if (child.tagName === 'attributes') {
          const divText = getDirectChildText(child, 'divisions');
          if (divText) {
            const d = parseFloat(divText);
            if (Number.isFinite(d) && d > 0) divisions = d;
          }
          for (const clefEl of Array.from(child.children).filter((c) => c.tagName === 'clef')) {
            const st = clefEl.getAttribute('number') ?? '1';
            const sign = (getDirectChildText(clefEl, 'sign') ?? '').trim().toUpperCase();
            if (sign === 'F' || sign === 'G') {
              clefByStaff.set(st, sign);
            }
          }
        } else if (child.tagName === 'backup') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs = Math.max(0, cursorDivs - dur);
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'forward') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs += dur;
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'note') {
          if (getDirectChild(child, 'grace')) continue;
          const isChord = Boolean(getDirectChild(child, 'chord'));
          const restEl = getDirectChild(child, 'rest');
          const durDivs = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          const startDivs = isChord ? lastNonChordStartDivs : cursorDivs;
          if (!isChord) {
            lastNonChordStartDivs = cursorDivs;
            cursorDivs += durDivs;
          }

          const staff = getDirectChildText(child, 'staff') ?? '1';
          const voice = getDirectChildText(child, 'voice') ?? '1';
          const startBeat = startDivs / divisions;
          const durBeats = Math.max(0.0625, durDivs / divisions);

          if (restEl) {
            // Track non-whole-measure rests lacking explicit display-step/octave
            const isMeasureRest = restEl.getAttribute('measure') === 'yes';
            const hasDisplay = Boolean(
              getDirectChild(restEl, 'display-step') && getDirectChild(restEl, 'display-octave'),
            );
            if (!isMeasureRest && !hasDisplay) {
              const rArr = restsByStaff.get(staff);
              const rSlot: XmlRestSlot = {
                voice,
                startBeat,
                endBeat: startBeat + durBeats,
                restEl,
              };
              if (rArr) rArr.push(rSlot);
              else restsByStaff.set(staff, [rSlot]);
            }
            continue;
          }

          const pitchEl = getDirectChild(child, 'pitch');
          if (!pitchEl) continue;

          const step = getDirectChildText(pitchEl, 'step') ?? 'C';
          const alter = parseInt(getDirectChildText(pitchEl, 'alter') ?? '0', 10) || 0;
          const octave = parseInt(getDirectChildText(pitchEl, 'octave') ?? '4', 10);
          const midi = pitchToMidi(step, alter, octave);

          const noteType = (getDirectChildText(child, 'type') ?? '').trim().toLowerCase();
          const hasExplicitStem = Boolean(getDirectChild(child, 'stem'));
          const isWhole = noteType === 'whole' || noteType === 'breve';
          const isBeamable = BEAMABLE_TYPES.has(noteType) || (!noteType && durBeats < 0.95);

          const svKey = `${staff}:${voice}`;
          if (isChord) {
            const prevSlot = lastSlotByStaffVoice.get(svKey);
            if (prevSlot) {
              prevSlot.midis.push(midi);
              prevSlot.elements.push(child);
              if (hasExplicitStem) prevSlot.hasExplicitStem = true;
              continue;
            }
          }

          const slot: XmlNoteSlot = {
            id: nextId++,
            voice,
            startBeat,
            endBeat: startBeat + durBeats,
            midis: [midi],
            elements: [child],
            hasExplicitStem,
            isBeamable,
            isWhole,
          };
          const arr = byStaff.get(staff);
          if (arr) arr.push(slot);
          else byStaff.set(staff, [slot]);
          lastSlotByStaffVoice.set(svKey, slot);
        }
      }

      for (const [staff, staffSlots] of byStaff) {
        const solverInput: VoiceStemSlot[] = staffSlots.map((s) => ({
          id: s.id,
          voice: s.voice,
          startBeat: s.startBeat,
          endBeat: s.endBeat,
          avgMidi: s.midis.reduce((a, b) => a + b, 0) / s.midis.length,
          hasExplicitStem: s.hasExplicitStem,
          isBeamable: s.isBeamable,
        }));

        const stemMap = resolveMultiVoiceStemDirections(solverInput);

        for (const s of staffSlots) {
          if (s.isWhole || s.hasExplicitStem) continue;
          const dir = stemMap.get(s.id);
          if (!dir) continue;

          for (const noteEl of s.elements) {
            if (getDirectChild(noteEl, 'stem')) continue;
            const stemEl = doc.createElement('stem');
            stemEl.textContent = dir;
            // Insert before <staff>, <beam>, or <notations> per MusicXML schema order
            const anchor =
              getDirectChild(noteEl, 'staff') ??
              getDirectChild(noteEl, 'beam') ??
              getDirectChild(noteEl, 'notations') ??
              null;
            if (anchor) noteEl.insertBefore(stemEl, anchor);
            else noteEl.appendChild(stemEl);
          }
        }

        // Position unanchored multi-voice rests cleanly on their voice's own register side
        // (prevents OSMD from pushing an upper voice's 16th rest far below a low bass note)
        const staffRests = restsByStaff.get(staff);
        const distinctVoices = new Set(staffSlots.map((s) => s.voice));
        if (staffRests && staffRests.length > 0 && distinctVoices.size >= 2) {
          const clef = clefByStaff.get(staff) ?? (staff === '2' ? 'F' : 'G');
          // Compute each voice's average pitch on this staff in this measure
          const voiceAvgMidi = new Map<string, number>();
          for (const v of distinctVoices) {
            const vSlots = staffSlots.filter((s) => s.voice === v);
            const sum = vSlots.reduce(
              (acc, s) => acc + s.midis.reduce((a, b) => a + b, 0) / s.midis.length,
              0,
            );
            voiceAvgMidi.set(v, sum / Math.max(1, vSlots.length));
          }

          const EPS = 1e-4;
          for (const rSlot of staffRests) {
            const myAvg = voiceAvgMidi.get(rSlot.voice);
            if (myAvg === undefined) continue;

            // Find overlapping notes in other voices on the same staff
            const overlapping = staffSlots.filter(
              (s) =>
                s.voice !== rSlot.voice &&
                s.startBeat < rSlot.endBeat - EPS &&
                s.endBeat > rSlot.startBeat + EPS,
            );
            if (overlapping.length === 0) continue;

            const otherAvg =
              overlapping.reduce(
                (acc, s) => acc + s.midis.reduce((a, b) => a + b, 0) / s.midis.length,
                0,
              ) / overlapping.length;
            const isUpperVoice = myAvg >= otherAvg;

            const otherMaxDiatonic = Math.max(
              ...overlapping.flatMap((s) => s.midis.map(midiToApproxDiatonic)),
            );
            const otherMinDiatonic = Math.min(
              ...overlapping.flatMap((s) => s.midis.map(midiToApproxDiatonic)),
            );

            const { step, octave } = chooseMultiVoiceRestDisplayPitch(
              clef,
              otherMinDiatonic,
              otherMaxDiatonic,
              isUpperVoice,
            );
            const dsEl = doc.createElement('display-step');
            dsEl.textContent = step;
            const doEl = doc.createElement('display-octave');
            doEl.textContent = String(octave);
            rSlot.restEl.appendChild(dsEl);
            rSlot.restEl.appendChild(doEl);
          }
        }
      }
    }
  }
}

const BEAM_LEVEL_BY_TYPE: Record<string, number> = {
  eighth: 1,
  '16th': 2,
  '32nd': 3,
  '64th': 4,
  '128th': 5,
};

export interface BeamNoteInput {
  id: number;
  startBeat: number;
  endBeat: number;
  levels: number; // 0 if rest or quarter/half/whole (breaks beam); 1=8th, 2=16th, 3=32nd
  stemDir?: string;
}

/**
 * Computes standard MusicXML metrical beam tags (`begin`, `continue`, `end`, `forward hook`,
 * `backward hook`) for a single voice's sequential note/rest stream within one measure.
 */
export function computeVoiceBeamTags(
  items: BeamNoteInput[],
  timeSigBeats: number,
  timeSigBeatType: number,
): Map<number, Array<{ number: number; value: string }>> {
  const result = new Map<number, Array<{ number: number; value: string }>>();
  if (items.length < 2) return result;

  // Standard metrical beat grouping size (in quarter-note beats):
  // - Compound meters (6/8, 9/8, 12/8) & 3/8: 1.5 quarter beats (dotted quarter)
  // - Simple meters (4/4, 3/4, 2/4, 2/2): 1.0 quarter beat
  const groupUnit =
    timeSigBeatType === 8 && (timeSigBeats % 3 === 0 || timeSigBeats === 3) ? 1.5 : 1.0;

  const groups: BeamNoteInput[][] = [];
  let cur: BeamNoteInput[] = [];

  const flush = () => {
    if (cur.length >= 2) groups.push(cur);
    cur = [];
  };

  for (const item of items) {
    if (item.levels <= 0) {
      flush();
      continue;
    }
    if (cur.length > 0) {
      const prev = cur[cur.length - 1];
      const prevBucket = Math.floor((prev.startBeat + 1e-4) / groupUnit);
      const curBucket = Math.floor((item.startBeat + 1e-4) / groupUnit);
      const contiguous = Math.abs(item.startBeat - prev.endBeat) < 0.04;
      const stemConflict = Boolean(prev.stemDir && item.stemDir && prev.stemDir !== item.stemDir);
      if (prevBucket !== curBucket || !contiguous || stemConflict) {
        flush();
      }
    }
    cur.push(item);
  }
  flush();

  for (const grp of groups) {
    const maxLvl = Math.max(...grp.map((g) => g.levels));
    for (let i = 0; i < grp.length; i++) {
      const tags: Array<{ number: number; value: string }> = [];
      for (let lvl = 1; lvl <= maxLvl; lvl++) {
        if (grp[i].levels < lvl) continue;
        const hasPrev = i > 0 && grp[i - 1].levels >= lvl;
        const hasNext = i + 1 < grp.length && grp[i + 1].levels >= lvl;
        let value: string;
        if (hasPrev && hasNext) value = 'continue';
        else if (!hasPrev && hasNext) value = 'begin';
        else if (hasPrev && !hasNext) value = 'end';
        else value = i === 0 ? 'forward hook' : 'backward hook';
        tags.push({ number: lvl, value });
      }
      if (tags.length > 0) {
        result.set(grp[i].id, tags);
      }
    }
  }

  return result;
}

/**
 * Adds textbook metrical `<beam>` tags per voice/staff on any measure lacking explicit MusicXML
 * beams (e.g. Prelude in C Major's 2 + 4 sixteenth beaming, Moonlight Sonata's triplet-3 beaming,
 * and Bach fugues), while preserving all existing explicit `<beam>` tags untouched.
 */
function ensureMetricalBeams(doc: Document): void {
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));

  for (const part of parts) {
    const measures = Array.from(part.children).filter((c) => c.tagName === 'measure');
    let divisions = 1;
    let timeSigBeats = 4;
    let timeSigBeatType = 4;

    for (const mEl of measures) {
      let cursorDivs = 0;
      let lastNonChordStartDivs = 0;

      interface XmlBeamItem extends BeamNoteInput {
        noteEl: Element;
      }
      const byStaffVoice = new Map<string, XmlBeamItem[]>();
      const voiceHasExistingBeams = new Set<string>();
      let nextId = 1;

      for (const child of Array.from(mEl.children)) {
        if (child.tagName === 'attributes') {
          const divText = getDirectChildText(child, 'divisions');
          if (divText) {
            const d = parseFloat(divText);
            if (Number.isFinite(d) && d > 0) divisions = d;
          }
          const timeEl = getDirectChild(child, 'time');
          if (timeEl) {
            const b = parseInt(getDirectChildText(timeEl, 'beats') ?? '', 10);
            const bt = parseInt(getDirectChildText(timeEl, 'beat-type') ?? '', 10);
            if (Number.isFinite(b) && b > 0) timeSigBeats = b;
            if (Number.isFinite(bt) && bt > 0) timeSigBeatType = bt;
          }
        } else if (child.tagName === 'backup') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs = Math.max(0, cursorDivs - dur);
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'forward') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs += dur;
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'note') {
          if (getDirectChild(child, 'grace')) continue;
          const isChord = Boolean(getDirectChild(child, 'chord'));
          const isRest = Boolean(getDirectChild(child, 'rest'));
          const durDivs = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          const startDivs = isChord ? lastNonChordStartDivs : cursorDivs;
          if (!isChord) {
            lastNonChordStartDivs = cursorDivs;
            cursorDivs += durDivs;
          }

          const staff = getDirectChildText(child, 'staff') ?? '1';
          const voice = getDirectChildText(child, 'voice') ?? '1';
          const svKey = `${staff}:${voice}`;
          if (getDirectChild(child, 'beam')) {
            voiceHasExistingBeams.add(svKey);
          }

          // Only anchor notes (not <chord/> secondary heads) participate in MusicXML beaming
          if (isChord) continue;

          const noteType = (getDirectChildText(child, 'type') ?? '').trim().toLowerCase();
          const startBeat = startDivs / divisions;
          const durBeats = Math.max(0.0625, durDivs / divisions);
          const levels = isRest ? 0 : (BEAM_LEVEL_BY_TYPE[noteType] ?? 0);
          const stemDir = (getDirectChildText(child, 'stem') ?? '').trim().toLowerCase() || undefined;

          const item: XmlBeamItem = {
            id: nextId++,
            startBeat,
            endBeat: startBeat + durBeats,
            levels,
            stemDir,
            noteEl: child,
          };
          const arr = byStaffVoice.get(svKey);
          if (arr) arr.push(item);
          else byStaffVoice.set(svKey, [item]);
        }
      }

      for (const [svKey, items] of byStaffVoice) {
        if (voiceHasExistingBeams.has(svKey)) continue;
        const beamMap = computeVoiceBeamTags(items, timeSigBeats, timeSigBeatType);
        if (beamMap.size === 0) continue;

        for (const item of items) {
          const tags = beamMap.get(item.id);
          if (!tags) continue;
          const anchor = getDirectChild(item.noteEl, 'notations') ?? null;
          for (const t of tags) {
            const beamEl = doc.createElement('beam');
            beamEl.setAttribute('number', String(t.number));
            beamEl.textContent = t.value;
            if (anchor) item.noteEl.insertBefore(beamEl, anchor);
            else item.noteEl.appendChild(beamEl);
          }
        }
      }
    }
  }
}

/**
 * Produces a display-ready MusicXML string with fingerings injected (or stripped)
 * on every pitched, non-tied-continuation note, placed cleanly above each staff
 * so OSMD stacks chord fingerings vertically above each clef.
 * When `handFilter` is 'RH' or 'LH', also removes the other hand's staff/parts from the score.
 */
export function buildSheetXmlWithFingerings(
  xmlText: string,
  notes: NoteEvent[],
  options: { showOnScore: boolean; includeAuto: boolean; handFilter?: HandFilter },
): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) return xmlText;

  // Build fast lookup by (partIndex, measureIndex, staff, voice, beatKey, midi) -> finger
  const fingerLookup = new Map<string, string>();
  if (options.showOnScore) {
    for (const n of notes) {
      if (n.isTiedContinuation) continue;
      const finger = n.fingering ?? (options.includeAuto ? n.autoFingering : undefined);
      if (!finger) continue;
      const beatKey = Math.round(n.beatInMeasure * 24);
      const voicePart = n.voiceKey.includes(':v') ? n.voiceKey.split(':v')[1] : '1';
      const key = `${n.partIndex}:${n.measureIndex}:${n.staff}:${voicePart}:${beatKey}:${n.midi}`;
      if (!fingerLookup.has(key)) {
        fingerLookup.set(key, finger);
      }
    }
  }

  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  for (let pIdx = 0; pIdx < parts.length; pIdx++) {
    const partMeasures = Array.from(parts[pIdx].children).filter((c) => c.tagName === 'measure');
    let divisions = 1;

    for (let mIdx = 0; mIdx < partMeasures.length; mIdx++) {
      const mEl = partMeasures[mIdx];
      let cursorDivs = 0;
      let lastNonChordStartDivs = 0;

      for (let i = 0; i < mEl.children.length; i++) {
        const child = mEl.children[i];
        if (child.tagName === 'attributes') {
          const divText = getDirectChildText(child, 'divisions');
          if (divText) {
            const d = parseFloat(divText);
            if (Number.isFinite(d) && d > 0) divisions = d;
          }
        } else if (child.tagName === 'backup') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs = Math.max(0, cursorDivs - dur);
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'forward') {
          const dur = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          cursorDivs += dur;
          lastNonChordStartDivs = cursorDivs;
        } else if (child.tagName === 'note') {
          if (getDirectChild(child, 'grace')) continue;

          const isChord = Boolean(getDirectChild(child, 'chord'));
          const isRest = Boolean(getDirectChild(child, 'rest'));
          const durDivs = parseFloat(getDirectChildText(child, 'duration') ?? '0');
          const noteStartDivs = isChord ? lastNonChordStartDivs : cursorDivs;
          if (!isChord) {
            lastNonChordStartDivs = cursorDivs;
            cursorDivs += durDivs;
          }

          // Strip any existing <fingering> elements first so toggle OFF hides them cleanly
          const existingFings = Array.from(child.querySelectorAll('notations > technical > fingering'));
          for (const ef of existingFings) {
            ef.parentElement?.removeChild(ef);
          }

          if (!options.showOnScore || isRest) continue;

          const pitchEl = getDirectChild(child, 'pitch');
          if (!pitchEl) continue;

          const step = getDirectChildText(pitchEl, 'step') ?? 'C';
          const alter = parseInt(getDirectChildText(pitchEl, 'alter') ?? '0', 10) || 0;
          const octave = parseInt(getDirectChildText(pitchEl, 'octave') ?? '4', 10);
          const midi = pitchToMidi(step, alter, octave);
          const staff = parseInt(getDirectChildText(child, 'staff') ?? '1', 10) || 1;
          const voiceRaw = getDirectChildText(child, 'voice') ?? '1';
          const beatKey = Math.round((noteStartDivs / divisions) * 24);

          const key = `${pIdx}:${mIdx}:${staff}:${voiceRaw}:${beatKey}:${midi}`;
          const finger = fingerLookup.get(key);
          if (!finger) continue;

          let notations = getDirectChild(child, 'notations');
          if (!notations) {
            notations = doc.createElement('notations');
            child.appendChild(notations);
          }
          let technical = getDirectChild(notations, 'technical');
          if (!technical) {
            technical = doc.createElement('technical');
            notations.appendChild(technical);
          }
          const fingEl = doc.createElement('fingering');
          fingEl.setAttribute('placement', 'above');
          fingEl.textContent = finger;
          technical.appendChild(fingEl);
        }
      }
    }
  }

  // Prune to single hand if requested (AFTER fingering injection so note indices match!)
  if (options.handFilter === 'RH' || options.handFilter === 'LH') {
    filterDocToSingleHand(doc, options.handFilter);
  }

  // Ensure all <time-modification> tuplets have explicit <notations><tuplet> tags for OSMD/VexFlow
  ensureTupletNotations(doc);

  // Merge co-located tempo words + metronome markings and separate stacked expression/dynamics
  cleanOverlappingDirections(doc);

  // Assign pitch-aware stem directions on multi-voice staves lacking explicit <stem> tags
  normalizeMultiVoiceStems(doc);

  // Add standard metrical <beam> groups (e.g. 2+4 sixteenths in Prelude in C, triplets in Moonlight)
  ensureMetricalBeams(doc);

  return new XMLSerializer().serializeToString(doc);
}

/**
 * Builds ordered ChordSlices for a selected measure range and active voice/hand filters.
 * Tied continuations are excluded from required attack slices.
 */
export function buildChordSlices(
  score: ParsedScore,
  startMeasure: number,
  endMeasure: number,
  activeHands: Record<Hand, boolean>,
  activeVoiceKeys: Set<string>,
): ChordSlice[] {
  const filtered = score.notes.filter(
    (n) =>
      !n.isTiedContinuation &&
      n.measureNumber >= startMeasure &&
      n.measureNumber <= endMeasure &&
      activeHands[n.hand] &&
      activeVoiceKeys.has(n.voiceKey),
  );

  const slices: ChordSlice[] = [];
  const EPS = 1e-3;

  for (const note of filtered) {
    const last = slices[slices.length - 1];
    if (last && Math.abs(last.startBeat - note.startBeat) < EPS) {
      // Avoid duplicate identical MIDI pitches in the same chord slice
      if (!last.notes.some((existing) => existing.midi === note.midi)) {
        last.notes.push(note);
      }
    } else {
      slices.push({
        index: slices.length,
        measureIndex: note.measureIndex,
        measureNumber: note.measureNumber,
        beatInMeasure: note.beatInMeasure,
        startBeat: note.startBeat,
        notes: [note],
      });
    }
  }

  return slices;
}

/**
 * Returns active notes that started BEFORE `beat` and are still sounding THROUGH `beat`
 * (e.g., a whole note in LH while quarter notes move in RH, or a tied note held across barlines).
 * Notes ending right at `beat` (within `eps`) or re-attacked at `beat` are excluded.
 */
export function getSustainedNotesAtBeat(
  notes: NoteEvent[],
  beat: number,
  attackMidis?: Set<number>,
  eps = 0.04,
): NoteEvent[] {
  const byMidi = new Map<number, NoteEvent>();
  for (const n of notes) {
    if (n.isTiedContinuation) continue;
    if (n.startBeat < beat - eps && n.startBeat + n.soundingDurationBeats > beat + eps) {
      if (attackMidis && attackMidis.has(n.midi)) continue;
      // Keep the most recently started sustained instance of this pitch
      const prev = byMidi.get(n.midi);
      if (!prev || n.startBeat > prev.startBeat) {
        byMidi.set(n.midi, n);
      }
    }
  }
  return Array.from(byMidi.values());
}
