import { afterEach, expect, it, vi } from 'vitest';
import { TwitterHandler } from '../src/ingestion/sources/twitter.js';
import { TwitterCache } from '../src/ingestion/sources/twitter-cache.js';

vi.mock('../src/ingestion/sources/twitter-cache.js', () => ({
  TwitterCache: class {
    getUserId() { return undefined; }
    setUserId() {}
  }
}));

const source = { name: 'Demo', category: 'Tech', type: 'x_scraper' as const, enabled: true, username: 'demo' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('resolves an uncached handle, paces the timeline read and keeps only fresh originals', async () => {
  vi.useFakeTimers();
  vi.stubEnv('X_TIMELINE_PROVIDER', 'blipbird');
  vi.stubEnv('BLIPBIRD_API_KEY', 'new');
  vi.stubEnv('TWITTER_API_IO_KEY', 'old');
  const post = { id: '2', text: 'An update from the demo account', createdAt: '2026-05-11T10:00:00Z' };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { id: '42' } }))
    .mockResolvedValueOnce(Response.json({ data: { tweets: [
      post, { ...post, id: '1', createdAt: '2026-05-09T10:00:00Z' }, { ...post, text: 'RT @demo example' }
    ] } }));
  vi.stubGlobal('fetch', fetch);
  const pending = new TwitterHandler().fetch(source, new Date('2026-05-10T00:00:00Z'));
  await vi.advanceTimersByTimeAsync(5999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toMatchObject([{ id: '2', url: 'https://x.com/demo/status/2' }]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://api.blipbird.com/twitter/user/info?userName=demo',
    'https://api.blipbird.com/twitter/user/last_tweets?userId=42'
  ]);
  for (const [, options] of fetch.mock.calls) {
    expect(options.redirect).toBe('error');
    expect(options.headers['X-API-Key']).toBe('new');
  }
});

it('defers missing credentials until fetch and never reuses the old key', async () => {
  vi.stubEnv('X_TIMELINE_PROVIDER', 'blipbird');
  vi.stubEnv('BLIPBIRD_API_KEY', '');
  vi.stubEnv('TWITTER_API_IO_KEY', 'old');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(new TwitterHandler().fetch(source)).rejects.toThrow('BLIPBIRD_API_KEY');
  expect(fetch).not.toHaveBeenCalled();
});

it('propagates a cached timeline failure for Nitter without switching hosts', async () => {
  vi.stubEnv('X_TIMELINE_PROVIDER', 'twitterapi');
  vi.stubEnv('TWITTER_API_IO_KEY', 'old');
  vi.stubEnv('BLIPBIRD_API_KEY', 'unused');
  vi.spyOn(TwitterCache.prototype, 'getUserId').mockReturnValue('42');
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 410 }));
  vi.stubGlobal('fetch', fetch);
  await expect(new TwitterHandler().fetch(source)).rejects.toThrow('410');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe('https://api.twitterapi.io/twitter/user/last_tweets?userId=42');
});
