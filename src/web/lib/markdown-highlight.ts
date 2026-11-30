import HighlightWorker from './markdown-highlight.worker?worker';
import type { CodeLanguage } from './markdown-highlight-languages';

export type HighlightToken = {
  start: number;
  end: number;
  light: string;
  dark: string;
};

export type HighlightRequest = { id: number; source: string; language: CodeLanguage };
export type HighlightResult = { id: number; tokens?: HighlightToken[] };

export const MAX_HIGHLIGHT_LENGTH = 20_000;
const HIGHLIGHT_TIMEOUT = 5_000;
const pending = new Map<number, (tokens?: HighlightToken[]) => void>();
let worker: Worker | undefined;
let nextId = 0;

function stop(client: Worker) {
  if (client !== worker) return;
  worker = undefined;
  client.terminate();
  for (const settle of pending.values()) settle();
}

function getWorker() {
  if (worker) return worker;
  const client = new HighlightWorker();
  client.onmessage = ({ data }: MessageEvent<HighlightResult>) => {
    pending.get(data.id)?.(data.tokens);
  };
  client.onerror = client.onmessageerror = () => stop(client);
  worker = client;
  return client;
}

export async function highlightCode(
  source: string,
  language: CodeLanguage,
): Promise<HighlightToken[] | undefined> {
  try {
    const client = getWorker();
    const id = nextId++;
    return await new Promise((resolve) => {
      const timeout = setTimeout(() => stop(client), HIGHLIGHT_TIMEOUT);
      pending.set(id, (tokens) => {
        clearTimeout(timeout);
        pending.delete(id);
        resolve(tokens);
      });
      try {
        client.postMessage({ id, source, language } satisfies HighlightRequest);
      } catch {
        stop(client);
      }
    });
  } catch {
    // Workers may be unavailable in some browsers or deployment configurations.
    return undefined;
  }
}
