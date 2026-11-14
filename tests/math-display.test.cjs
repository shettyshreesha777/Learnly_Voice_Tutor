const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const katex = require('katex');
function load(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', source)(id => id === '@/lib/math-display' ? display : require(id), module, module.exports);
  return module.exports;
}
const display = load('lib/math-display.ts');
const { validateMathDisplay: validate, PLAIN_DISPLAY } = display;
const answer = 'Three quarters plus one half equals five quarters. Use a common denominator.';
const positive = { isMath: true, expressions: [{ source: 'Three quarters plus one half equals five quarters', latex: '\\frac{3}{4}+\\frac{1}{2}=\\frac{5}{4}' }] };
const { POST } = load('app/api/voice/math/route.ts');
function request(body, origin = 'http://localhost:3000') {
  const req = new Request('http://localhost:3000/api/voice/math', {
    method: 'POST', headers: { origin }, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  req.nextUrl = new URL(req.url);
  return req;
}
const turns = [{ role: 'user', text: 'What is three quarters plus one half?' }, { role: 'agent', text: answer }];

test('accepts exact math spans and renders an accessible fraction', () => {
  assert.deepEqual(validate(positive, answer), positive);
  const html = katex.renderToString(positive.expressions[0].latex, { trust: false, strict: 'error', maxExpand: 200, maxSize: 10 });
  assert.match(html, /<mfrac>/);
  assert.match(html, /katex-html/);
});
test('non-math classification never enables rendering even with expressions', () => {
  assert.deepEqual(validate({ ...positive, isMath: false }, answer), PLAIN_DISPLAY);
});
test('rejects invented answer text, overlaps, wrong order and unsafe commands', () => {
  for (const expressions of [
    [{ source: 'invented solution', latex: '42' }],
    [...positive.expressions, ...positive.expressions],
    [{ source: 'denominator', latex: 'd' }, { source: 'Three quarters', latex: '3/4' }],
    [{ source: 'Three quarters', latex: '\\href{https://example.com}{x}' }],
    [{ source: 'Three quarters', latex: '\\def\\x{\\x}\\x' }],
  ]) assert.deepEqual(validate({ isMath: true, expressions }, answer), PLAIN_DISPLAY);
});
test('rejects malformed or oversized formatter responses', () => {
  for (const value of [null, {}, { isMath: true, expressions: [null] }, { isMath: true, expressions: [{ source: 'Three quarters', latex: 'x'.repeat(1501) }] }]) {
    assert.deepEqual(validate(value, answer), PLAIN_DISPLAY);
  }
});
test('supports multilingual source text without rewriting surrounding explanation', () => {
  for (const source of ['तीन चौथाई', 'ಮೂರು ನಾಲ್ಕನೇ ಭಾಗ']) {
    assert.deepEqual(validate({ isMath: true, expressions: [{ source, latex: '\\frac{3}{4}' }] }, `Answer: ${source}.`), { isMath: true, expressions: [{ source, latex: '\\frac{3}{4}' }] });
  }
});
test('API validates, classifies, preserves context and falls back on errors', async t => {
  const oldKey = process.env.SARVAM_API_KEY;
  process.env.SARVAM_API_KEY = 'test-key';
  t.after(() => { if (oldKey === undefined) delete process.env.SARVAM_API_KEY; else process.env.SARVAM_API_KEY = oldKey; });
  let calls = 0;
  let nextResult = positive;
  let finish = 'stop';
  let status = 200;
  let throws = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.sarvam.ai/v1/chat/completions');
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'sarvam-105b');
    assert.equal(options.headers['api-subscription-key'], 'test-key');
    assert.deepEqual(JSON.parse(payload.messages[1].content).turns, turns);
    assert.match(payload.messages[0].content, /A switch to another topic resets the math context/);
    if (throws) throw new DOMException('timeout', 'TimeoutError');
    return Response.json({ choices: [{ finish_reason: finish, message: { content: JSON.stringify(nextResult) } }] }, { status });
  });
  let response = await POST(request({ turns }));
  assert.deepEqual(await response.json(), positive);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  nextResult = { isMath: false, expressions: [] };
  assert.deepEqual(await (await POST(request({ turns }))).json(), PLAIN_DISPLAY);
  nextResult = positive;
  finish = 'length';
  assert.deepEqual(await (await POST(request({ turns }))).json(), PLAIN_DISPLAY);
  finish = 'stop'; status = 403;
  assert.equal((await POST(request({ turns }))).status, 502);
  status = 200; throws = true;
  assert.deepEqual(await (await POST(request({ turns }))).json(), PLAIN_DISPLAY);
  const previousCalls = calls;
  assert.equal((await POST(request({ turns }, 'https://other.example'))).status, 403);
  assert.equal((await POST(request('invalid json'))).status, 400);
  assert.equal((await POST(request({ turns: [{ role: 'agent', text: 'Hello' }] }))).status, 400);
  assert.equal((await POST(request({ turns: [{ role: 'user', text: 'x'.repeat(4001) }, turns[1]] }))).status, 400);
  assert.equal((await POST(request('x'.repeat(24001)))).status, 413);
  delete process.env.SARVAM_API_KEY;
  assert.equal((await POST(request({ turns }))).status, 503);
  assert.equal(calls, previousCalls);
});