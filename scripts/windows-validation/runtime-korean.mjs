const supportedTerms = /\b(?:AAC|AI|API|CLI|Codex|CPU|FLEURS|GPU|JSON|Markdown|Meetily|KO|OpenAI|[Pp]arakeet|SQLite|WAV|WebView2|Whisper|Windows|macOS|ONNX|CUDA|MP4|MP3|FLAC|OGG|MKV|WebM|WMA|codex login status|large-v3-turbo)\b/g;

export function runtimeKoreanViolations(messages) {
  return [...new Set(messages.map(message => message.replace(/\s+/g, ' ').trim()))].filter(message =>
    /[a-z]{2,}/i.test(message.replace(supportedTerms, '')));
}

const englishAction = /^(?:(?:back|cancel|close|continue|delete|dismiss|done|export|finish|import|next|open|pause|retry|save|search|start|stop|template)(?: recording| meeting| summary| audio| file| settings)?|try again|yes|no|ok)[.!…]*$/i;

export function untranslatedActions(labels) {
  return [...new Set(labels.map(label => label.replace(/\s+/g, ' ').trim()))].filter(label => englishAction.test(label));
}

// Runs before the installed document loads, retaining even transient messages.
export function observeMessages() {
  if (window.meetilyObserveIpc) return;
  const messages = new Set();
  const visit = () => {
    for (const node of document.querySelectorAll('[data-sonner-toast], [role="alert"], [role="status"], [role="alertdialog"]')) {
      if (!node.getClientRects().length) continue;
      const message = node.innerText;
      if (message) messages.add(message);
    }
  };
  new MutationObserver(visit).observe(document, {
    childList: true, characterData: true, attributes: true, subtree: true,
  });
  window.meetilyObservedMessages = () => {
    visit();
    return [...messages];
  };

  const handlers = new Map();
  window.meetilyObserveIpc = (command, handler) => {
    handlers.set(command, handler);
    return () => handlers.delete(command);
  };
  const intercept = (command, payload) => {
    if (/^plugin:dialog\|(?:message|confirm)$/.test(command)) {
      if (payload?.message) messages.add(payload.message);
      if (payload?.title) messages.add(payload.title);
    }
    return handlers.get(command)?.(payload);
  };
  const fetchIpc = window.fetch.bind(window);
  window.fetch = async (resource, options) => {
    const url = new URL(typeof resource === 'string' || resource instanceof URL ? resource : resource.url, location.href);
    if (url.hostname === 'ipc.localhost') {
      const command = decodeURIComponent(url.pathname.slice(1));
      if (handlers.has(command) || command.startsWith('plugin:dialog|')) {
        const action = intercept(command, JSON.parse(options.body));
        if (action && 'value' in action) {
          const headers = { 'Tauri-Response': 'ok', 'Content-Type': 'application/json' };
          return new Response(JSON.stringify(action.value), { headers });
        }
        if (action?.wait) await action.wait;
      }
    }
    return fetchIpc(resource, options);
  };

  // WebView2 may fall back to the native message channel after custom-protocol IPC fails.
  const webview = window.chrome?.webview;
  if (webview?.postMessage) {
    const post = webview.postMessage.bind(webview);
    webview.postMessage = message => {
      const request = typeof message === 'string' ? JSON.parse(message) : message;
      const action = intercept(request.cmd, request.payload);
      if (action && 'value' in action) {
        window.__TAURI_INTERNALS__.runCallback(request.callback, action.value);
      } else if (action?.wait) {
        void action.wait.then(() => post(message));
      } else {
        post(message);
      }
    };
  }
}

// Only the Windows file-picker result is supplied by the test.
export function replaceLegacyPicker(paths) {
  window.meetilyRestorePicker = window.meetilyObserveIpc('select_legacy_database_path',
    args => ({ value: args.recordings ? paths.recordings : paths.database }));
}

// Pause the actual request and then let it reach the production save command.
export function pauseRecordingSave() {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const restore = window.meetilyObserveIpc('api_save_transcript', () => {
    window.meetilyRecordingSavePending = true;
    return { wait: gate };
  });
  window.meetilyResumeRecordingSave = () => { restore(); release(); };
}

export function withoutRecordingDevices() {
  window.meetilyObserveIpc('get_audio_devices', () => ({ value: [] }));
}
