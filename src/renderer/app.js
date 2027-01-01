// Rubber Duck: the page. Chat, drag, voice and file drop.
import { transcribe, preloadWhisper } from './whisper.js';
import { createDuck } from './duck3d.js';
import { addIcons, icon, setLabel } from './icons.js';

addIcons();

const $ = (id) => document.getElementById(id);
const root = $('root');
const messagesEl = $('messages');
const input = $('input');
const bubble = $('bubble');

const BRAIN_NAMES = { copilot: 'GitHub Copilot', claude: 'Claude', compatible: 'OpenAI-compatible', ollama: 'Ollama' };
const MAX_FILE_BYTES = 150 * 1024;

let settings = null;
let attachments = []; // { name, text } for files, { name, image: { data, mimeType } } for screenshots
let busy = false;
let nextId = 1;
const live = new Map(); // id -> { el, text }

// ---------- helpers ----------

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Minimal formatting: fenced code blocks and inline code.
function render(text) {
  const parts = text.split(/```[^\n]*\n?/);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return `<pre>${escapeHtml(part.replace(/\n$/, ''))}</pre>`;
      return escapeHtml(part).replace(/`([^`\n]+)`/g, '<code>$1</code>');
    })
    .join('');
}

function addMessage(kind, text) {
  const el = document.createElement('div');
  el.className = `msg ${kind}`;
  el.innerHTML = render(text);
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

let bubbleTimer = null;
function say(text, ms = 2500) {
  bubble.textContent = text;
  bubble.hidden = false;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => (bubble.hidden = true), ms);
}

const duck3d = createDuck($('duck'));
window.duck3d = duck3d; // handy for poking at it from DevTools

function setMood(mood) {
  root.classList.remove('talking', 'listening', 'thinking');
  if (mood) root.classList.add(mood);
  duck3d.setMood(mood);
}

function setExpandedClass(expanded) {
  root.classList.toggle('expanded', expanded);
  if (expanded) duck3d.lookAtYou();
  root.classList.toggle('collapsed', !expanded);
  if (expanded) setTimeout(() => (settings && !settings.duckName ? $('name-input') : input).focus(), 50);
}

// ---------- settings ----------

const duckName = () => (settings && settings.duckName) || 'Duck';
const greeting = () =>
  `Quack, I'm ${duckName()}. Tell me what the code is meant to do, then walk me through it line by line.`;

function applySettings(s) {
  settings = s;
  $('brain-label').textContent = `${duckName()} · ${BRAIN_NAMES[s.provider] || s.provider}`;
  $('set-duckName').value = s.duckName || '';
  const unnamed = !s.duckName;
  root.classList.toggle('unnamed', unnamed);
  $('naming').hidden = !unnamed;
  $('set-provider').value = s.provider;
  for (const k of ['copilotModel', 'claudeModel', 'compatibleUrl', 'compatibleModel', 'ollamaModel', 'ollamaUrl', 'whisperModel']) {
    $(`set-${k}`).value = s[k] || '';
  }
  $('set-claudeKey').placeholder = s.hasClaudeKey ? 'saved (paste to replace)' : 'sk-ant-…';
  $('set-compatibleKey').value = '';
  $('set-clearCompatibleKey').checked = false;
  showProviderFields();
  renderMode();
}

function showProviderFields() {
  const p = $('set-provider').value;
  $('settings-error').hidden = true;
  const changed = $('set-compatibleUrl').value.trim() !== settings.compatibleUrl;
  $('clear-key').hidden = p !== 'compatible' || !settings.hasCompatibleKey || changed;
  $('set-compatibleKey').placeholder = !settings.hasCompatibleKey ? '' :
    changed ? 'New URL clears saved key' : 'saved (paste to replace)';
  document.querySelectorAll('#settings [data-for]').forEach((el) => {
    el.hidden = el.dataset.for !== p;
  });
}

$('set-compatibleUrl').addEventListener('input', () => {
  $('set-compatibleKey').value = '';
  showProviderFields();
});
$('set-provider').addEventListener('change', showProviderFields);
$('btn-settings').addEventListener('click', () => ($('settings').hidden = !$('settings').hidden));
$('btn-save').addEventListener('click', async () => {
  const patch = { provider: $('set-provider').value };
  if ($('set-duckName').value.trim()) patch.duckName = $('set-duckName').value;
  for (const k of ['copilotModel', 'claudeModel', 'ollamaModel', 'ollamaUrl', 'whisperModel']) patch[k] = $(`set-${k}`).value;
  if ($('set-claudeKey').value) patch.claudeKey = $('set-claudeKey').value;
  $('set-claudeKey').value = '';
  if (patch.provider === 'compatible') {
    for (const k of ['compatibleUrl', 'compatibleModel', 'compatibleKey']) patch[k] = $(`set-${k}`).value;
    patch.clearCompatibleKey = $('set-clearCompatibleKey').checked;
    if (patch.clearCompatibleKey) patch.compatibleKey = '';
  }
  $('set-compatibleKey').value = '';
  try {
    applySettings(await window.duck.setSettings(patch));
  } catch {
    $('settings-error').textContent = patch.provider === 'compatible'
      ? 'Check the model ID and base URL. Use HTTPS or localhost, without credentials or query. Re-enter any new key.'
      : 'Could not save settings. Please try again.';
    $('settings-error').hidden = false;
    return;
  }
  $('settings').hidden = true;
  addMessage('note', `${duckName()} is using ${BRAIN_NAMES[settings.provider]}. New conversation started.`);
});

// ---------- naming (first launch) ----------

$('naming').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('name-input').value.trim().replace(/\s+/g, ' ');
  if (!name) {
    $('name-input').focus();
    return;
  }
  applySettings(await window.duck.setSettings({ duckName: name }));
  messagesEl.innerHTML = '';
  addMessage('duck', greeting());
  duck3d.lookAtYou(3000);
  say(`Hello! I'm ${name}`, 3000);
  input.focus();
});

// ---------- chat ----------

const ASK_TAG = '[Duck mode: ASK] Reply with exactly one short question. Do not give the cause or a fix.';
const ANSWER_TAG = '[Duck mode: ANSWER] Give the most likely cause and the smallest fix.';
const duckMode = () => (settings && settings.duckMode === 'answer' ? 'answer' : 'ask');

function renderMode() {
  const mode = duckMode();
  document.querySelectorAll('#mode-bar .mode').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
  // In Just answer mode every reply is already an answer.
  $('btn-answer').hidden = mode === 'answer';
}

document.querySelectorAll('#mode-bar .mode').forEach((b) =>
  b.addEventListener('click', async () => {
    if (b.dataset.mode === duckMode()) return;
    applySettings(await window.duck.setSettings({ duckMode: b.dataset.mode }));
    addMessage('note', b.dataset.mode === 'ask' ? 'I will ask questions. Press Just tell me for an answer.' : 'I will give you answers straight away.');
  })
);

function composePrompt(text, giveAnswer) {
  let prompt = text.trim();
  if (attachments.some((a) => a.image)) prompt += '\n\n(Screenshot of my screen attached.)';
  for (const f of attachments.filter((a) => !a.image)) {
    prompt += `\n\nFile: ${f.name}\n\`\`\`\n${f.text}\n\`\`\``;
  }
  // The mode goes on every message: models follow a per-message instruction far
  // more reliably than the system prompt alone.
  const answer = giveAnswer || duckMode() === 'answer';
  prompt += answer ? `\n\n${ANSWER_TAG}` : `\n\n${ASK_TAG}`;
  return prompt.trim();
}

async function send(giveAnswer = false) {
  if (busy) return;
  let text = input.value;
  if (!text.trim() && !attachments.length && !giveAnswer) return;
  if (!text.trim() && giveAnswer) text = 'Please just tell me what you think is wrong.';
  if (!text.trim() && attachments.some((a) => a.image)) text = 'Have a look at my screen.';

  const mine = addMessage('you', text.trim());
  if (attachments.length) {
    const files = document.createElement('div');
    files.className = 'files';
    setLabel(files, 'paperclip', attachments.map((a) => a.name).join(', '));
    mine.append(files);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  const prompt = composePrompt(text, giveAnswer);
  const images = attachments.filter((a) => a.image).map((a) => a.image);
  input.value = '';
  attachments = [];
  renderAttachments();

  const id = nextId++;
  const el = addMessage('duck', '…');
  live.set(id, { el, text: '' });
  busy = true;
  setMood('thinking');
  window.duck.ask(id, prompt, images);
}

window.duck.onDelta(({ id, delta }) => {
  const m = live.get(id);
  if (!m) return;
  setMood('talking');
  m.text += delta;
  m.el.innerHTML = render(m.text);
  messagesEl.scrollTop = messagesEl.scrollHeight;
});

window.duck.onDone(({ id }) => {
  const m = live.get(id);
  if (m && !m.text) m.el.textContent = 'Quack?';
  live.delete(id);
  busy = false;
  setMood(null);
  if (!root.classList.contains('expanded')) say('I have a question for you');
});

window.duck.onError(({ id, message }) => {
  const m = live.get(id);
  if (m) m.el.remove();
  live.delete(id);
  addMessage('error', message);
  busy = false;
  setMood(null);
});

$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  send(false);
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send(false);
  }
  if (e.key === 'Escape') window.duck.setExpanded(false);
});
$('btn-answer').addEventListener('click', () => send(true));

async function newChat() {
  await window.duck.reset();
  messagesEl.innerHTML = '';
  attachments = [];
  renderAttachments();
  addMessage('duck', greeting());
}
$('btn-new').addEventListener('click', newChat);
window.duck.onNewChat(newChat);
$('btn-close').addEventListener('click', () => window.duck.setExpanded(false));

// ---------- dragging and clicking the duck ----------

const duckWrap = $('duck-wrap');
let drag = null;

duckWrap.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  duckWrap.setPointerCapture(e.pointerId);
  drag = { x: e.screenX, y: e.screenY, moved: 0 };
  duckWrap.style.cursor = 'grabbing';
});
duckWrap.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.screenX - drag.x;
  const dy = e.screenY - drag.y;
  if (dx || dy) {
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.screenX;
    drag.y = e.screenY;
    window.duck.moveBy(dx, dy);
  }
});
duckWrap.addEventListener('pointerup', () => {
  if (!drag) return;
  const wasClick = drag.moved < 5;
  drag = null;
  duckWrap.style.cursor = '';
  if (wasClick) window.duck.toggle();
});
duckWrap.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.duck.contextMenu();
});

window.duck.onExpanded(setExpandedClass);
window.duck.onSettings(applySettings);

// ---------- file drop ----------

function renderAttachments() {
  const box = $('attachments');
  box.innerHTML = '';
  for (const [i, f] of attachments.entries()) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.title = 'Click to remove';
    setLabel(chip, f.image ? 'image' : 'paperclip', f.name);
    chip.append(icon('xmark'));
    chip.onclick = () => {
      attachments.splice(i, 1);
      renderAttachments();
    };
    box.appendChild(chip);
  }
}

async function addFiles(fileList) {
  for (const file of fileList) {
    if (file.size > MAX_FILE_BYTES) {
      addMessage('error', `${file.name} is over 150 KB. Paste the relevant part instead.`);
      continue;
    }
    const text = await file.text();
    if (text.includes('\u0000')) {
      addMessage('error', `${file.name} looks like a binary file, so I skipped it.`);
      continue;
    }
    attachments.push({ name: file.name, text });
  }
  renderAttachments();
  if (attachments.length) say('Got it. Now explain it to me.');
}

document.addEventListener('dragover', (e) => {
  e.preventDefault();
  duckWrap.classList.add('dropping');
});
document.addEventListener('dragleave', () => duckWrap.classList.remove('dropping'));
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  duckWrap.classList.remove('dropping');
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  await window.duck.setExpanded(true);
  await addFiles(e.dataTransfer.files);
});

// ---------- screen ----------

async function lookAtScreen() {
  const btn = $('btn-look');
  btn.disabled = true;
  try {
    const image = await window.duck.captureScreen();
    const time = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    attachments.push({ name: `Screen ${time}`, image });
    renderAttachments();
    duck3d.lookAtYou();
    say('Got it. What should I look at?');
    input.focus();
  } catch (err) {
    addMessage('error', err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  } finally {
    btn.disabled = false;
  }
}

$('btn-look').addEventListener('click', lookAtScreen);
window.duck.onLook(lookAtScreen);

// ---------- voice ----------

const micBtn = $('btn-mic');
let recorder = null;
let chunks = [];

async function startRecording() {
  const allowed = await window.duck.requestMic();
  if (!allowed) {
    addMessage('error', 'Microphone access is off. Turn it on in System Settings > Privacy & Security > Microphone.');
    return;
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    setLabel(micBtn, 'spinner', 'Transcribing');
    micBtn.disabled = true;
    try {
      const blob = new Blob(chunks, { type: recorder.mimeType });
      const text = await transcribe(blob, settings.whisperModel, (status) => setLabel(micBtn, 'spinner', status));
      if (text) input.value = (input.value ? input.value.trimEnd() + ' ' : '') + text;
      input.focus();
    } catch (err) {
      addMessage('error', `Transcription failed: ${err.message}`);
    } finally {
      setLabel(micBtn, 'microphone', 'Talk');
      micBtn.disabled = false;
      micBtn.classList.remove('active');
      setMood(null);
      recorder = null;
    }
  };
  recorder.start();
  setLabel(micBtn, 'stop', 'Stop');
  micBtn.classList.add('active');
  setMood('listening');
}

micBtn.addEventListener('click', async () => {
  if (recorder && recorder.state === 'recording') recorder.stop();
  else {
    // The microphone can take a moment to start. A second click in that time would
    // start another recording, and the first would never be stopped.
    micBtn.disabled = true;
    try {
      await startRecording();
    } catch (err) {
      addMessage('error', `Could not start the microphone: ${err.message}`);
    } finally {
      micBtn.disabled = false;
    }
  }
});

// ---------- start ----------

applySettings(await window.duck.getSettings());
if (!settings.duckName) {
  // First launch: open straight onto the naming card.
  window.duck.setExpanded(true);
} else {
  addMessage('duck', greeting());
  say('Click me to chat', 3000);
}
// Warm the speech model in the background so the first "Talk" is quick.
setTimeout(() => preloadWhisper(settings.whisperModel).catch(() => {}), 4000);
