# Clicky Electron MVP

This folder contains a macOS-only Electron MVP port of Clicky's core voice loop. It does not use Xcode.

## Run

In one terminal, start the Worker from the repo root:

```sh
cd worker
npm run dev
```

In another terminal, start Electron:

```sh
cd electron
npm install
npm run dev
```

The app appears in the macOS menu bar as a small tray icon. Click it to open the panel.

## Shortcut

The MVP uses `control + option + space` as a global start/stop toggle. Press once to start recording and press again to stop. The original Swift app uses a modifier-only push-to-talk shortcut, but Electron cannot reliably observe modifier-only release transitions without native helpers.

## Worker Secrets

The Worker owns provider secrets. For local development, create `worker/.dev.vars`:

```env
OPENAI_API_KEY=...
ANTHROPIC_API_KEY=...
ASSEMBLYAI_API_KEY=...
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=...
```

## Provider Settings

The Electron panel supports per-capability provider selection:

- transcription: OpenAI or AssemblyAI placeholder
- chat/vision: OpenAI or Anthropic
- TTS: ElevenLabs by default, with OpenAI available as a fallback

OpenAI transcription, OpenAI/Anthropic English-only chat, and OpenAI/ElevenLabs TTS are implemented through normalized Worker routes. AssemblyAI remains available through the existing token route and is left as a follow-up for full streaming parity.
