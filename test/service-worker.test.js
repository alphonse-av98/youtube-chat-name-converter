'use strict';

const assert = require('assert').strict;
const sw = require('../src/background/service-worker');
const { MESSAGES } = require('../src/shared/constants');

test('service-worker: fetchChannelName fetches and extracts channel name', async () => {
  const name = await sw.fetchChannelName('@StudioViewer', {
    timeoutMs: 0,
    fetchImpl: async (url) => {
      assert.equal(url, 'https://www.youtube.com/@StudioViewer');
      return { ok: true, text: async () => '<title>スタジオ視聴者 - YouTube</title>' };
    },
  });
  assert.equal(name, 'スタジオ視聴者');
});

test('service-worker: resolveVideoOwnerHandle resolves public stream via oEmbed', async () => {
  const handle = await sw.resolveVideoOwnerHandle('dQw4w9WgXcQ', {
    timeoutMs: 0,
    fetchImpl: async (url) => {
      assert.ok(url.includes('/oembed?'));
      return {
        ok: true,
        json: async () => ({ author_url: 'https://www.youtube.com/@StreamerHandle' }),
      };
    },
  });
  assert.equal(handle, '@StreamerHandle');
});

test('service-worker: resolveVideoOwnerHandle falls back to watch HTML for unlisted/private streams', async () => {
  const calls = [];
  const handle = await sw.resolveVideoOwnerHandle('abcDEF_1234', {
    timeoutMs: 0,
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.includes('/oembed?')) {
        return { ok: false, status: 401 };
      }
      return {
        ok: true,
        text: async () =>
          '<html><script>var d={"ownerProfileUrl":"http://www.youtube.com/@%E9%85%8D%E4%BF%A1%E8%80%85"};</script></html>',
      };
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(handle, '@配信者');
});

test('service-worker: resolveVideoOwnerHandle rejects invalid video IDs without fetching', async () => {
  let called = false;
  const handle = await sw.resolveVideoOwnerHandle('../evil', {
    timeoutMs: 0,
    fetchImpl: async () => {
      called = true;
      return { ok: true };
    },
  });
  assert.equal(handle, null);
  assert.equal(called, false);
});

test('service-worker: handleRuntimeMessage responds asynchronously to supported messages', async () => {
  const response = await new Promise((resolve) => {
    const keepChannelOpen = sw.handleRuntimeMessage(
      { type: MESSAGES.FETCH_CHANNEL_NAME, handle: '@alpha' },
      resolve,
      {
        timeoutMs: 0,
        fetchImpl: async () => ({
          ok: true,
          text: async () => '<title>Alpha Channel - YouTube</title>',
        }),
      }
    );
    assert.equal(keepChannelOpen, true);
  });

  assert.deepEqual(response, { channelName: 'Alpha Channel' });
  assert.equal(sw.handleRuntimeMessage({ type: 'UNKNOWN' }, () => {}), false);
});
