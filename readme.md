# OpenBook

An open-source, privacy-first study assistant for students with learning disabilities. OpenBook is a desktop app. Point it at your notes and course material, then chat with them, summarise them, and quiz yourself on them.

You choose where the AI runs. With Ollama, everything stays on your machine. You can also use Claude Code, Codex, or any OpenAI-compatible provider.

## Features

**Your library**
- Add whole folders of notes, or upload single files: PDF, Word (`.docx`), Markdown and plain text
- Folders you link stay in sync and are re-indexed when their files change
- Untick a file to keep it out of the AI's answers

**Studying**
- Chat with your material, with inline citations back to the file and page
- Diagrams in answers when a picture helps, in your theme, font and text size
- **Interactive explanations** in answers: change a value and see what it does. Code plays through line by line, and numbers and graphs show what moved.
- **Explain as video**: a short narrated explanation of your files, with pictures, key words and captions. Pause it, replay a part, change the speed, or ask about what you just heard.
- Summaries, flashcards with spaced repetition, written exams with AI marking, and multiple-choice quizzes
- Chat, videos, flashcards, exams, quizzes and summaries are all saved between sessions

**AI providers**
- **Ollama**: local and private
- **Claude Code** and **Codex**: sign in with your own account. They run locked inside a private folder that holds only your ticked files.
- **Custom providers**: OpenRouter, OpenAI, Gemini, Groq, LM Studio, or any other OpenAI-compatible endpoint. API keys are encrypted with your operating system's keychain.
- Switch models from the picker in the chat box. You can also set the reasoning effort and allow web search per chat.

**Accessibility**
- Read aloud with a natural-sounding voice (Kokoro) that runs on your machine, or use your system voice
- Dyslexia-friendly font, high contrast, reading ruler and adjustable font size
- Light, dark and system modes, with several colour themes

---

## Running OpenBook

OpenBook is a desktop app built with Electron. You don't need Docker, Python or a database server.

### Prerequisites
- Node.js 20+
- At least one AI provider:
  - [Ollama](https://ollama.com) running locally, with a model pulled, e.g. `ollama pull gemma4:e2b`
  - Claude Code or Codex, installed and signed in with your Claude or ChatGPT account
  - An API key for any OpenAI-compatible provider, added in Settings → AI providers

### Development

```bash
npm install
npm --prefix openbook-frontend install
npm run dev
```

This starts the Vite dev server and the Electron app together.

### Build

```bash
npm start      # build and launch the app
npm run dist   # build installers into release/
```

Your data is stored in a SQLite database in Electron's user data folder.

The read-aloud voice is a one-time download of about 100 MB, which you start from Settings → Read aloud.

### Privacy

With Ollama, or the local read-aloud voice, nothing leaves your computer. If you choose Claude Code, Codex or a cloud provider, the parts of your library needed to answer a question are sent to that provider.

---

## Tech Stack

| Layer | Tech |
|---|---|
| Frontend | React, TypeScript, Tailwind CSS, shadcn/ui |
| Routing | TanStack Router |
| State | Zustand |
| Desktop shell | Electron |
| Backend | Hono (in Electron main), TypeScript |
| Database | SQLite (better-sqlite3) |
| ORM / Migrations | Drizzle |
| AI | Ollama, Claude Code, Codex, OpenAI-compatible providers |

---

## Contributing

OpenBook is open source and contributions are welcome. Please open an issue or pull request on GitHub.

---

## Support the Developer

If OpenBook helps you or someone you know, consider supporting its development:

- ⭐ Star the repo on GitHub
