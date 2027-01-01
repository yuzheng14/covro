import { afterEach, expect, it, vi } from 'vitest';
import { api, workspaceReadTimeout } from '../../src/web/lib/api';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function transfer() {
  vi.useFakeTimers();
  const cancelled = vi.fn();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
    },
    cancel: cancelled,
  });
  const fetch = vi.fn(
    async () => new Response(body, { headers: { 'Content-Type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fetch);
  const caller = new AbortController();
  const result = api.threadSnapshot('a', caller.signal);
  return { caller, stream, result, cancelled, fetch };
}

it('finishes a 194 KB UTF-8 snapshot at 16 KiB/s without rereading or losing a split character', async () => {
  const { result, stream, fetch } = transfer();
  const snapshot = {
    data: { id: 'a', text: '回复'.repeat(32360) },
    cursor: { seq: 1, serverEpoch: 'epoch' },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  await vi.advanceTimersByTimeAsync(250);
  for (let start = 0; start < bytes.length; start += 1024) {
    await vi.advanceTimersByTimeAsync(62.5);
    stream.enqueue(bytes.subarray(start, start + 1024));
  }
  stream.close();
  await expect(result).resolves.toEqual(snapshot);
  expect(fetch).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['no data', 'stalled', 'trickle', 'cancelled'])(
  'bounds snapshot reads: %s',
  async (mode) => {
    const { caller, stream, result, cancelled, fetch } = transfer();
    const check = expect(result).rejects.toMatchObject({
      name: mode === 'cancelled' ? 'AbortError' : 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(0);
    if (mode === 'trickle') {
      for (let i = 0; i < 4; i++) {
        stream.enqueue(new Uint8Array([32]));
        await vi.advanceTimersByTimeAsync(8000);
        expect(cancelled).not.toHaveBeenCalled();
      }
      await vi.advanceTimersByTimeAsync(3000);
    } else if (mode === 'cancelled') {
      caller.abort();
    } else {
      if (mode === 'stalled') stream.enqueue(new Uint8Array([123]));
      await vi.advanceTimersByTimeAsync(workspaceReadTimeout - 1);
      stream.enqueue(new Uint8Array());
      expect(cancelled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
    }
    await check;
    expect(cancelled).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('does not refresh the idle deadline while waiting for headers', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, { signal }: RequestInit) =>
        new Promise((_, reject) => {
          signal!.addEventListener('abort', () => reject(signal!.reason));
        }),
    ),
  );
  const check = expect(api.threadSnapshot('a')).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.advanceTimersByTimeAsync(workspaceReadTimeout);
  await check;
  expect(vi.getTimerCount()).toBe(0);
});
