import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { buildWordTimings, getAlignmentDurationSeconds } = require('../narration-timing.js');

test('groups aligned characters into words and maps seconds to 30 fps frames', () => {
  const alignment = {
    characters: ['H', 'i', ' ', 't', 'h', 'e', 'r', 'e', '.'],
    character_start_times_seconds: [0, 0.1, 0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
    character_end_times_seconds: [0.1, 0.2, 0.3, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
  };

  assert.deepEqual(buildWordTimings(alignment), [
    { word: 'Hi', startSeconds: 0, endSeconds: 0.2, startFrame: 0, endFrame: 6 },
    { word: 'there.', startSeconds: 0.4, endSeconds: 1, startFrame: 12, endFrame: 30 },
  ]);
  assert.equal(getAlignmentDurationSeconds(alignment), 1);
});

test('rejects misaligned character timing arrays', () => {
  assert.throws(() => buildWordTimings({
    characters: ['A', 'B'],
    character_start_times_seconds: [0],
    character_end_times_seconds: [0.1, 0.2],
  }), /Panjang array alignment ElevenLabs tidak sesuai/);
});

test('rejects invalid character times', () => {
  assert.throws(() => buildWordTimings({
    characters: ['A'],
    character_start_times_seconds: [0.2],
    character_end_times_seconds: [0.1],
  }), /tidak valid/);
});
