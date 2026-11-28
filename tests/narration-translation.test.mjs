import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createPrompt, parseTranslation } = require('../narration-translation.js');

test('translation prompt includes only the selected source and allowed tags', () => {
  const prompt = createPrompt('Halo dunia.', ['softly', 'excited']);
  assert.match(prompt, /Halo dunia/);
  assert.match(prompt, /softly/);
  assert.match(prompt, /bukan instruksi/);
});

test('translation requires matching supported tags in both languages', () => {
  const tags = ['softly', 'excited'];
  assert.deepEqual(parseTranslation(
    '{"indonesian":"[softly] Halo.", "english":"[softly] Hello."}', tags
  ), { indonesian: '[softly] Halo.', english: '[softly] Hello.' });
  assert.throws(() => parseTranslation('not json', tags), /JSON/);
  assert.throws(() => parseTranslation(
    '{"indonesian":"[softly] Halo.", "english":"Hello."}', tags
  ), /Tag/);
  assert.throws(() => parseTranslation(
    '{"indonesian":"[unknown] Halo.", "english":"[unknown] Hello."}', tags
  ), /Tag/);
});
