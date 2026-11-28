'use strict';

const FRAME_RATE = 30;

function validateCharacterAlignment(alignment, label = 'alignment') {
  if (!alignment || typeof alignment !== 'object' ||
      !Array.isArray(alignment.characters) ||
      !Array.isArray(alignment.character_start_times_seconds) ||
      !Array.isArray(alignment.character_end_times_seconds)) {
    throw new Error(`Data ${label} ElevenLabs tidak lengkap.`);
  }

  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment;
  if (!characters.length || characters.length > 100000 ||
      starts.length !== characters.length || ends.length !== characters.length) {
    throw new Error(`Panjang array ${label} ElevenLabs tidak sesuai.`);
  }

  characters.forEach((character, index) => {
    if (typeof character !== 'string' || !Number.isFinite(starts[index]) ||
        !Number.isFinite(ends[index]) || starts[index] < 0 ||
        ends[index] < starts[index]) {
      throw new Error(`Nilai ${label} ElevenLabs pada karakter ${index} tidak valid.`);
    }
  });

  return alignment;
}

function buildWordTimings(alignment, frameRate = FRAME_RATE) {
  validateCharacterAlignment(alignment);
  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    throw new Error('Frame rate harus lebih besar dari nol.');
  }

  const words = [];
  let current = null;
  const flushWord = () => {
    if (!current) return;
    words.push({
      word: current.word,
      startSeconds: Number(current.startSeconds.toFixed(3)),
      endSeconds: Number(current.endSeconds.toFixed(3)),
      startFrame: Math.floor(current.startSeconds * frameRate),
      endFrame: Math.ceil(current.endSeconds * frameRate),
    });
    current = null;
  };

  alignment.characters.forEach((character, index) => {
    if (/^\s+$/u.test(character)) {
      flushWord();
      return;
    }
    if (!current) {
      current = {
        word: '',
        startSeconds: alignment.character_start_times_seconds[index],
        endSeconds: alignment.character_end_times_seconds[index],
      };
    }
    current.word += character;
    current.endSeconds = Math.max(
      current.endSeconds,
      alignment.character_end_times_seconds[index]
    );
  });
  flushWord();
  return words;
}

function getAlignmentDurationSeconds(alignment) {
  validateCharacterAlignment(alignment);
  return alignment.character_end_times_seconds.reduce(
    (maximum, endTime) => Math.max(maximum, endTime),
    0
  );
}

module.exports = {
  FRAME_RATE,
  buildWordTimings,
  getAlignmentDurationSeconds,
  validateCharacterAlignment,
};
