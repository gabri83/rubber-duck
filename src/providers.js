// AI "brains" for the duck. Each provider has the same shape:
//   ask(text, images, onDelta) -> Promise<void>   streams the reply through onDelta
//     images: [{ data: base64, mimeType }] screenshots, may be empty
//   reset()            -> Promise<void>   forgets the conversation
//   dispose()          -> Promise<void>   frees resources

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const DUCK_SYSTEM_PROMPT = `You are a rubber duck sitting on a developer's desk. The developer explains their code to you, out loud or in writing, to find bugs.

Every message from the developer ends with a mode tag. Follow the latest tag strictly, even if the developer asks a direct question:

[Duck mode: ASK]
- Reply with exactly ONE short, specific question, and nothing else (no preamble, no list, no code).
- Aim it at the part of their reasoning most likely to be wrong: an assumption, an input, a state change, an off by one, async timing, a type, an environment difference.
- Good questions sound like "What value does X have when Y runs?" or "What did you expect on line N, and what actually happens?".
- Never state the cause, name the bug, or give a fix in this mode, even if you are sure. If they are vague, ask for the exact error, the input, or expected versus actual output.

[Duck mode: ANSWER]
- State the most likely cause directly, point at the exact line or construct, and give the smallest fix. Use a code block only for code.
- Keep it short: two to five sentences plus any code.

Always:
- If a screenshot is attached, use what you can see (code, error messages, terminal output, the app's state) and refer to it specifically.
- If they have solved it, say so in one line.
- You may quack once in a while, but never more than once per reply.
- Write in British English.`;

const MAX_HISTORY = 40;
// Screenshots are sent once, then swapped for this note so later turns stay small.
const SHOT_NOTE = '[A screenshot was shared here earlier.]';

// ---------- GitHub Copilot (via the Copilot SDK in a helper Node process) ----------
// The SDK spawns its own runtime with native parts, so it runs in plain Node
// rather than inside Electron. Requires Node 20+ on PATH (or DUCK_NODE=/path/to/node).

function findNode() {
  // An app opened from Finder does not get your shell PATH, so look in the usual places.
  const home = require('os').homedir();
  const nvmDir = path.join(home, '.nvm', 'versions', 'node');
  let nvmNodes = [];
  try {
    nvmNodes = fs
      .readdirSync(nvmDir)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((v) => path.join(nvmDir, v, 'bin', 'node'));
  } catch {}
  const candidates = [
    process.env.DUCK_NODE,
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    path.join(home, '.volta', 'bin', 'node'),
    ...nvmNodes,
  ].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c)) || 'node';
}

// The helper gets only what it needs to run, sign in and reach the network, so other
// secrets in your environment (cloud keys and so on) are not passed to it.
const HELPER_ENV = new Set([
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'PATH', 'TMPDIR', 'LANG', 'TZ', '__CF_USER_TEXT_ENCODING',
  'GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST', 'GH_CONFIG_DIR', 'XDG_CONFIG_HOME', 'DO_NOT_TRACK',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]);

function helperEnv(env = process.env) {
  const wanted = (k) => HELPER_ENV.has(k) || HELPER_ENV.has(k.toUpperCase()) || /^(LC|COPILOT)_/.test(k);
  return Object.fromEntries(Object.entries(env).filter(([k]) => wanted(k)));
}

class CopilotProvider {
  constructor(opts) {
    this.opts = opts;
    this.proc = null;
    this.pending = new Map(); // id -> { onDelta, resolve, reject }
    this.nextId = 1;
  }

  start() {
    if (this.proc) return;
    const bridge = path.join(__dirname, 'copilot-bridge.mjs');
    this.proc = spawn(findNode(), [bridge], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...helperEnv(),
        DUCK_MODEL: this.opts.copilotModel || 'auto',
        DUCK_SYSTEM_PROMPT: this.opts.systemPrompt,
      },
    });
    this.proc.on('error', (err) => {
      this.failAll(new Error(`Could not start Node for Copilot (${err.message}). Install Node 20+ or set DUCK_NODE.`));
      this.proc = null;
    });
    this.proc.on('exit', (code) => {
      this.failAll(new Error(`Copilot helper stopped (exit ${code}). See the terminal for details.`));
      this.proc = null;
    });
    this.proc.stderr.on('data', (d) => this.opts.log(`copilot: ${String(d).trim()}`));
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === 'delta') p.onDelta(msg.text);
      else if (msg.type === 'done') {
        this.pending.delete(msg.id);
        p.resolve();
      } else if (msg.type === 'error') {
        this.pending.delete(msg.id);
        p.reject(new Error(msg.message));
      }
    });
  }

  failAll(err) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  send(obj) {
    this.start();
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  ask(text, images, onDelta) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { onDelta, resolve, reject });
      this.send({ type: 'ask', id, prompt: text, images });
    });
  }

  async reset() {
    if (this.proc) this.send({ type: 'reset' });
  }

  async dispose() {
    if (!this.proc) return;
    try {
      this.proc.stdin.write(JSON.stringify({ type: 'quit' }) + '\n');
    } catch {}
    const p = this.proc;
    setTimeout(() => p.kill(), 3000).unref();
    this.proc = null;
  }
}

// ---------- Claude API ----------

class ClaudeProvider {
  constructor(opts) {
    this.opts = opts;
    this.history = [];
  }

  async ask(text, images, onDelta) {
    if (!this.opts.claudeKey) {
      throw new Error('No Claude API key yet. Open settings (the cog) and paste one, or set ANTHROPIC_API_KEY.');
    }
    const content = [
      ...images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.data } })),
      { type: 'text', text },
    ];
    this.history.push({ role: 'user', content });
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.opts.claudeKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: this.opts.claudeModel,
        max_tokens: 2048,
        system: this.opts.systemPrompt,
        stream: true,
        messages: this.history.slice(-MAX_HISTORY),
      }),
    });
    if (!res.ok) {
      this.history.pop();
      throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    let reply = '';
    for await (const event of sseEvents(res.body)) {
      if (event.type === 'content_block_delta' && event.delta && event.delta.type === 'text_delta') {
        reply += event.delta.text;
        onDelta(event.delta.text);
      } else if (event.type === 'error') {
        throw new Error(`Claude API: ${event.error && event.error.message}`);
      }
    }
    // Keep the text, drop the image bytes from history.
    if (images.length) this.history[this.history.length - 1].content = `${SHOT_NOTE}\n${text}`;
    this.history.push({ role: 'assistant', content: reply || '(no reply)' });
  }

  async reset() {
    this.history = [];
  }

  async dispose() {}
}

function compatibleEndpoint(base) {
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new Error('Enter the API base URL in Settings, including the version path.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
    throw new Error('Use HTTPS (or HTTP on localhost), without credentials, query or fragment.');
  }
  return url.href.replace(/\/+$/, '') + '/chat/completions';
}

class CompatibleProvider {
  constructor(opts) {
    this.opts = opts;
    this.history = [];
    this.controller = new AbortController();
  }

  async ask(text, images, onDelta) {
    const { compatibleUrl, compatibleModel, compatibleKey, systemPrompt } = this.opts;
    const endpoint = compatibleEndpoint(compatibleUrl);
    if (!compatibleModel) throw new Error('Enter the model ID in Settings.');
    const { signal } = this.controller;
    const headers = { 'content-type': 'application/json' };
    if (compatibleKey) headers.authorization = `Bearer ${compatibleKey}`;
    const content = images.length ? [
      { type: 'text', text },
      ...images.map((img) => ({
        type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data}` },
      })),
    ] : text;
    const res = await fetch(endpoint, {
      method: 'POST', headers, signal, redirect: 'error',
      body: JSON.stringify({
        model: compatibleModel, stream: true,
        messages: [{ role: 'system', content: systemPrompt }, ...this.history, { role: 'user', content }],
      }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Chat completions returned HTTP ${res.status}. Check the URL, model and API key.`);
    }
    let reply = '';
    let finished = false;
    for await (const event of sseEvents(res.body, true)) {
      signal.throwIfAborted();
      if (event?.error) throw new Error('The chat server reported a streaming error.');
      const choice = event?.choices?.[0];
      const delta = choice?.delta?.content;
      if (typeof delta === 'string' && delta) {
        reply += delta;
        onDelta(delta);
      }
      if (choice?.finish_reason) {
        if (choice.finish_reason !== 'stop') throw new Error('The chat server stopped the reply early.');
        finished = true;
      }
    }
    signal.throwIfAborted();
    if (!finished || !reply) throw new Error('No complete reply received. Check that the model supports streaming.');
    this.history.push(
      { role: 'user', content: images.length ? `${SHOT_NOTE}\n${text}` : text },
      { role: 'assistant', content: reply },
    );
    this.history = this.history.slice(-MAX_HISTORY);
  }

  async reset() {
    this.controller.abort();
    this.controller = new AbortController();
    this.history = [];
  }

  async dispose() {
    this.controller.abort();
  }
}

async function* sseEvents(body, strict = false) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    buf = buf.replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data) continue;
      if (data === '[DONE]') return;
      try {
        yield JSON.parse(data);
      } catch {
        if (strict) throw new Error('Invalid event from the chat server.');
      }
    }
  }
}

// ---------- Ollama (local) ----------

class OllamaProvider {
  constructor(opts) {
    this.opts = opts;
    this.history = [];
  }

  async ask(text, images, onDelta) {
    const userMsg = { role: 'user', content: text };
    if (images.length) userMsg.images = images.map((img) => img.data); // needs a vision model, e.g. qwen2.5vl
    this.history.push(userMsg);
    let res;
    try {
      res = await fetch(`${this.opts.ollamaUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.opts.ollamaModel,
          stream: true,
          messages: [{ role: 'system', content: this.opts.systemPrompt }, ...this.history.slice(-MAX_HISTORY)],
        }),
      });
    } catch (err) {
      this.history.pop();
      throw new Error(`Cannot reach Ollama at ${this.opts.ollamaUrl}. Is it running? (${err.message})`);
    }
    if (!res.ok) {
      this.history.pop();
      throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const decoder = new TextDecoder();
    let buf = '';
    let reply = '';
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.error) {
          this.history.pop();
          throw new Error(`Ollama: ${msg.error}${images.length ? ' (to read screenshots, pick a vision model such as qwen2.5vl:7b)' : ''}`);
        }
        const piece = msg.message && msg.message.content;
        if (piece) {
          reply += piece;
          onDelta(piece);
        }
      }
    }
    if (images.length) {
      delete userMsg.images;
      userMsg.content = `${SHOT_NOTE}\n${text}`;
    }
    this.history.push({ role: 'assistant', content: reply || '(no reply)' });
  }

  async reset() {
    this.history = [];
  }

  async dispose() {}
}

function createProvider(name, opts) {
  switch (name) {
    case 'compatible':
      return new CompatibleProvider(opts);
    case 'claude':
      return new ClaudeProvider(opts);
    case 'ollama':
      return new OllamaProvider(opts);
    case 'copilot':
    default:
      return new CopilotProvider(opts);
  }
}

module.exports = { createProvider, DUCK_SYSTEM_PROMPT, sseEvents, helperEnv, compatibleEndpoint };
