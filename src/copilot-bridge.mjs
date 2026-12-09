// Helper process: talks to GitHub Copilot through the Copilot SDK.
// Protocol: one JSON object per line on stdin and stdout.
//   in:  {type:"ask", id, prompt, images?:[{data,mimeType}]} | {type:"reset"} | {type:"quit"}
//   out: {type:"delta", id, text} | {type:"done", id} | {type:"error", id, message}
// Logs go to stderr.

import os from 'node:os';
import readline from 'node:readline';
import { CopilotClient } from '@github/copilot-sdk';

const MODEL = process.env.DUCK_MODEL || 'auto';
const SYSTEM_PROMPT = process.env.DUCK_SYSTEM_PROMPT || 'You are a helpful rubber duck.';

const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const log = (...a) => console.error(...a);

let client = null;
let session = null;
let queue = Promise.resolve(); // one question at a time

async function getSession() {
  if (!client) {
    // Run outside any repo so no project instructions leak into the duck.
    client = new CopilotClient({ workingDirectory: os.tmpdir() });
    await client.start();
  }
  if (!session) {
    session = await client.createSession({
      clientName: 'rubber-duck',
      model: MODEL,
      streaming: true,
      // The duck only talks. No shell, no file edits, no tools at all.
      availableTools: [],
      systemMessage: { mode: 'replace', content: SYSTEM_PROMPT },
      onPermissionRequest: () => ({
        kind: 'denied-interactively-by-user',
        feedback: 'The rubber duck cannot use tools.',
      }),
    });
  }
  return session;
}

async function handleAsk({ id, prompt, images = [] }) {
  let unsubscribe = () => {};
  try {
    const s = await getSession();
    unsubscribe = s.on('assistant.message_delta', (event) => {
      if (event.agentId) return; // ignore sub agents
      const text = event.data && event.data.deltaContent;
      if (text) out({ type: 'delta', id, text });
    });
    const attachments = images.map((img, i) => ({
      type: 'blob',
      data: img.data,
      mimeType: img.mimeType,
      displayName: `screenshot-${i + 1}.jpg`,
    }));
    await s.sendAndWait(attachments.length ? { prompt, attachments } : { prompt }, 5 * 60 * 1000);
    out({ type: 'done', id });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    const hint = /auth|login|token|401|403/i.test(message)
      ? ' Sign in once with: npx @github/copilot then /login (or set GH_TOKEN).'
      : '';
    out({ type: 'error', id, message: `Copilot: ${message}.${hint}` });
  } finally {
    unsubscribe();
  }
}

async function handleReset() {
  if (session) {
    await session.disconnect().catch(() => {});
    session = null;
  }
}

async function quit() {
  await handleReset();
  if (client) await client.stop().catch(() => {});
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.type === 'ask') queue = queue.then(() => handleAsk(msg));
  else if (msg.type === 'reset') queue = queue.then(handleReset);
  else if (msg.type === 'quit') queue = queue.then(quit);
});
rl.on('close', () => quit());

log(`copilot bridge ready (model: ${MODEL})`);
