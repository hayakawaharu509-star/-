const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

// The shipped app is a single HTML file. Load its actual deck generator, helpers
// and embedded LEAP edition without starting React or contacting an AI service.
const html = readFileSync(path.join(__dirname, '..', 'leap_vocab_flashcards.html'), 'utf8');
function between(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Missing app source between ${start} and ${end}`);
  return html.slice(from, to);
}
function declaration(start) {
  return between(start, '\n');
}
const app = new Function('claudeFetch', [
  between('const DATA=', '// Hand-made list'),
  declaration('const EXPRESSION_PART='),
  declaration('const MAX_DECK_WORDS='),
  declaration('function normalizedStudyTerm('),
  declaration('function subjectOf('),
  declaration('function studyChatText('),
  between('const BULK_DECK_SCHEMA', 'const CHAT_STANDARD_BOOKS'),
  'return { DATA, detectLocalDeckPlan, generateChatDeck };',
].join('\n'));
const { DATA, detectLocalDeckPlan, generateChatDeck } = app(() => {
  throw new Error('An exact LEAP range must work offline');
});
const words = Object.entries(DATA).flatMap(([p, entries]) => entries.map(w => ({ ...w, p })));
const request = 'leapの1131〜1537\n意味ごとにわかりやすく並び替えて\n新しい単語帳を作って欲しい';
const key = w => w.p + w.n;

test('the pictured request produces every numbered entry in its LEAP meaning group', async () => {
  const plan = detectLocalDeckPlan(request, 'leap');
  assert.equal(plan.mode, 'range');
  assert.equal(plan.count, 407);
  const result = await generateChatDeck({ plan, request, words: [...words].reverse() });
  assert.equal(result.complete, true);
  assert.equal(result.checkpoint, null);
  const groups = new Map();
  for (const word of words.filter(w => w.n >= 1131 && w.n <= 1537).sort((a, b) => a.n - b.n)) {
    if (!groups.has(word.g)) groups.set(word.g, []);
    groups.get(word.g).push(key(word));
  }
  assert.equal(groups.size, 44);
  const expected = [...groups].flatMap(([group, keys]) => keys.map(k => [group, k]));
  assert.equal(expected.length, 407);
  assert.deepEqual(result.deck.words.map(w => [w.group, w.key]), expected);
});

test('missing and duplicate numbers cannot produce a complete range', async () => {
  const plan = detectLocalDeckPlan(request, 'leap');
  const missing = words.filter(w => w.n !== 1200);
  const duplicate = words.find(w => w.n === 1201);
  for (const input of [missing, [...missing, duplicate]]) {
    await assert.rejects(generateChatDeck({ plan, request, words: input }), /番号/);
  }
});

test('a subset, exclusion, or existing-deck edit does not become a full-range creation', () => {
  for (const instruction of [
    '動詞だけで単語帳を作って',
    '重要な20語を選んで単語帳を作って',
    '名詞を除いて意味ごとに分類して単語帳を作って',
    '既存の単語帳を意味別に並べ替えて',
  ]) {
    assert.equal(detectLocalDeckPlan('LEAP 1131〜1537の' + instruction, 'leap'), null);
  }
});

test('a provider marking a nonempty batch of 15 as exhausted cannot truncate a source deck', async () => {
  const source = words.filter(w => w.n >= 1131 && w.n <= 1171);
  const remainingCounts = [];
  const { generateChatDeck } = app(async instruction => {
    const offered = JSON.parse(instruction.slice(instruction.lastIndexOf('[{"i":')));
    remainingCounts.push(offered.length);
    const ids = offered.slice(0, 15).map(row => row.i);
    return { json: async () => ({ content: [{ type: 'text', text: JSON.stringify({ ids, exhausted: true }) }] }) };
  });
  const result = await generateChatDeck({
    plan: { mode: 'source', count: source.length }, request: '全項目を選んで', words,
    context: { entries: source },
  });
  assert.deepEqual(remainingCounts, [41, 26, 11]);
  assert.equal(result.complete, true);
  assert.deepEqual(result.deck.words.map(w => w.key), source.map(key));
});
