# Hum2Score Lite

日本語版: [README-ja.md](README-ja.md)

A single-page web app that turns a hummed recording into a draft score (SVG).
All conversion runs in the browser (no server; published as a static site).

## How to use

1. Open the [public URL](https://oqzl.github.io/hum2score/) (GitHub Pages). The UI is in English by default; switch with "日本語" at the top right
2. In "1. Record", press "Start recording" and hum into the microphone (up to 60 seconds). The microphone input waveform is shown while recording
3. In "2. Convert", press "Make score" to display the score (SVG)
4. Changing the BPM recalculates only the note values. Changing the reference pitch A4 (415–450 Hz) redoes the note-name detection
5. In "3. Play & Download", you can play the result or download the `.ly` file and the MIDI file

If you cannot use a microphone, try "Try the sample melody (Kaeru no Uta)" (「サンプルを試す（かえるのうた）」 in the Japanese UI). It loads a hummed WAV of "Kaeru no Uta" (24 seconds) in place of a microphone recording and runs it through the same path as a recording, all the way to the score. The BPM field is set to this recording's tempo (80), and "Play recording" plays the sample audio.

### Known limitations

- On iOS, score display (LilyPond WASM rendering) does not work (it fails even with the sample melody; it works in desktop Chrome). Recording, conversion, and the `.ly` and MIDI downloads still work on iOS
- Playback depends on a CDN (jsDelivr) and a sound font (storage.googleapis.com). If they cannot be reached, only playback is unavailable

## Tech stack

- HTML / CSS / JavaScript (no bundler, static files only)
- LilyPond WASM ([@sightread/lilypond-wasm](https://github.com/sightread/lilypond-wasm), local copy in `vendor/`): renders the score SVG in the browser
- [html-midi-player](https://github.com/cifkao/html-midi-player) (loaded from the jsDelivr CDN together with Tone.js and Magenta.js) and the SGM+ sound font: MIDI playback
- WebAudio API / MediaRecorder: recording, resampling, and the waveform during recording
- GitHub Pages: static hosting

## Conversion pipeline

```
Microphone recording (up to 60 s) or the sample WAV → resample to 22050 Hz mono
  → 1200 Hz low-pass filter for analysis
  → f0 detection with YIN (C2–C6, frame length 2048, hop 256)
  → convert to MIDI using the reference pitch A4 + median filter (size 5)
  → note segmentation (notes shorter than 80 ms are absorbed, gaps of 90 ms or less are filled)
  → slide absorption (a short slide-in a semitone away is merged into the following longer note)
  → quantization (16th-note grid, phase alignment of the first note, ±1-unit jitter correction, gaps shorter than unit/2 are joined to the previous note, manual BPM)
  → notes.json (rests are note: -1)
  → LilyPond .ly generation (\relative c', ties across barlines, last bar padded with rests)
  → SVG rendering with WASM / MIDI built from notes.json for playback and download
```

See `.kiro/steering/tech.md` for the detailed rules. Quantization and .ly generation follow the prototype `reference/hum2score.py` as the source of truth.

## Developing with Kiro

This project was implemented with the spec feature of [Kiro IDE](https://kiro.dev).

1. Open the repository in Kiro IDE
2. Run the tasks in `.kiro/specs/hum-to-score-lite/tasks.md` **one at a time**
3. Move on only after each task's acceptance criteria are met

The spec contains the requirements (`requirements.md`), design (`design.md`), and tasks (`tasks.md`),
and Kiro reads the task definitions to carry out the implementation. Technical conventions and the product scope are in `.kiro/steering/`.

## Tests

- `npm test`: runs the unit tests (`tests/*.test.mjs`), the check against the real LilyPond WASM, and the check of quantization against the reference implementation (needs uv and Python; shown as SKIP if missing) in one command
- End-to-end browser tests (puppeteer-core, local-only scripts in `/tmp/e2e/` outside the repository): start `python3 -m http.server 8896` at the repository root and run `UI_LANG=en node /tmp/e2e/<name>.mjs` (also `UI_LANG=ja`)

## Directory layout

```
hum2score/
├── index.html        # Entry point (stays at the root when published)
├── style.css         # Styles (2 columns on wide screens, 1 column on narrow screens)
├── assets/
│   └── kaeru.wav     # Sample melody (hummed "Kaeru no Uta", 24 s, 22050 Hz mono 16-bit)
├── js/               # UI and conversion modules (index.html loads js/main.js)
│   ├── main.js       # UI wiring and state management
│   ├── pipeline.js   # The conversion path (notes → quantization → .ly / MIDI). Pure functions
│   ├── recorder.js   # Recording, resampling, waveform during recording
│   ├── pitch.js      # f0 detection (YIN)
│   ├── notes.js      # Smoothing, note segmentation, slide absorption
│   ├── quantize.js   # Quantization (port of reference/hum2score.py)
│   ├── lilypond.js   # .ly generation and WASM rendering
│   ├── midi.js       # MIDI generation
│   ├── player.js     # MIDI playback (html-midi-player)
│   ├── debug.js      # Debug report formatting and WAV export of the recording (observation only; does not affect conversion)
│   └── i18n.js       # UI strings (English / Japanese)
├── vendor/
│   └── lilypond-wasm/ # @sightread/lilypond-wasm (local copy)
├── tests/            # Unit tests and LilyPond checks (all run by npm test)
│   └── legacy/       # Old pitch detector (autocorrelation) kept for comparison. Not used by the app
├── reference/        # Prototype hum2score.py (reference implementation of quantization and .ly generation)
├── docs/
│   └── archive/      # Early manual test procedures, etc. (out of date; not referenced anywhere)
├── tools/
│   └── wasm-harness/ # Harness for testing LilyPond WASM (local use; pkg is a link to vendor and is in .gitignore)
└── .kiro/
    ├── specs/hum-to-score-lite/   # Requirements, design, and task definitions
    └── steering/                  # Technical conventions and product scope
```

## Implementation progress

| Task | Description | Status |
|--------|------|------|
| T1 | Project skeleton | ✅ |
| T2 | Sample melody data (replaced with a hummed WAV in T22) | ✅ |
| T3 | Recording | ✅ |
| T4 | Handling denied microphone access | ✅ |
| T5 | Pitch detection (later replaced with YIN) | ✅ |
| T6 | Smoothing | ✅ |
| T7 | Note segmentation | ✅ |
| T8 | Quantization | ✅ |
| T9 | .ly generation | ✅ |
| T10 | MIDI generation | ✅ |
| T11 | Playback (html-midi-player) | ✅ |
| T12 | LilyPond WASM integration | ✅ |
| T13 | End-to-end wiring | ✅ |
| T14 | Output and failure handling | ✅ |
| T17 | Debug display | ✅ |
| T18 | YIN pitch detection and WAV download of the recording | ✅ |
| T19 | UI fixes (waveform, playback, language switch, error messages, score frame, render retry, responsive layout) | ✅ |
| T20 | Slide absorption | ✅ |
| T21 | Front-end improvements (detection ceiling C6, browser audio processing off, low-pass filter, handling of short gaps) | ✅ |
| T22 | Replace the sample melody with a hummed WAV of "Kaeru no Uta" (treated as a recording); raise the microphone recording limit to 60 seconds | ✅ |
| T15 | Test hooks | 🔲 Not started |
| T16 | README and publishing | 🟡 README and publishing done. Recording → score on the public URL not yet verified; score display does not work on iOS |

## License

MIT (`LICENSE`)
