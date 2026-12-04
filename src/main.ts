import "./style.css";
import { openWhisperFile, WhisperFileError } from "./whisper";
import { mountPlayer } from "./player";

const app = document.getElementById("app")!;
const landing = document.getElementById("landing")!;
const picker = document.getElementById("picker") as HTMLInputElement;
const status = document.getElementById("status")!;
const overlay = document.getElementById("drop-overlay")!;

let destroy: (() => void) | undefined;

async function open(file: File) {
  status.textContent = `Opening ${file.name}…`;
  status.className = "status";
  try {
    const transcript = await openWhisperFile(file);
    destroy?.();
    landing.hidden = true;
    app.hidden = false;
    destroy = mountPlayer(app, transcript);
    status.textContent = "";
  } catch (err) {
    if (!(err instanceof WhisperFileError)) console.error(err);
    showLanding();
    status.textContent = err instanceof WhisperFileError ? err.message : `Couldn't open ${file.name}: ${(err as Error).message}`;
    status.className = "status error";
  }
}

function showLanding() {
  destroy?.();
  destroy = undefined;
  app.hidden = true;
  app.replaceChildren();
  landing.hidden = false;
  document.title = "Transcript viewer";
}

app.addEventListener("open-another", () => {
  // A #t= link refers to the file it was shared with, not the next one
  history.replaceState(null, "", location.pathname + location.search);
  showLanding();
  picker.click();
});
picker.addEventListener("change", () => {
  const file = picker.files?.[0];
  picker.value = "";
  if (file) void open(file);
});

// Drag and drop anywhere on the page
let depth = 0;
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { depth++; overlay.hidden = false; } });
addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; overlay.hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => {
  e.preventDefault();
  depth = 0;
  overlay.hidden = true;
  const file = e.dataTransfer?.files[0];
  if (file) void open(file);
});
