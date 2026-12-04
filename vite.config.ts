import { defineConfig, type Plugin } from "vite";

// Content Security Policy for the production build. It enforces in the browser
// that the page can't send data anywhere: no connections to other hosts, no
// forms, no frames. Media plays from blob: URLs created from the dropped file.
// (Not applied in dev, where Vite injects inline scripts for hot reload.)
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const csp = (): Plugin => ({
  name: "csp",
  apply: "build",
  transformIndexHtml: (html) =>
    html.replace("<head>", `<head>\n  <meta http-equiv="Content-Security-Policy" content="${CSP}">`),
});

export default defineConfig({
  // Relative asset paths, so the build works at any URL path
  // (e.g. https://<org>.github.io/<repo>/ or a custom domain root).
  base: "./",
  build: { target: "es2022" },
  plugins: [csp()],
});
