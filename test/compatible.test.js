const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createProvider } = require('../src/providers');

const options = { compatibleUrl: 'http://localhost:1234/v1/', compatibleModel: 'local', systemPrompt: 'Ask one question.' };
const stop = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\n';
const part = 'data: {"choices":[{"delta":{"content":"你好🦆"}}]}\r\n\r\n';
const complete = part + stop + 'data: [DONE]\r\n\r\n';

test('streams split UTF-8 and CRLF, keeping text but dropping screenshot bytes', async (t) => {
  const brain = createProvider('compatible', options);
  const requests = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    assert.equal(url, 'http://localhost:1234/v1/chat/completions');
    assert.equal(init.headers.authorization, undefined);
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    assert.equal(body.stream, true);
    assert.equal(body.model, 'local');
    requests.push(body.messages);
    return new Response(new ReadableStream({
      start(controller) {
        for (const byte of Buffer.from(part + complete)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }));
  });
  const reply = [];
  await brain.ask('Why?', [{ mimeType: 'image/png', data: 'YWJj' }], (s) => reply.push(s));
  assert.deepEqual(reply, ['你好🦆', '你好🦆']);
  assert.deepEqual(requests[0], [
    { role: 'system', content: options.systemPrompt },
    { role: 'user', content: [
      { type: 'text', text: 'Why?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,YWJj' } },
    ] },
  ]);
  await brain.ask('Next', [], () => {});
  assert.equal(requests[1].length, 4);
  assert.match(requests[1][1].content, /Why\?$/);
  assert.doesNotMatch(JSON.stringify(requests[1]), /YWJj/);
  assert.deepEqual(requests[1][2], { role: 'assistant', content: '你好🦆你好🦆' });
  await brain.reset();
  await brain.ask('Fresh', [], () => {});
  assert.equal(requests[2].length, 2);
});

test('refuses invalid settings before sending a request', async (t) => {
  const fetch = t.mock.method(global, 'fetch', async () => new Response(complete));
  for (const compatibleUrl of ['', 'http://example.org', 'https://user@localhost', 'https://example.org/?x=1']) {
    const brain = createProvider('compatible', { ...options, compatibleUrl });
    await assert.rejects(brain.ask('Hi', [], () => {}), /HTTPS|base URL/);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('never retries, echoes server errors or saves incomplete turns', async (t) => {
  const brain = createProvider('compatible', { ...options, compatibleKey: 'example' });
  const responses = [new Response('private', { status: 429 }), new Response(part),
    new Response('data: {"error":{"message":"private"}}\n\n'), new Response('data: bad\n\n' + complete)];
  const fetch = t.mock.method(global, 'fetch', async (_, init) => {
    assert.equal(init.headers.authorization, 'Bearer example');
    assert.equal(JSON.parse(init.body).messages.length, 2);
    return responses.shift();
  });
  for (const reason of [/HTTP 429/, /complete reply/, /streaming error/, /Invalid event/]) {
    await assert.rejects(brain.ask('Hi', [], () => {}), (err) => {
      assert.match(err.message, reason);
      assert.doesNotMatch(err.message, /private/);
      return true;
    });
  }
  assert.equal(fetch.mock.callCount(), 4);
});

test('reset and disposal cancel in-flight requests', async (t) => {
  const brain = createProvider('compatible', options);
  t.mock.method(global, 'fetch', (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  for (const action of ['reset', 'dispose']) {
    const pending = brain.ask('Hi', [], () => {});
    await brain[action]();
    await assert.rejects(pending, { name: 'AbortError' });
  }
});
