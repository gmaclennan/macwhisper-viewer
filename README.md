# Transcript viewer

A browser viewer for [MacWhisper](https://goodsnooze.gumroad.com/l/macwhisper) `.whisper` transcript files. Drop a `.whisper` file on the page to play the recording with the transcript highlighted word by word as it plays. Works in any modern browser on Windows, macOS or Linux.

**Nothing is uploaded.** The file is read in your browser, and a Content Security Policy stops the page from connecting to any other server. Share the `.whisper` files themselves however you share other sensitive files (for example Google Drive, with whatever access each recording needs).

## Features

- Word-by-word highlighting that follows playback, with auto-scroll (scroll away to pause following)
- Click any word or timestamp to play from there
- Speaker names and colours, as set in MacWhisper
- Search with next/previous match
- Playback speed, ±10 s buttons; keyboard: Space play/pause, ←/→ skip 5 s
- Links to a moment: add `#t=12:34` (or `#t=754` in seconds) to the viewer URL, then open the file

## How it works

A `.whisper` file is a ZIP archive containing `metadata.json` (segments, word timings and speakers, with times in milliseconds) and `originalAudio` (the original recording). The viewer reads it with [`@gmaclennan/zip-reader`](https://www.npmjs.com/package/@gmaclennan/zip-reader) using random access, so only `metadata.json` is read into memory. MacWhisper stores the audio uncompressed, so the player plays a `Blob.slice()` of the dropped file directly, with no copy. If a browser can't play the slice, it falls back to copying the audio into memory.

Segments are sorted by start time and grouped into paragraphs per speaker. Segments whose text was edited in MacWhisper (so the word timings no longer match) are highlighted as a whole.

## Development

```sh
npm install
npm run dev      # local dev server
npm test         # types, formatting, unused code (knip), unit tests
npm run build    # production build in dist/
npm run preview  # serve the production build
```

Pushing to `main` builds and deploys to GitHub Pages (see `.github/workflows/deploy.yml`). In the repository settings, set **Pages → Source** to **GitHub Actions**.
