# macwhisper-viewer

Static browser viewer for MacWhisper `.whisper` files (ZIP: `metadata.json` + `originalAudio`), deployed to GitHub Pages. Private app, not published to npm.

## Commands

```sh
npm test         # tsc, prettier --check, knip, vitest
npm run dev      # vite dev server
npm run build    # tsc && vite build → dist/
```

## Layout

- `src/whisper.ts` - reads the archive with `@gmaclennan/zip-reader`; builds speakers and paragraphs
- `src/player.ts` - player UI, vanilla DOM; per-frame word highlighting
- `src/main.ts` - landing page, file picker, drag and drop
- `test/` - vitest (Node); fixtures built in-memory with `zip-writer`

## Conventions

- Nothing may leave the browser: the production CSP in `vite.config.ts` blocks connections, forms and frames. Don't add network calls or inline scripts/styles.
- Stored audio is played as a `Blob.slice()` of the dropped file (no copy); keep the copy fallback in `player.ts`.
- TypeScript 7, so no ESLint until typescript-eslint supports it.
- Prettier with tabs, no semicolons, single quotes. Conventional Commits. Pushing to `main` deploys.
