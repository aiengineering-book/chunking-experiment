# chunking-experiment

Does the chunking strategy change what a RAG system retrieves? This repo runs the four chunking strategies from Chapter 10 of *AI Engineering with TypeScript* on full research papers, and measures how much of the annotated evidence each one retrieves under the same context budget.

- **Corpus:** the [QASPER](https://allenai.org/data/qasper) dev set: 281 NLP papers (median 3,313 words), with questions that annotators wrote from the title and abstract only. Other annotators answered them from the full text and marked the evidence paragraphs.
- **Chunkers:** the book's code, copied unchanged into `src/chunkers/`, run with the book's defaults.
- **Embeddings:** `nomic-embed-text` through [Ollama](https://ollama.com), locally. No API cost.
- **Answering (optional):** any OpenAI-compatible chat API. The committed run used DeepSeek.

## Setup

```bash
npm install
mkdir -p data/download && cd data/download
curl -LO https://qasper-dataset.s3.us-west-2.amazonaws.com/qasper-train-dev-v0.3.tgz
tar xzf qasper-train-dev-v0.3.tgz && cd ../..
ollama pull nomic-embed-text
npm test
```

## Run

```bash
npm run retrieval                     # all strategies, budgets 2,000 and 5,000 chars; no LLM, no cost
npm run retrieval -- --papers 5       # quick check
npm run answer -- --budget 5000 --sample 100 --strategies fixed,recursive,semantic,hier-paragraph
```

`answer` needs `LLM_API_KEY` in `.env` (`LLM_BASE_URL` and `LLM_MODEL` default to DeepSeek and `deepseek-flash`). Embeddings and answers are cached (`cache/`, `results/answers/`), so a rerun pays only for what is missing.

## Method

**Retrieval happens within each question's own paper.** QASPER questions refer to "the paper" or "they", so a search across all papers would mostly test which paper a question belongs to.

**Every strategy gets the same budget.** Chunks are taken in order of similarity to the question until the budget (2,000 or 5,000 characters) is used up. The chunk that crosses the limit is cut to fit. Without a fixed budget, the strategy with the largest chunks wins by sending more of the paper. Overlap between retrieved chunks counts against the budget, as it does in a real prompt.

**Coverage** is the share of the evidence paragraphs' characters that ended up in the retrieved text. "Found" means at least 80% of the evidence was retrieved. Positions are compared with all whitespace removed, because the chunkers trim and re-join text differently.

**Questions:** 849 of the 1,005 dev questions. 60 had no answer at all, and 96 were answered only from a table or figure, which no text chunker can retrieve.

## Results

Retrieval (849 questions) is in `results/retrieval.json` and `results/span-check.json`.

Answering: 200 questions (a fixed sample spread evenly through the list), 5,000-char budget, `deepseek-flash`, temperature 0, scored with QASPER token F1 (best over annotators). 95% bootstrap intervals; differences are paired over the same questions.

| Strategy | Answer F1 | vs recursive | Evidence found in sample | "Unanswerable" replies |
|---|---|---|---|---|
| recursive | 0.379 [0.323, 0.434] | baseline | 86 / 200 | 53 |
| hier-paragraph | 0.406 [0.347, 0.465] | +0.027 [−0.023, 0.075] | 117 / 200 | 51 |
| semantic (0.7) | 0.406 [0.346, 0.463] | +0.027 [−0.022, 0.073] | 57 / 200 | 47 |
| hier-parent | 0.339 [0.283, 0.393] | −0.040 [−0.088, 0.004] | 100 / 200 | 66 |

None of the differences is significant at 200 questions. Full output: `results/answers.log`, `results/answers-5000-200.json`, per-question answers in `results/answers/`.

## The strategies

| Name | Book strategy | What is embedded | What the model gets |
|---|---|---|---|
| `fixed` | Fixed size, 1,000 chars, 200 overlap | The chunk | The chunk |
| `recursive` | Recursive, 1,000 chars, 200 overlap | The chunk | The chunk |
| `semantic` | Semantic, threshold 0.7, max 1,500 chars | The chunk | The chunk |
| `hier-paragraph` | Hierarchical, paragraph level | The paragraph | The paragraph |
| `hier-section` | Hierarchical, section level | The section | The section |
| `hier-parent` | Hierarchical, both levels | The paragraph | Its whole section |

## Notes on the book's chunkers

These are worked around here, not fixed, so the experiment runs the code as printed:

- `hierarchicalChunk` sets `startChar` to 0 for every chunk, and `recursiveChunk`'s offsets can point away from the chunk's text (`test/book-chunkers.test.ts`). The experiment never uses the offsets. It finds each chunk's text in the paper instead.
- `semanticChunk` splits sentences on `(?<=[.!?\n])\s*`, which also splits inside "3.5" or "e.g.", and re-joins with spaces, so some chunks read "3. 5". The run reports how many chunks are not verbatim in the paper.
- The book's default threshold of 0.7 was written with OpenAI's `text-embedding-3-small`. Similarity scales differ between models, and the chunk sizes it produces with `nomic-embed-text` are in the results.
- `semantic.ts` does not pass the book repository's own strict type check (`noUncheckedIndexedAccess`), so this repo turns that option off.

## Data licence

QASPER (Dasigi et al., 2021) is distributed under CC BY 4.0. It is downloaded by the setup step, not committed here.
