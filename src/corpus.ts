import { readFileSync } from 'node:fs';

// QASPER (Dasigi et al., 2021, CC BY 4.0): NLP papers with questions written
// from the title and abstract only, answered from the full text by other
// annotators, who also marked the evidence paragraphs.
//
// Each paper becomes one Markdown document, because that is what the book's
// hierarchical chunker expects:
//
//   # Title
//   ## Abstract
//   ## Section            ("Approach")
//   ### Subsection        ("Approach ::: Transfer Protocol", and deeper)
//
// Paragraphs are separated by blank lines.

export type Answer = {
  type: 'extractive' | 'abstractive' | 'boolean';
  text: string;
};

export type Question = {
  id: string;
  paperId: string;
  question: string;
  /** Every annotator's answer, for scoring (unanswerable annotations left out). */
  answers: Answer[];
  /** Evidence paragraphs from the first annotator who answered, text only. */
  evidence: string[];
};

export type Paper = { id: string; title: string; markdown: string };

type RawAnswer = {
  unanswerable: boolean;
  extractive_spans: string[];
  yes_no: boolean | null;
  free_form_answer: string;
  evidence: string[];
};
type RawPaper = {
  title: string;
  abstract: string;
  full_text: { section_name: string | null; paragraphs: string[] }[];
  qas: { question: string; question_id: string; answers: { answer: RawAnswer }[] }[];
};

export const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();

export function loadQasper(path: string): { papers: Paper[]; questions: Question[]; skipped: Record<string, number> } {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, RawPaper>;
  const papers: Paper[] = [];
  const questions: Question[] = [];
  const skipped = { unanswerable: 0, noTextEvidence: 0 };

  for (const [paperId, p] of Object.entries(raw)) {
    const parts = [`# ${p.title}`, '', '## Abstract', '', p.abstract.trim(), ''];
    const paragraphs = new Set<string>();
    for (const section of p.full_text) {
      const path = (section.section_name ?? '').split(':::').map((s) => s.trim()).filter(Boolean);
      if (path.length > 0) {
        const level = Math.min(1 + path.length, 3);
        parts.push(`${'#'.repeat(level)} ${path[path.length - 1]}`, '');
      }
      for (const para of section.paragraphs) {
        const text = para.trim();
        if (!text) continue;
        parts.push(text, '');
        paragraphs.add(normalize(text));
      }
    }
    papers.push({ id: paperId, title: p.title, markdown: parts.join('\n') + '\n' });

    for (const qa of p.qas) {
      const answered = qa.answers.map((a) => a.answer).filter((a) => !a.unanswerable);
      if (answered.length === 0) {
        skipped.unanswerable++;
        continue;
      }
      // Evidence that is a table or figure ("FLOAT SELECTED: ...") is not in the
      // text, so no chunking strategy can retrieve it.
      const evidence = answered[0]!.evidence.map(normalize).filter((e) => paragraphs.has(e));
      if (evidence.length === 0) {
        skipped.noTextEvidence++;
        continue;
      }
      questions.push({
        id: qa.question_id,
        paperId,
        question: qa.question,
        evidence,
        answers: answered.map((a): Answer =>
          a.extractive_spans.length > 0
            ? { type: 'extractive', text: a.extractive_spans.join(' ') }
            : a.yes_no !== null
              ? { type: 'boolean', text: a.yes_no ? 'Yes' : 'No' }
              : { type: 'abstractive', text: a.free_form_answer }
        ),
      });
    }
  }
  return { papers, questions, skipped };
}
