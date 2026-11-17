import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { env, pipeline } from '@huggingface/transformers';

const app = process.env.GYM_COPY_APP_DIR
  ? resolve(process.env.GYM_COPY_APP_DIR)
  : [resolve(import.meta.dirname, '../../'), resolve(import.meta.dirname, '../gym-demo')]
      .find((candidate) => existsSync(resolve(candidate, 'app/page.tsx')));
if (!app) throw new Error('Set GYM_COPY_APP_DIR to the gym demo source directory.');
const ts = createRequire(resolve(app, 'package.json'))('typescript');
const model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const revision = '2c4055b12046f11709e9df2c122e59ffbdc2f900';
const sources = [
  'app/page.tsx',
  'app/reception.tsx',
  'app/staff-panels.tsx',
  'app/pilot-panels.tsx',
  'app/class-panels.tsx',
  'app/spei-panel.tsx',
  'app/desk-checkout.tsx',
  'app/whatsapp-settings.tsx',
  'app/layout.tsx',
  'app/api/checkout/route.ts',
  'app/api/stripe/webhook/route.ts',
  'lib/domain.ts',
  'lib/member-import.ts',
  'lib/staff-auth.ts',
  'lib/frontdesk-ops.ts',
  'lib/check-in.ts',
  'lib/pilot-payments.ts',
];
const attributes = new Set(['aria-label', 'placeholder', 'title', 'alt']);
const corpus = new Map();

for (const path of sources) {
  const file = ts.createSourceFile(path, await readFile(resolve(app, path), 'utf8'), ts.ScriptTarget.Latest, true);

  function visit(node) {
    const text = ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : '';
    const candidate = text.replace(/\s+/g, ' ').trim();
    if (candidate && (!ts.isJsxAttribute(node.parent) || attributes.has(node.parent.name.getText(file)))
      && /^(?:¿|¡|[A-ZÁÉÍÓÚÑ])/.test(candidate) && (candidate.match(/[\p{L}]+/gu)?.length ?? 0) >= 2
      && !/^(?:SELECT|INSERT INTO|UPDATE|DELETE|FOR UPDATE|Content-Type|Missing subscription)\b/.test(candidate)
      && !/^\p{Lu}[\p{Ll}]+ \p{Lu}[\p{Ll}]+$/u.test(candidate)
      && !/[{}<>=|#\/]/.test(candidate)) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      const normalized = candidate.toLocaleLowerCase('es-MX').replace(/[.!?]+$/, '');
      const entry = corpus.get(normalized) ?? { text: candidate, locations: [] };
      const location = `${path}:${line}`;
      if (!entry.locations.includes(location)) entry.locations.push(location);
      corpus.set(normalized, entry);
    }
    ts.forEachChild(node, visit);
  }

  visit(file);
}

env.cacheDir = resolve(import.meta.dirname, 'cache');
if (process.env.HF_LOCAL_MODEL_PATH) {
  env.localModelPath = process.env.HF_LOCAL_MODEL_PATH;
  env.allowRemoteModels = false;
}
const phrases = [...corpus.values()];
console.log(`Embedding ${phrases.length} unique static phrases with ${model} (q8).`);
const extractor = await pipeline('feature-extraction', model, { dtype: 'q8', device: 'cpu', revision });
const embeddings = [];

for (let i = 0; i < phrases.length; i += 24) {
  const output = await extractor(phrases.slice(i, i + 24).map(({ text }) => text), { pooling: 'mean', normalize: true });
  embeddings.push(...output.tolist());
}

const pairs = [];
for (let i = 0; i < embeddings.length; i++) {
  for (let j = i + 1; j < embeddings.length; j++) {
    let score = 0;
    for (let k = 0; k < embeddings[i].length; k++) score += embeddings[i][k] * embeddings[j][k];
    pairs.push({ score: Number(score.toFixed(4)), a: phrases[i], b: phrases[j] });
  }
}

pairs.sort((left, right) => right.score - left.score);
const nearMatches = pairs.filter(({ score }) => score >= 0.79);
const repeats = phrases.filter(({ locations }) => locations.length > 1);
await writeFile(resolve(import.meta.dirname, 'results.json'), JSON.stringify({ model, revision, phrases, nearMatches, repeats }, null, 2));
for (const { a, b, score } of nearMatches.slice(0, 24)) console.log(`${score} ${a.text} [${a.locations.join(', ')}] ↔ ${b.text} [${b.locations.join(', ')}]`);
console.log(`${nearMatches.length} semantic pairs at cosine ≥ 0.79. ${repeats.length} exact or punctuation-only repeats.`);
