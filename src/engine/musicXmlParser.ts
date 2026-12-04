import JSZip from 'jszip';
import { assignAutoFingerings } from './fingeringSolver';
import { analyzeDifficulty } from './difficultyAnalyzer';
import {
  ChordSlice,
  Hand,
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
 * Produces a display-ready MusicXML string with fingerings injected (or stripped)
 * on every pitched, non-tied-continuation note, placed cleanly above each staff
 * so OSMD stacks chord fingerings vertically above each clef.
 */
export function buildSheetXmlWithFingerings(
  xmlText: string,
  notes: NoteEvent[],
  options: { showOnScore: boolean; includeAuto: boolean },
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
