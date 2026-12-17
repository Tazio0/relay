// A small, per-workspace content-based recommender trained in memory. No external inference.
export const lanes = ['todo', 'doing', 'review', 'done'] as const;
export type Lane = (typeof lanes)[number] | 'archived';
export type Card = {
  id: string;
  version: number;
  title: string;
  detail: string;
  lane: Lane;
  priority: 'low' | 'normal' | 'high';
  creator: string;
  assignee: string | null;
  resolution: string;
  updated_at: string;
};
export type Rating = { card_id: string; source_id: string; helpful: boolean };
export type Message = { id: string; author: string; body: string; reply_to: string | null; created_at: string };
const stop = new Set(
  'the and this that for with from after when before not then but are was has have should needs fix fails failed broken error issue bug update change add test tests using into our all'.split(
    ' ',
  ),
);
const tokens = (s: string) =>
  [...new Set((s.toLowerCase().match(/[\p{L}\d][\p{L}\p{N}_-]{2,50}/gu) ?? []).filter((t) => !stop.has(t)))].slice(
    0,
    120,
  );

// TF-IDF cosine neighbours. Feedback changes the contribution of a past example
// across future tasks. Neither votes nor predictions are shared with colleagues.
export function train(cards: Card[], ratings: Rating[], me: string) {
  const solved = cards.filter((c) => c.lane === 'done' && c.resolution.trim());
  const freq = new Map<string, number>();
  const corpus = solved.map((card) => {
    const words = tokens(card.title + ' ' + card.detail);
    for (const w of words) freq.set(w, 1 + (freq.get(w) ?? 0));
    return { card, words, fix: tokens(card.resolution) };
  });
  const weight = (w: string) => 1 + Math.log((1 + solved.length) / (1 + (freq.get(w) ?? 0)));
  const norm = (words: string[]) => Math.sqrt(words.reduce((sum, w) => sum + weight(w) ** 2, 0));
  const prior = new Map<string, number>();
  const votes = new Map<string, boolean>();
  for (const vote of ratings) {
    prior.set(vote.source_id, (prior.get(vote.source_id) ?? 0) + (vote.helpful ? 1 : -1));
    votes.set(vote.card_id + vote.source_id, vote.helpful);
  }
  // Build a personal vocabulary of approaches from this member's own completed
  // work and private votes. This also ranks new examples the member hasn't seen.
  const habits = new Map<string, number>();
  const signals = corpus.map(({ card, fix }) => {
    const signal = (card.assignee === me ? 0.5 : 0) + Math.tanh(prior.get(card.id) ?? 0);
    if (signal) for (const w of fix) habits.set(w, (habits.get(w) ?? 0) + signal);
    return signal;
  });
  const examples = corpus.map(({ card, words, fix }, index) => {
    // Exclude this example's own signal. Personalization cannot bypass the
    // minimum problem similarity, so a preferred fix alone is never enough.
    const affinity =
      fix.reduce((sum, w) => sum + Math.tanh((habits.get(w) ?? 0) - signals[index]!), 0) / Math.max(1, fix.length);
    return {
      card,
      words,
      length: norm(words),
      relevance:
        (card.assignee === me ? 1.1 : 1) * (1 + 0.35 * Math.tanh(prior.get(card.id) ?? 0) + 0.2 * affinity),
    };
  });
  const byWord = new Map<string, number[]>();
  examples.forEach(({ words }, i) => {
    for (const w of words) {
      const list = byWord.get(w);
      if (list) list.push(i);
      else byWord.set(w, [i]);
    }
  });
  return (task: Card) => {
    if (task.assignee !== me || task.lane === 'done' || task.lane === 'archived') return [];
    const words = tokens(task.title + ' ' + task.detail);
    const length = norm(words);
    const query = new Set(words);
    const matches = new Set(words.flatMap((w) => byWord.get(w) ?? []));
    return [...matches]
      .flatMap((index) => {
        const ex = examples[index]!;
        const vote = votes.get(task.id + ex.card.id);
        if (vote === false || !length || !ex.length) return [];
        const common = ex.words.filter((w) => query.has(w));
        const score = common.reduce((s, w) => s + weight(w) ** 2, 0) / (length * ex.length);
        if (score < 0.24 || (common.length < 2 && !(common[0]?.length && common[0].length >= 6 && score >= 0.45)))
          return [];
        return [{ source: ex.card, common: common.slice(0, 3), rank: score * ex.relevance, liked: vote === true }];
      })
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 2);
  };
}
