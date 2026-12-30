import { localImageType, SVG_TYPE } from '../../shared/images';
import { readImage } from './image-paste';
import { message } from '../i18n/messages';
import { fetchLocalImage } from './local-images';
import { readableError } from './utils';

export const LOCAL_IMAGE_FRESH_MS = 30_000;
const MAX_IDLE_IMAGES = 32;
const MAX_IDLE_BYTES = 64 * 1024 * 1024;

export type ImageState = { src?: string; etag?: string; error?: string };
export const emptyImageState: ImageState = {};
type PendingImage = { controller: AbortController; promise: Promise<void> };
type Entry = {
  state: ImageState;
  checkedAt: number;
  bytes: number;
  listeners: Set<() => void>;
  pending?: PendingImage;
};

/** In-memory only. A conversation switch closes the viewer but keeps the
 * reader's choices. All threads share a single idle byte and entry budget. */
export class ImageMemory {
  readonly entries = new Map<string, Entry>();
  readonly revealed = new Set<string>();

  clear() {
    this.revealed.clear();
    const entries = [...this.entries.values()];
    this.entries.clear();
    for (const entry of entries) {
      entry.pending?.controller.abort();
      release(entry.state.src);
      entry.state = emptyImageState;
      for (const listener of entry.listeners) listener();
    }
  }
}

function release(src?: string) {
  if (src?.startsWith('blob:')) URL.revokeObjectURL(src);
}

export class LocalImageCache {
  constructor(
    private readonly threadId: string,
    private readonly memory = new ImageMemory(),
  ) {}

  private get entries() {
    return this.memory.entries;
  }

  private key(path: string) {
    return JSON.stringify([this.threadId, path]);
  }

  wasRevealed(id: string) {
    return this.memory.revealed.has(this.key(id));
  }

  reveal(id: string) {
    this.memory.revealed.add(this.key(id));
  }

  attachment(id: string) {
    return this.entries.get(JSON.stringify([this.threadId, 'attachment', id]))?.state.src;
  }

  saveAttachment(id: string, data: string) {
    const entry = this.entry(JSON.stringify([this.threadId, 'attachment', id]));
    entry.state = { src: data };
    entry.bytes = data.length;
    this.trim();
  }

  snapshot(path: string): ImageState {
    return this.entries.get(this.key(path))?.state ?? emptyImageState;
  }

  subscribe(path: string, listener: () => void) {
    const entry = this.entry(this.key(path));
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      this.trim();
    };
  }

  load(path: string, force = false): Promise<void> {
    const entry = this.entry(this.key(path));
    if (entry.pending) return entry.pending.promise;
    if (!force && entry.state.src && Date.now() - entry.checkedAt < LOCAL_IMAGE_FRESH_MS)
      return Promise.resolve();

    // Keep the last successful image visible while revalidating it in the background.
    if (entry.state.error) this.publish(entry, emptyImageState);
    const controller = new AbortController();
    const pending: PendingImage = { controller, promise: Promise.resolve() };
    entry.pending = pending;
    const current = () => this.entries.get(this.key(path)) === entry && entry.pending === pending;
    const timeout = setTimeout(
      () => controller.abort(new Error(message('preview:image_loading_timed_out_please_retry'))),
      35_000,
    );
    pending.promise = fetchLocalImage(this.threadId, path, controller.signal)
      .then(async (blob) => {
        // SVG must stay in an <img> with an opaque-origin URL. A blob: URL can
        // otherwise be opened as an active document with the application's origin.
        const svg = localImageType(path) === SVG_TYPE ? await readImage(blob) : undefined;
        if (!current() || controller.signal.aborted) return;
        const previous = entry.state.src;
        entry.bytes = svg?.length ?? blob.size;
        entry.checkedAt = Date.now();
        this.publish(entry, { src: svg ?? URL.createObjectURL(blob), etag: blob.etag });
        release(previous);
      })
      .catch((error: unknown) => {
        if (current()) this.reject(entry, readableError(error));
      })
      .finally(() => {
        clearTimeout(timeout);
        if (current()) {
          entry.pending = undefined;
          this.trim();
        }
      });
    return pending.promise;
  }

  fail(path: string, src: string | undefined, error: string) {
    const entry = this.entries.get(this.key(path));
    // An old <img> can report a decoding failure after a replacement has arrived.
    if (entry && entry.state.src === src) this.reject(entry, error);
  }

  clear() {
    this.memory.clear();
  }

  private entry(key: string): Entry {
    const entry = this.entries.get(key) ?? {
      state: emptyImageState,
      checkedAt: 0,
      bytes: 0,
      listeners: new Set(),
    };
    // Map insertion order supplies LRU order without retaining another index.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  private publish(entry: Entry, state: ImageState) {
    entry.state = state;
    for (const listener of entry.listeners) listener();
  }

  private reject(entry: Entry, error: string) {
    const previous = entry.state.src;
    entry.bytes = 0;
    entry.checkedAt = 0;
    this.publish(entry, { error });
    release(previous);
  }

  private trim() {
    // Mounted thumbnails and open dialogs pin their URLs. Bound only retained,
    // unused images; evicting a mounted image would break its current preview.
    const idle = [...this.entries].filter(([, entry]) => entry.listeners.size === 0);
    let count = idle.length;
    let bytes = idle.reduce((sum, [, entry]) => sum + entry.bytes, 0);
    for (const [path, entry] of idle) {
      if (count <= MAX_IDLE_IMAGES && bytes <= MAX_IDLE_BYTES) break;
      this.entries.delete(path);
      entry.pending?.controller.abort();
      release(entry.state.src);
      count--;
      bytes -= entry.bytes;
    }
  }
}
