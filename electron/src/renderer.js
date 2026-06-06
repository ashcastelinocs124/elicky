import "./styles.css";

const appRoot = document.querySelector("#app");
const isOverlay = window.location.hash === "#overlay";
const clickyApi = window.clicky || {
  getAppConfig: async () => ({}),
  saveAppConfig: async (config) => config,
  captureScreen: async () => {
    throw new Error("Screen capture is only available in Electron.");
  },
  setOverlayText: async () => {},
  showOverlay: async () => {},
  hideOverlay: async () => {},
  onPushToTalkStart: () => () => {},
  onPushToTalkStop: () => () => {},
  onOverlayText: () => () => {},
  onOverlayCursorPosition: () => () => {}
};

const defaultState = {
  workerUrl: "http://127.0.0.1:8787",
  transcriptionProvider: "openai",
  chatProvider: "openai",
  ttsProvider: "elevenlabs",
  status: "idle",
  transcript: "",
  response: "",
  error: "",
  cursorPosition: { x: 44, y: 54 }
};

let state = { ...defaultState };
let mediaRecorder;
let recordedChunks = [];
let recordingStream;
let currentPlaybackAudio;

const setState = (patch) => {
  state = { ...state, ...patch };
  render();
};

const requestJson = async (url, options = {}) => {
  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    const errorBody = contentType.includes("application/json")
      ? await response.json()
      : { error: await response.text() };
    throw new Error(errorBody.error || errorBody.detail || `Request failed (${response.status})`);
  }
  return response.json();
};

const dataUrlToBase64 = (dataUrl) => {
  const [metadata, data] = dataUrl.split(",");
  const mimeMatch = metadata.match(/data:(.*?);base64/);
  return {
    mediaType: mimeMatch?.[1] || "image/png",
    data
  };
};

const startRecording = async () => {
  setState({ status: "listening", error: "", transcript: "", response: "" });
  recordedChunks = [];
  recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  mediaRecorder = new MediaRecorder(recordingStream, { mimeType: "audio/webm" });
  mediaRecorder.addEventListener("dataavailable", (event) => {
    if (event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  });
  mediaRecorder.start();
};

const stopRecording = async () => {
  if (!mediaRecorder || mediaRecorder.state === "inactive") {
    return;
  }

  setState({ status: "processing" });

  const audioBlob = await new Promise((resolve) => {
    mediaRecorder.addEventListener("stop", () => {
      resolve(new Blob(recordedChunks, { type: "audio/webm" }));
    }, { once: true });
    mediaRecorder.stop();
  });

  recordingStream?.getTracks().forEach((track) => track.stop());
  await runCoreLoop(audioBlob);
};

const runCoreLoop = async (audioBlob) => {
  try {
    const formData = new FormData();
    formData.set("provider", state.transcriptionProvider);
    formData.set("audio", audioBlob, "speech.webm");

    const transcription = await requestJson(`${state.workerUrl}/electron/transcribe`, {
      method: "POST",
      body: formData
    });

    if (!transcription.text) {
      throw new Error("No transcript was returned.");
    }

    setState({ transcript: transcription.text, status: "capturing" });
    const screenshot = await clickyApi.captureScreen();
    if (screenshot.error) {
      throw new Error(screenshot.error);
    }
    const image = dataUrlToBase64(screenshot.dataUrl);

    setState({ status: "thinking" });
    const chatResponse = await requestJson(`${state.workerUrl}/electron/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: state.chatProvider,
        transcript: transcription.text,
        images: [{
          label: screenshot.label,
          mediaType: image.mediaType,
          data: image.data
        }]
      })
    });

    setState({ response: chatResponse.text, status: "speaking" });
    await clickyApi.setOverlayText(chatResponse.text);

    const ttsResponse = await fetch(`${state.workerUrl}/electron/tts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: state.ttsProvider,
        text: chatResponse.text
      })
    });

    if (!ttsResponse.ok) {
      const errorPayload = await ttsResponse.json().catch(() => ({}));
      throw new Error(errorPayload.error || `TTS failed (${ttsResponse.status})`);
    }

    const audioData = await ttsResponse.blob();
    if (currentPlaybackAudio) {
      currentPlaybackAudio.pause();
      currentPlaybackAudio.currentTime = 0;
    }
    currentPlaybackAudio = new Audio(URL.createObjectURL(audioData));
    await currentPlaybackAudio.play();
    setState({ status: "idle" });
  } catch (error) {
    setState({ status: "error", error: error.message });
    await clickyApi.setOverlayText(error.message);
  }
};

const saveSettings = async () => {
  const nextConfig = {
    workerUrl: document.querySelector("#workerUrl").value.trim(),
    transcriptionProvider: document.querySelector("#transcriptionProvider").value,
    chatProvider: document.querySelector("#chatProvider").value,
    ttsProvider: document.querySelector("#ttsProvider").value
  };
  const savedConfig = await clickyApi.saveAppConfig(nextConfig);
  setState({ ...savedConfig, error: "" });
};

const startFromButton = async () => {
  try {
    await startRecording();
    await clickyApi.showOverlay();
  } catch (error) {
    setState({ status: "error", error: error.message });
  }
};

const stopFromButton = async () => {
  try {
    await stopRecording();
  } catch (error) {
    setState({ status: "error", error: error.message });
  }
};

const renderPanel = () => {
  appRoot.innerHTML = `
    <main class="panel">
      <section class="header">
        <div>
          <p class="eyebrow">Clicky Electron</p>
          <h1>Voice loop</h1>
        </div>
        <span class="status status-${state.status}">${state.status}</span>
      </section>

      <section class="controls">
        <label>
          Worker URL
          <input id="workerUrl" value="${state.workerUrl}" />
        </label>
        <div class="grid">
          <label>
            Transcription
            <select id="transcriptionProvider">
              <option value="openai" ${state.transcriptionProvider === "openai" ? "selected" : ""}>OpenAI</option>
              <option value="assemblyai" ${state.transcriptionProvider === "assemblyai" ? "selected" : ""}>AssemblyAI</option>
            </select>
          </label>
          <label>
            Chat / Vision
            <select id="chatProvider">
              <option value="openai" ${state.chatProvider === "openai" ? "selected" : ""}>OpenAI</option>
              <option value="anthropic" ${state.chatProvider === "anthropic" ? "selected" : ""}>Anthropic</option>
            </select>
          </label>
          <label>
            TTS
            <select id="ttsProvider">
              <option value="openai" ${state.ttsProvider === "openai" ? "selected" : ""}>OpenAI</option>
              <option value="elevenlabs" ${state.ttsProvider === "elevenlabs" ? "selected" : ""}>ElevenLabs</option>
            </select>
          </label>
        </div>
        <button id="saveSettings">Save settings</button>
      </section>

      <section class="shortcut">
        <div class="key">ctrl</div>
        <div class="key">option</div>
        <div class="key">space</div>
      </section>

      <section class="actions">
        <button id="startRecording">Start</button>
        <button id="stopRecording">Stop</button>
      </section>

      ${state.error ? `<section class="error">${state.error}</section>` : ""}

      <section class="output">
        <h2>Transcript</h2>
        <p>${state.transcript || "No transcript yet."}</p>
      </section>

      <section class="output">
        <h2>Response</h2>
        <p>${state.response || "No response yet."}</p>
      </section>
    </main>
  `;

  document.querySelector("#saveSettings").addEventListener("click", saveSettings);
  document.querySelector("#startRecording").addEventListener("click", startFromButton);
  document.querySelector("#stopRecording").addEventListener("click", stopFromButton);
};

const renderOverlay = () => {
  const cursorX = Number.isFinite(state.cursorPosition?.x) ? state.cursorPosition.x : 44;
  const cursorY = Number.isFinite(state.cursorPosition?.y) ? state.cursorPosition.y : 54;
  appRoot.innerHTML = `
    <main class="overlay">
      <div class="cursor" style="left: ${cursorX + 18}px; top: ${cursorY + 14}px"></div>
      <div class="bubble" style="left: ${cursorX + 48}px; top: ${cursorY + 24}px">${state.response || state.error || (state.status === "listening" ? "listening..." : "")}</div>
    </main>
  `;
};

const render = () => {
  if (isOverlay) {
    renderOverlay();
    return;
  }
  renderPanel();
};

const boot = async () => {
  const appConfig = await clickyApi.getAppConfig();
  state = { ...state, ...appConfig };
  render();

  if (isOverlay) {
    return;
  }

  clickyApi.onPushToTalkStart(async () => {
    try {
      await startRecording();
    } catch (error) {
      setState({ status: "error", error: error.message });
    }
  });

  clickyApi.onPushToTalkStop(async () => {
    try {
      await stopRecording();
    } catch (error) {
      setState({ status: "error", error: error.message });
    }
  });

  window.addEventListener("message", () => {});
};

if (isOverlay) {
  clickyApi.onPushToTalkStart(() => setState({ status: "listening", error: "" }));
  clickyApi.onPushToTalkStop(() => setState({ status: "processing" }));
  clickyApi.onOverlayText((text) => setState({ response: text, status: "speaking" }));
  clickyApi.onOverlayCursorPosition((cursorPosition) => setState({ cursorPosition }));
}

boot();
