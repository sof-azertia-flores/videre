import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Pause, Play, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react';
import type { Layout } from '../shared/model.ts';
import { save, saved } from './data.ts';
import { Dialog, Select } from './ui.tsx';
import { narration, type ListeningPosition, type Passage } from './narration.ts';

interface Props {
  layout: Layout;
  storageKey: string;
  start: ListeningPosition;
  follow: (part: Passage) => void;
  close: () => void;
}

const rates = [0.6, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((rate) => ({
  label: rate + '×',
  value: String(rate),
}));
const synth =
  typeof window.SpeechSynthesisUtterance === 'function' ? window.speechSynthesis : undefined;

function deviceVoice(voices: SpeechSynthesisVoice[], language: string) {
  const lang = language.toLowerCase();
  const local = voices.filter((v) => v.localService);
  return (
    local.find((v) => v.lang.toLowerCase() === lang) ??
    local.find((v) => v.lang.split(/[-_]/)[0].toLowerCase() === lang.split(/[-_]/)[0]) ??
    local.find((v) => v.default) ??
    local[0]
  );
}

export function Narrator({ layout, storageKey, start, follow, close }: Props) {
  const book = useMemo(() => narration(layout), [layout]);
  const [previous] = useState(() => saved<ListeningPosition | null>(storageKey, null));
  const initial = previous?.page === start.page ? previous : start;
  const [cue, setCue] = useState(() => book.at(initial));
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [options, setOptions] = useState(false);
  const [rate, setRate] = useState(() => saved('speech-speed', '1'));
  const [voiceId, setVoiceId] = useState(() => saved('speech-voice', ''));
  const [voices, setVoices] = useState(() => synth?.getVoices() ?? []);
  const [error, setError] = useState('');
  const live = useRef<SpeechSynthesisUtterance | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const resume = useRef(
    initial.page === cue?.page && initial.block === cue.block ? initial.offset : (cue?.offset ?? 0),
  );
  const suggested = deviceVoice(voices, layout.language);
  const selected = voices.find((v) => v.voiceURI === voiceId);
  const voice = selected ?? suggested;
  const before = cue && book.step(cue, -1);
  const next = cue && book.step(cue, 1);

  useEffect(() => {
    const refresh = () => setVoices(synth?.getVoices() ?? []);
    synth?.addEventListener('voiceschanged', refresh);
    return () => {
      synth?.removeEventListener('voiceschanged', refresh);
      stopSpeech();
    };
  }, []);

  function stopSpeech() {
    clearTimeout(timer.current);
    if (!live.current) return;
    live.current = null;
    synth?.cancel();
  }

  function remember(part: Passage, offset: number) {
    resume.current = offset;
    save(storageKey, { page: part.page, block: part.block, offset });
  }

  function play(part: Passage, offset = part.offset, speed = rate, speaker = voice) {
    if (!synth) return;
    stopSpeech();
    if (!speaker && synth.getVoices().length) {
      setPlaying(false);
      setVoices(synth.getVoices());
      setOptions(true);
      setError('Choose a voice to start listening.');
      return;
    }
    const startAt =
      offset >= part.offset && offset < part.offset + part.text.length ? offset : part.offset;
    const utterance = new SpeechSynthesisUtterance(part.text.slice(startAt - part.offset));
    live.current = utterance;

    setCue(part);
    setFinished(false);
    setPlaying(true);
    setError('');
    remember(part, startAt);
    follow(part);
    function failed() {
      if (live.current !== utterance) return;
      stopSpeech();
      setError('Speech could not start. Choose another voice or install a device voice.');
      setPlaying(false);
    }
    utterance.onstart = () => {
      if (live.current === utterance) clearTimeout(timer.current);
    };
    utterance.onboundary = (event) => {
      if (live.current === utterance && event.charIndex < utterance.text.length)
        remember(part, startAt + event.charIndex);
    };
    utterance.onerror = failed;
    utterance.onend = () => {
      if (live.current !== utterance) return;
      clearTimeout(timer.current);
      live.current = null;
      const following = book.step(part, 1);
      if (following) play(following, following.offset, speed, speaker);
      else {
        setPlaying(false);
        setFinished(true);
        save(storageKey, null);
      }
    };
    timer.current = window.setTimeout(failed, 12000);
    try {
      utterance.lang = speaker?.lang || layout.language;
      if (speaker) utterance.voice = speaker;
      utterance.rate = Number(speed);
      if (synth.paused) synth.resume();
      synth.speak(utterance);
    } catch {
      failed();
    }
  }

  function seek(part?: Passage, offset = part?.offset) {
    if (!part || offset === undefined) return;
    if (playing) play(part, offset);
    else {
      setCue(part);
      setFinished(false);
      setError('');
      remember(part, offset);
      follow(part);
    }
  }
  function toggle() {
    if (playing) {
      // cancel + restart at the current word works on mobile engines where
      // speechSynthesis.pause() actually discards the active utterance.
      stopSpeech();
      setPlaying(false);
    } else if (finished) {
      const first = book.at({ page: 1, block: 0, offset: 0 });
      if (first) play(first);
    } else if (cue) play(cue, resume.current);
  }
  const unsupported = !synth
    ? 'Read aloud is unavailable in this browser. Try a browser with speech synthesis.'
    : !cue
      ? 'No readable text remains on these pages.'
      : '';
  const label = playing ? 'Pause reading' : finished ? 'Replay book' : 'Play reading';
  const chapter = layout.chapters.findLast((c) => c.page <= (cue?.page ?? 1));
  return (
    <section className="narrator" aria-label="Read aloud player">
      {(unsupported || error) && (
        <div className="speech-warning" role="status">
          {unsupported || error}
        </div>
      )}
      <div className="speech-row">
        {!unsupported && (
          <>
            <div className="speech-status">
              <span>
                {finished ? 'Finished' : playing ? 'Reading aloud' : 'Read aloud'} · p. {cue?.page}
              </span>
              <strong>{chapter?.title || voice?.name || 'System voice'}</strong>
            </div>
            <div className="speech-controls">
              <button
                className="icon"
                aria-label="Previous passage"
                title="Previous passage"
                disabled={!before}
                onClick={() => seek(before)}
              >
                <SkipBack size={17} />
              </button>
              <button
                className="icon speech-play"
                aria-label={label}
                title={label}
                onClick={toggle}
              >
                {playing ? (
                  <Pause size={18} fill="currentColor" />
                ) : finished ? (
                  <RotateCcw size={18} />
                ) : (
                  <Play size={18} fill="currentColor" />
                )}
              </button>
              <button
                className="icon"
                aria-label="Next passage"
                title="Next passage"
                disabled={!next}
                onClick={() => seek(next)}
              >
                <SkipForward size={17} />
              </button>
            </div>
            <div className="speech-settings">
              <Select
                name="Playback speed"
                options={rates}
                value={rate}
                onChange={(value) => {
                  setRate(value);
                  save('speech-speed', value);
                  if (playing && cue) play(cue, resume.current, value);
                }}
              />
              <button
                className="icon"
                title="Voice and listening options"
                aria-label="Listening options"
                onClick={() => setOptions(true)}
              >
                <AudioLines size={20} />
              </button>
            </div>
          </>
        )}
        <button className="icon" title="Stop listening" aria-label="Stop listening" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {options && (
        <Dialog title="Listening options" onClose={() => setOptions(false)}>
          <div className="dialog-body voice-options">
            <strong>Reading voice</strong>
            <Select
              name="Reading voice"
              value={selected?.voiceURI ?? ''}
              options={[
                {
                  label: suggested
                    ? 'Automatic · ' + suggested.name
                    : voices.length
                      ? 'Choose a voice'
                      : 'System voice',
                  value: '',
                },
                ...voices.map((v) => ({
                  value: v.voiceURI,
                  label: v.name + ' · ' + v.lang + (v.localService ? '' : ' · Online'),
                })),
              ]}
              onChange={(value) => {
                setVoiceId(value);
                save('speech-voice', value);
                setError('');
                const chosen = voices.find((v) => v.voiceURI === value) ?? suggested;
                if (playing && cue) {
                  if (chosen) play(cue, resume.current, rate, chosen);
                  else {
                    stopSpeech();
                    setPlaying(false);
                  }
                }
              }}
            />
            <small>
              {voices.length
                ? 'Automatic uses a voice on this device. Voices marked Online may send book text to a speech provider.'
                : 'Your browser controls the system voice. Some voices need an internet connection.'}
            </small>
            <button
              className="secondary"
              onClick={() => {
                seek(book.at({ page: cue?.page ?? start.page, block: 0, offset: 0 }));
                setOptions(false);
              }}
            >
              Restart this page
            </button>
            {previous && previous.page !== start.page && (
              <button
                className="secondary"
                onClick={() => {
                  seek(book.at(previous), previous.offset);
                  setOptions(false);
                }}
              >
                Resume listening on page {previous.page}
              </button>
            )}
            <button className="primary" onClick={() => setOptions(false)}>
              Done
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
