import assert from 'node:assert/strict';
import test from 'node:test';
import { watchForUpdates } from './updates.mjs';

const settle = () => new Promise(resolve => setImmediate(resolve));
const manifest = version => ({ ok: true, json: async () => ({ version }) });

function mockBrowser(context, fetch) {
  const document = new EventTarget();
  document.visibilityState = 'visible';

  const originalDocument = globalThis.document;
  globalThis.document = document;
  context.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });

  let poll;
  const clearInterval = context.mock.method(globalThis, 'clearInterval', () => {});
  context.mock.method(globalThis, 'setInterval', (callback, delay) => {
    assert.equal(delay, 60_000);
    poll = callback;
    return 1;
  });
  context.mock.method(globalThis, 'fetch', fetch);

  return {
    poll: () => poll(),
    setVisibility(state) {
      document.visibilityState = state;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    clearInterval,
  };
}

test('uses a fresh same-folder manifest and ignores older, equal, and non-numeric versions', async context => {
  const versions = [6, 7, '8', 8];
  const browser = mockBrowser(context, async (url, options) => {
    assert.deepEqual(url, new URL('./version.json?t=' + url.searchParams.get('t'), import.meta.url));
    assert.match(url.searchParams.get('t'), /^\d+$/);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'omit');
    return manifest(versions.shift());
  });
  const found = [];
  const stop = watchForUpdates({ version: 7, onUpdate: version => found.push(version) });
  context.after(stop);

  await settle();
  for (let check = 0; check < 3; check += 1) {
    assert.deepEqual(found, []);
    browser.poll();
    await settle();
  }
  assert.deepEqual(found, [8]);
  assert.equal(browser.clearInterval.mock.callCount(), 1);
  browser.poll();
  browser.setVisibility('visible');
  await settle();
  assert.deepEqual(found, [8]);
});

test('checks on load and on returning to the tab without polling hidden tabs or overlapping requests', async context => {
  let requests = 0;
  let finishRequest;
  const browser = mockBrowser(context, () => {
    requests += 1;
    return new Promise(resolve => { finishRequest = resolve; });
  });
  const found = [];
  const stop = watchForUpdates({ version: 7, onUpdate: version => found.push(version) });
  context.after(stop);

  assert.equal(requests, 1);
  browser.setVisibility('hidden');
  browser.poll();
  browser.setVisibility('visible');
  browser.poll();
  assert.equal(requests, 1);

  finishRequest(manifest(7));
  await settle();
  browser.setVisibility('hidden');
  browser.poll();
  assert.equal(requests, 1);
  browser.setVisibility('visible');
  assert.equal(requests, 2);

  finishRequest(manifest(9));
  await settle();
  assert.deepEqual(found, [9]);
});

test('treats network and HTTP errors as temporary', async context => {
  let requests = 0;
  const browser = mockBrowser(context, async () => {
    requests += 1;
    if (requests === 1) throw new TypeError('Offline');
    if (requests === 2) return { ok: false };
    return manifest(8);
  });
  const found = [];
  const stop = watchForUpdates({ version: 7, onUpdate: version => found.push(version) });
  context.after(stop);

  await settle();
  browser.poll();
  await settle();
  assert.deepEqual(found, []);
  browser.poll();
  await settle();
  assert.deepEqual(found, [8]);
});
