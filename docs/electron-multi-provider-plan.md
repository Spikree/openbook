# OpenBook → Electron desktop app with Claude Code / Codex / Ollama

Status: phases 1–6c implemented; see **Phases** below. Written 2026-08-28,
last updated 2026-09-24 (study history; inline citations, internet toggle,
effort, live model list; local read-aloud voice).

## Goal

Two changes, landing together because they depend on each other:

1. **Ship OpenBook as an installable desktop app.** No `git pull`, no Docker, no
   Postgres, no Python. Download, open, use.
2. **Make the study assistant multi-provider.** Claude Code, Codex and Ollama,
   switchable from a picker in the chat composer, the way T3 Code does it.

They are one project because the agent CLIs need a native host process to run
in. Electron gives us that; Docker actively prevents it.

## Decisions taken

| Decision | Choice | Why |
|---|---|---|
| Python backend | **Port to TypeScript** in Electron main | Only ~555 LOC survives the rewrite anyway; single runtime; agent SDK runs in-process |
| Database | **SQLite** (`better-sqlite3` + drizzle) in `userData` | No server to install; no shipped user data to migrate |
| Agent binaries | **Download on first use**, per platform, checksum-verified | Bundling both costs ~700 MB installed; most users enable at most one |
| Frontend transport | **Loopback HTTP + per-launch token** | `api/client.ts` only changes BASE_URL; SSE untouched; browser dev mode survives |
| Agent permissions | **Read-only** (`Read`/`Grep`/`Glob`; `--sandbox read-only`), plus web search only when the student allows it per chat | A study assistant has no business writing files or running shell commands |

## Why Electron removes the hard problems

An earlier draft of this plan kept the FastAPI backend in Docker and added a
"host agent bridge" — a separate process on the host that owned the CLIs, which
the container called over `host.docker.internal`. That existed for one reason:
Claude Code stores its OAuth token in the macOS Keychain (service
`Claude Code-credentials`), which a Linux container cannot read.

Electron main is already a native host process, so:

- The bridge is deleted from the design.
- The `localhost` → `host.docker.internal` rewriting in `ollama_service.py:230`
  is deleted. Ollama is just `localhost:11434`.
- `dialog.showOpenDialog({ properties: ['openDirectory'] })` returns a real
  absolute path, so "point the app at my notes folder" actually works. In a
  browser it could not — the File System Access API hands over contents, not
  paths.

## Architecture

```
  Renderer (existing React app, unchanged)
        │  fetch → http://127.0.0.1:<ephemeral>  + X-OpenBook-Token
        ▼
  Electron main
        ├── HTTP server (hono/express) + SSE
        ├── drizzle + SQLite            → userData/openbook.db
        ├── workspace builder           → userData/workspaces/<openbook_id>/
        └── providers
              ├── ollama   → http://localhost:11434
              ├── claude   → @anthropic-ai/claude-agent-sdk (in-process)
              └── codex    → spawn `codex exec --json`
```

## Repository structure

```
openbook/
  electron/
    main/
      index.ts            lifecycle, window, native dialogs, token minting
      server.ts           loopback HTTP + SSE
      db/
        schema.ts         drizzle schema (port of app/models/schemas.py)
        migrate.ts        drizzle-kit migrations, run on boot
      routes/
        openbooks.ts  documents.ts  notes.ts  ai.ts
      services/
        workspace.ts      per-OpenBook material folder
        pdf.ts            unpdf page extraction (port of pdf_service.py)
        runtime.ts        binary detect / download / verify / auth probe
        providers/
          base.ts         LLMProvider interface
          ollama.ts  claude.ts  codex.ts  registry.ts
    preload/index.ts      contextBridge: token, port, native dialogs
  openbook-frontend/      unchanged; built and loaded by the shell
  docs/
```

`openbook-backend/` is removed once phase 1 reaches parity. `docker-compose.yml`
goes with it.

## Data model

Straight port of `app/models/schemas.py` to drizzle: `openbooks`, `documents`,
`messages`, `flashcards`, `summaries`, `chunks`, `notes`. Two additions:

- `openbooks.linked_paths` — JSON array of absolute folder paths the user has
  linked via the native picker.
- `agent_sessions` — `(openbook_id, provider, session_id)`, so Claude can
  `resume` and Codex can `exec resume` instead of replaying full history.

`chunks` stays. It still backs the Ollama path, which needs pre-chunked context.

Added 2026-09-24 for study history (see **Study history** below):

- `exam_sessions` and `mcq_sessions` — one row per generated set. Questions,
  the student's answers/picks and the marking result are JSON columns, since
  they are always read and written whole.
- `messages.image` and `messages.tools` — the attached image and the agent's
  tool trace, so a reloaded conversation looks the way it did live.
- `summaries.document_id` became nullable (`ON DELETE SET NULL`). A summary
  covers the ticked library, not one file; the old `NOT NULL` + cascade meant
  removing whichever file happened to be first would delete the summary.

SQLite driver note: drizzle 0.45.x has no `node:sqlite` dialect, so
`better-sqlite3` needs a native rebuild against Electron's ABI
(`electron-builder install-app-deps`). If that proves painful in CI, the escape
hatch is `drizzle-orm/sqlite-proxy` over Electron's built-in `node:sqlite`,
which needs no native module at all.

## The library

Revised 2026-08-28: folder selection is the material model, not a phase 7
add-on. Uploading individual PDFs was the old shape.

**An OpenBook owns a folder set**, not a list of uploaded documents:

- one **managed folder**, `userData/library/<openbook_id>/`, where uploads land
- zero or more **linked folders** — absolute paths chosen with Electron's
  native directory picker, read in place and never copied

Both providers see the same material; only retrieval differs:

- **Claude and Codex** get those folders as read roots and use the filesystem
  directly — `Read`, `Grep`, `Glob` — exactly as Claude Code does in a repo.
  No context stuffing, which is the fix for `limitation.md`.
- **Ollama** cannot browse a filesystem, so the indexing pass keeps filling the
  `chunks` table for it.

The alternative — folders for agents, uploads for Ollama — was rejected because
switching model would change what material the app appears to contain: the
document list, PDF viewer and selection checkboxes would all silently mean
something different per provider.

### Indexing

One pass over the folder set produces everything downstream needs:

| Input | Extraction | Consumers |
|---|---|---|
| `.pdf` | unpdf, per page | chunks table + text mirror |
| `.docx` | mammoth | chunks table + text mirror |
| `.txt` `.md` and code | read as-is | chunks table; agents read the original |

Ignored: dotfiles, `node_modules`, `venv`, `__pycache__`, `.git`, build output,
and anything over the size cap.

### The agent workspace

A sidecar directory, `userData/workspaces/<openbook_id>/`, is the agent's `cwd`
— the library folders are granted as additional read roots rather than being
copied into it:

```
CLAUDE.md        study-assistant persona + citation rules
AGENTS.md        same content — Codex's convention
INDEX.md         manifest: every indexed file, its root, page count
text/<file>.md   page-marked text for PDFs and docx: <!-- page N -->
```

- `CLAUDE.md` / `AGENTS.md` are loaded automatically as project instructions,
  so the system prompt stops consuming request context every turn.
- The `<!-- page N -->` markers let an agent cite `[Document — Page X]`
  exactly as the Ollama path already does.
- **Codex cannot read PDFs.** The `text/` mirror is what makes a folder of
  lecture PDFs usable by it at all, and it is nearly free since the same
  extraction already runs for Ollama.

### Scope and safety

Linking a folder exposes everything under it to a cloud model. So:

- The picker reports file count, types and total size **before** linking, so
  `~/Documents` versus `~/Documents/Biology` is an informed choice.
- The whole folder is in scope once linked — per-file checkboxes would defeat
  the point of letting the agent search.
- The file-serving endpoint resolves realpaths and refuses anything outside a
  permitted root; symlinks inside a linked folder cannot escape it.

## Study history

Added 2026-09-24. Before this, chat, flashcards, exams, MCQs and summaries
lived only in the renderer's memory and `loadOpenBooks` wiped them on every
launch — the tables for messages, flashcards and summaries existed but nothing
wrote to them.

**The backend writes what it generates.** Nothing is saved by a separate
"save" call from the renderer, so a crash or closed window between generating
and saving cannot lose work:

| Action | Written by | When |
|---|---|---|
| Chat question | `POST /ai/chat` | before the model runs, under the id the renderer already shows it with (`message_id`); a retry with the same id is a no-op |
| Chat reply | `POST /ai/chat` | on the `done` event, **before** it is sent. The reply's id goes out as `messageId` on that event. If the student navigates away mid-answer the turn keeps running and is still saved |
| Flashcards / exam / MCQ / summary | the matching `/ai/*` route | on success; the response is the stored rows, not raw model output |

Model-output cleanup moved server-side with it, so what is stored is already
clean: `{"cards": [...]}` wrappers are unwrapped, `question`/`answer` keys are
mapped to `front`/`back`, and MCQ questions whose correct option cannot be
identified (missing, `null`, or out of range) are dropped rather than scored
against option A.

**Progress** is recorded through `/api/study`:

```
GET    /api/study/:openbookId               everything for one book, oldest first
DELETE /api/study/:openbookId/messages      clear chat — also drops agent_sessions
DELETE /api/study/:openbookId/flashcards    whole deck
DELETE /api/study/flashcards/:id
PATCH  /api/study/exams/:id                 { answers?: {qid: text}, result?: obj | null }
DELETE /api/study/exams/:id
PATCH  /api/study/mcqs/:id                  { selections: {qid: index | null} }
DELETE /api/study/mcqs/:id
DELETE /api/study/summaries/:id
```

- PATCHes only touch the student's side (answers, picks, marking). Questions
  and model answers stay as generated.
- Exam/MCQ PATCHes do their read-modify-write inside one synchronous SQLite
  transaction. MCQ picks arrive in bursts, and an `await` between read and
  write let two saves interleave and drop one.
- Clearing the chat also deletes the book's `agent_sessions`, or Claude/Codex
  would `resume` a thread the student can no longer see.

**Renderer.** `Reader` calls `loadStudy(openBookId)` when a book opens (lazily
per book — messages can carry images, so loading every book at startup would
be wasteful). `loadOpenBooks` keeps study data it already has instead of
resetting it, because the two loads race on a cold start. Exam and MCQ saves
update the store locally rather than adopting the response, since responses
can land out of order. Half-written exam answers are saved when the dialog
closes, so an exam can be finished later. The right sidebar's "This Session"
list is now "History", with dates for anything older than today and scores
for attempted exams and MCQs.

Removed: `SummarySession` in the store — never written to; `summaries` is the
real thing.

Not done yet: spaced-repetition review. `flashcards.interval`, `ease_factor`
and `due_date` are stored but nothing updates them.

## Read aloud (local voice)

Added 2026-09-24. The Listen button used the OS speech voice
(`speechSynthesis`), which is robotic. It now uses **Kokoro-82M**
(Apache-2.0) via `kokoro-js` 1.2.1, running on the student's machine; the
system voice remains as a choice and as the fallback.

- **Where it runs: the main process, in a worker thread**
  (`services/tts/worker.ts`, built to `dist/main/tts-worker.cjs`). Not the
  renderer: the renderer's origin includes a per-launch port, so a model
  cached there would be re-downloaded on every launch. Not the main thread:
  synthesis stalled the event loop ~150 ms per sentence; in the worker the
  main thread's worst stall measured 12 ms.
- **Model:** `onnx-community/Kokoro-82M-v1.0-ONNX`, `q8`, CPU — a one-time
  ~97 MB download from Hugging Face into `userData/models`. Nothing is sent
  anywhere afterwards; the text never leaves the machine. Measured ~2.5×
  faster than real time on Apple Silicon.
- **API:** `GET /api/tts/status` (absent / downloading + progress / ready /
  error), `POST /api/tts/prepare` (start download + load),
  `POST /api/tts/speak {text, voice, speed}` → `audio/wav`, max 600 chars.
- **Renderer** (`hooks/useTTS.tsx`, `lib/speech.ts`): the answer is turned
  into speakable text first — citations, URLs, code blocks and Markdown
  symbols are removed; headings, list items, table rows and paragraphs become
  sentences — then split at sentence boundaries into ~220-char chunks. Each
  chunk is fetched while the previous one plays. If the voice is not
  downloaded yet, the first Listen starts the download and that answer is read
  by the system voice; if Kokoro fails part-way, the system voice finishes.
- **Download progress** shows as one live toast (`lib/voiceDownload.tsx`),
  whether started from Listen or Settings: a bar plus "41 of 92 MB". Only the
  weights file is reported — summing files whose sizes arrive one after
  another made the percentage jump backwards. Verified on a fresh download:
  3,492 updates, monotonic, 0 → 92,361,116 bytes.
- **Deleting the voice** (Settings → Read aloud → Delete, two clicks):
  `DELETE /api/tts/model` removes only `models/onnx-community/Kokoro-82M-v1.0-ONNX`
  and switches Read aloud to the system voice so the next Listen does not
  silently re-download. Refused (409) mid-download. The worker is **never
  terminated mid-inference** — `terminate()` while onnxruntime is in native
  code aborts the entire app (found in testing: SIGABRT). `stopTts()` asks
  the worker to finish its current sentence, dispose the model and exit;
  queued requests get a 503 and the renderer falls back to the system voice.
- **Settings → Read aloud:** engine, download status, voice (Kokoro's
  higher-graded voices only: Heart A, Bella A−, Nicole B−, Emma B−, …), speed
  (default 0.9×, applies to both engines), preview.
- **Packaging** was verified with `npm run pack`: the worker loads from
  inside `app.asar`, and electron-builder unpacks `onnxruntime-node`'s native
  module automatically.

Considered and not taken: ElevenLabs (better voices, but paid and sends the
text to a cloud service).

## Provider interface

```ts
interface LLMProvider {
  id: 'ollama' | 'claude' | 'codex'
  status(): Promise<ProviderStatus>   // installed? authed? why not?
  listModels(): Promise<ModelInfo[]>
  streamChat(req: ChatRequest): AsyncIterable<AgentEvent>
  generate(req: GenerateRequest): Promise<string>
}
```

- **ollama.ts** — port of `ollama_service.py`, including the existing six-tool
  function-calling loop. Behaviour unchanged.
- **claude.ts** — `@anthropic-ai/claude-agent-sdk` (0.3.281 since
  2026-09-24; was 0.3.250, which predated Opus 5.5), run in-process with `cwd`
  set to the workspace, `allowedTools: ['Read','Grep','Glob']` (+
  `WebSearch`/`WebFetch` when allowed), `settingSources: ['project']` so
  `CLAUDE.md` is picked up, `effort` when chosen, and `resume` from
  `agent_sessions`.
- **codex.ts** — `codex exec --json --cd <workspace> --sandbox read-only`,
  parsing JSONL from stdout; reasoning effort via
  `-c model_reasoning_effort=...`, web via `-c web_search="live"|"disabled"`.

A semaphore caps concurrent agent runs (default 2). Each turn is a real process.

## SSE protocol

(`done` also carries `messageId` — the id the reply was saved under.)

`{chunk}` / `{done, full}` cannot express what an agent does. Replaced with
typed events:

```json
{"type":"text","delta":"..."}
{"type":"tool","name":"Grep","summary":"searching lecture3.md"}
{"type":"done","full":"...","session_id":"...","usage":{...}}
{"type":"error","message":"..."}
```

Ollama emits only `text` and `done`, so it keeps working. Monorepo, so
`api/client.ts` and `ChatPanel.tsx` change in the same commit. Rendering `tool`
events as collapsed rows is a real UX win — the student watches the assistant
work through their material instead of watching a spinner.

Heartbeat comments keep long tool-use stretches from tripping idle timeouts.

## Runtime manager

`services/runtime.ts` owns binary lifecycle:

- Resolve install state: bundled-download present? system `claude`/`codex` on
  PATH? (Note: a GUI-launched macOS app does **not** inherit the shell PATH, so
  system detection must resolve the login shell environment explicitly.)
- Download the platform binary on first enable. The Claude SDK publishes
  per-platform SHA-256 in its `manifest.json` — verify against it and refuse on
  mismatch.
- Probe auth and surface why a provider is unavailable.

Sizes, for reference (darwin-arm64, unpacked): Claude 206 MB, Codex 291 MB.

**Currently the SDK's platform binary is a plain dependency**, so `npm install`
pulls the 206 MB. Packaging must exclude it and fetch on first use — the
`runtime.ts` resolution order (bundled binary, then a system `claude`) already
supports that; only the download step is missing.

## Auth

Preference order, per provider:

1. **Reuse existing login.** If the user already has Claude Code or Codex
   installed and authed, the same credential store is read (Keychain on macOS,
   DPAPI on Windows). Zero friction.
2. **In-app OAuth.** Spawn the CLI's login flow, open the URL in the system
   browser, catch the callback.
3. **API key.** Stored via Electron `safeStorage`, never plaintext.

The picker shows per-provider auth state and links to whichever step is missing.

## Frontend

- `GET /api/ai/providers` → `[{id, label, available, reason, badge:
  'local'|'cloud', models[]}]`.
- `settingsStore` gains `provider`, `modelByProvider`, `effortByModel`,
  `allowWeb`. The provider list itself lives in `store/providersStore.ts` so
  the picker and the composer controls share one fetch.
- New `components/chat/ModelPicker.tsx` — pill in the composer opening a
  searchable list grouped by Claude / Codex / Ollama, each row showing
  availability and a Local/Cloud badge. Unavailable providers render disabled
  with the reason.
- `ChatPanel` composer: `[model ▾] [effort ▾] [Library only | Library + web]`,
  with a quiet data notice underneath when the model has one
  (`components/chat/ComposerControls.tsx`). Deliberately **no** file-access /
  permission chip — read-only is not user-configurable here.

## Citations, sources, effort and model list

Added 2026-09-24.

**Inline citations.** Every prompt (`prompts.ts` `CITATION_RULES`, and the
agents' `CLAUDE.md`/`AGENTS.md`) now asks for `[file — Page N]` right after
the sentence it supports, and forbids a trailing "Sources:" section. The
renderer's `components/chat/Markdown.tsx` turns each one into a small chip
(`week3.pdf · p. 12`, full path on hover) with a remark plugin that only
touches text nodes — code blocks and existing links are left alone. Chat and
the Summary panel both use it. Old messages with a Sources line still render,
their citations as chips.

The instruction files are only rebuilt on (re)index, so
`workspace.ts ensureInstructions()` rewrites them before every agent run when
their content is out of date — otherwise existing workspaces would keep the
old citation rules.

**Library only / Library + web** (chat only; generators always stay on the
library). The choice is sent per message as `allow_web` and travels to the
model as a one-line policy next to the scope note, so flipping it between
questions works even in a resumed agent session. It is *enforced*, not just
requested:

| Provider | Web search | How |
|---|---|---|
| Claude | yes | `WebSearch`/`WebFetch` added to `tools` only for that request |
| Codex | yes | `-c web_search="live"`, else `"disabled"` (valid values per the 0.155.1 binary: live, indexed, cached, disabled) |
| Ollama, custom endpoints | no | `supportsWeb: false`; the toggle is disabled and the backend ignores `allow_web` |

Web sources are cited as Markdown links after the sentence. Links open in the
system browser: `Markdown.tsx` renders them `target="_blank"`, and main now
also blocks any in-window navigation away from the app and only hands
`http(s)` URLs to `shell.openExternal`.

**Effort.** Shown only for cloud models whose runtime reports effort levels —
Claude from the Agent SDK's `supportedModels()`, Codex from
`codex debug models` (`supported_reasoning_levels`). "Default" sends nothing,
leaving the model's own default. Remembered per `provider:model`. Applies to
chat and the generators.

**Live Claude model list.** `claude.ts` asks the runtime (`supportedModels()`
on a session whose prompt never yields, so no API call) instead of a
hardcoded list, cached per launch. A fallback list is used only if the probe
fails. The list can differ by account — on this machine it included Fable 5.1
in the app but Fable 5 in a bare probe.

**Data notices.** `ModelInfo.dataNotice`, shown under the composer and in the
picker in muted text (not a red warning). Currently set only where there is a
documented fact: Fable (and Mythos) models require 30-day data retention by
Anthropic and are not offered under zero data retention. No notice is shown
for Codex or custom endpoints — their retention terms were not verified.

## Phases

1. **Electron shell.** ✅ Done. Loopback server + token, SQLite + drizzle,
   CRUD routes ported, `pdfplumber` → `unpdf`. Ollama behaves as before.
2. **The library.** ✅ Done. Managed + linked folders, native picker with a
   scope preview, incremental indexing, workspace builder, keyword retrieval
   for the Ollama path, and a UI that is a folder set rather than an upload
   list. The provider abstraction itself moved to phase 3, where it has a
   second provider to abstract over.
3. **Claude provider.** ✅ Done. Provider abstraction, read-only Claude Code
   via the Agent SDK, session resume, typed SSE with tool events, runtime and
   auth detection.
4. **Model picker UI** + `/providers`. ✅ Done — pill in the composer, grouped
   by provider, unavailable ones disabled with the reason, local/cloud badges.
5. **Codex provider.** ✅ Built; awaiting a signed-in live test. Spawns
   `codex exec --json` directly (not the SDK, which cannot pass
   `--ignore-user-config`), with the model list read from `codex debug models`.
   **Open issue:** Codex's `read-only` sandbox blocks writes and network but not
   reads — verified reading a file outside the workspace. Its newer
   `[permissions]` profiles may confine reads but are undocumented and untested
   with a real session. Until then, AGENTS.md instructs it to stay in the
   library and the picker says so.
6. **Migrate** summarise / flashcards / exam / MCQ / mark-exam. ✅ Done early —
   Ollama being offline would otherwise have left those buttons dead.
6b. **Custom providers.** ✅ Done. Any OpenAI-compatible endpoint (OpenRouter,
   OpenAI, Gemini, Groq, LM Studio…) added in Settings, key encrypted with
   safeStorage. Tool-calling models browse the library through OpenBook's own
   read-only tools, which answer from the index — so file ticks are enforced
   for them. Models without tool support fall back to retrieval automatically.
6c. **File ticks restored**, stored on the backend (`documents.excluded`).
   Enforced for Ollama and custom providers; an instruction for Claude/Codex.
6d. **Study history persisted.** ✅ Done 2026-09-24 — chat, flashcards,
   exams (with answers and marking), MCQs (with picks) and summaries survive
   a restart. See **Study history**.
6e. **Inline citations, internet toggle, effort, live model list, data
   notices.** ✅ Done 2026-09-24. See **Citations, sources, effort and model
   list**.
7. **Clickable citations** — the chip for `[file — Page 12]` should open the
   file at that page in the viewer (chips render, but are not clickable yet).

## Known bug to fix in passing

`app/routers/ai.py:257` — `mark_exam` reads `body.ollama_url` and
`body.ollama_model`, but `MarkExamRequest` declares neither. That endpoint
raises `AttributeError` on every call today. Carry the fields over properly
during the port.

## Risks and costs

- **Code signing is now mandatory.** macOS needs an Apple Developer account
  ($99/yr) plus notarization or users hit Gatekeeper; Windows needs a cert or
  SmartScreen flags every download. This is the real price of dropping
  `git pull` — an unsigned Electron app has a worse first run than
  `docker compose up`.
- **Auto-update becomes our problem** (electron-updater + a release host), since
  users can no longer pull.
- **Cost asymmetry.** "Generate 10 flashcards" over a 200-page module is one
  free local call on Ollama and a multi-turn agent run on Claude or Codex.
  Phase 6 should show which provider a bulk action will use, and probably
  default those actions to Ollama even when chat is on an agent.
- **Latency.** Agent turns are much slower than a single Ollama call. The recent
  `fix: nginx proxy timeout for AI generation requests` commit suggests this has
  already bitten once; SSE heartbeats are not optional.
- **Positioning.** The README leads with "privacy-first — no data leaves your
  machine." True for Ollama, false for Claude and Codex. The Local/Cloud badge
  covers the UI; the README needs a sentence too. A student uploading medical
  documentation for an IEP should not have to guess.
