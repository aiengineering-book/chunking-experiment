import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';

// Local embeddings through Ollama (nomic-embed-text, 768 dimensions), with a
// disk cache so a rerun costs nothing. The book's Chapter 9 uses OpenAI's
// text-embedding-3-small; this module keeps the same `embedBatch` shape so the
// book's semantic chunker can import it unchanged.
//
// nomic-embed-text expects a task prefix. Documents (chunks and the sentences
// the semantic chunker compares) get "search_document: ", questions get
// "search_query: ".

const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://localhost:11434';
export const EMBED_MODEL = process.env.EMBED_MODEL ?? 'nomic-embed-text';
const BATCH_SIZE = 64;
const CACHE_DIR = process.env.CACHE_DIR ?? 'cache';

export interface EmbeddingResult {
  text: string;
  embedding: number[];
  tokens: number;
}

// ---- cache: one JSONL file of {k, v} lines, streamed in once ----
// The file outgrows Node's maximum string length, so it is read line by line,
// and vectors are held as Float32Array to halve the memory.
const cachePath = `${CACHE_DIR}/embeddings-${EMBED_MODEL.replace(/[^a-z0-9.-]/gi, '_')}.jsonl`;
const cache = new Map<string, number[]>();
let cacheLoaded: Promise<void> | null = null;
function loadCache(): Promise<void> {
  cacheLoaded ??= (async () => {
    mkdirSync(CACHE_DIR, { recursive: true });
    if (!existsSync(cachePath)) return;
    const lines = createInterface({ input: createReadStream(cachePath), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line) continue;
      const { k, v } = JSON.parse(line) as { k: string; v: number[] };
      cache.set(k, Float32Array.from(v) as unknown as number[]);
    }
  })();
  return cacheLoaded;
}
const keyOf = (input: string) => createHash('sha1').update(input).digest('hex');

/** Counts what had to be computed, as opposed to read from cache. */
export const embedStats = { computed: 0, cached: 0 };

async function embedRaw(inputs: string[]): Promise<number[][]> {
  await loadCache();
  const out: (number[] | undefined)[] = inputs.map((s) => cache.get(keyOf(s)));
  const missing = inputs.map((s, i) => (out[i] ? -1 : i)).filter((i) => i >= 0);
  embedStats.cached += inputs.length - missing.length;

  for (let b = 0; b < missing.length; b += BATCH_SIZE) {
    const idx = missing.slice(b, b + BATCH_SIZE);
    const res = await fetch(`${OLLAMA_URL}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // truncate: inputs longer than the model's context are cut, not rejected
      body: JSON.stringify({ model: EMBED_MODEL, input: idx.map((i) => inputs[i]), truncate: true }),
    });
    if (!res.ok) throw new Error(`Ollama embed failed: ${res.status} ${await res.text()}`);
    const { embeddings } = (await res.json()) as { embeddings: number[][] };
    const lines: string[] = [];
    idx.forEach((i, j) => {
      const v = embeddings[j]!.map((x) => Math.round(x * 1e6) / 1e6);
      out[i] = v;
      cache.set(keyOf(inputs[i]!), Float32Array.from(v) as unknown as number[]);
      lines.push(JSON.stringify({ k: keyOf(inputs[i]!), v }));
    });
    appendFileSync(cachePath, lines.join('\n') + '\n');
    embedStats.computed += idx.length;
  }
  return out as number[][];
}

/** Same signature as the book's embedBatch. Texts are treated as documents. */
export async function embedBatch(texts: string[]): Promise<EmbeddingResult[]> {
  const vectors = await embedRaw(texts.map((t) => `search_document: ${t}`));
  return texts.map((text, i) => ({ text, embedding: vectors[i]!, tokens: 0 }));
}

export async function embedDocuments(texts: string[]): Promise<number[][]> {
  return embedRaw(texts.map((t) => `search_document: ${t}`));
}

export async function embedQueries(texts: string[]): Promise<number[][]> {
  return embedRaw(texts.map((t) => `search_query: ${t}`));
}
