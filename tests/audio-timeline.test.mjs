import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateAudioRows } from '../audio/timeline-layout.mjs';

test('reuses the first row available at a cue start frame', () => {
    const items = [
        { id: 'first', startFrame: 1, endFrame: 4 },
        { id: 'overlapping', startFrame: 3, endFrame: 8 },
        { id: 'new-cue', startFrame: 6, endFrame: 7 }
    ];

    const rows = allocateAudioRows(items);

    assert.deepEqual(rows.map(item => item.row), [0, 1, 0]);
});

test('allows adjacent half-open intervals to share a row', () => {
    const rows = allocateAudioRows([
        { id: 'first', startFrame: 0, endFrame: 5 },
        { id: 'next', startFrame: 5, endFrame: 8 }
    ]);

    assert.deepEqual(rows.map(item => item.row), [0, 0]);
});

test('rejects invalid intervals and duplicate IDs', () => {
    assert.throws(
        () => allocateAudioRows([{ id: 'bad', startFrame: 4, endFrame: 4 }]),
        /Rentang frame/
    );
    assert.throws(
        () => allocateAudioRows([
            { id: 'same', startFrame: 0, endFrame: 1 },
            { id: 'same', startFrame: 1, endFrame: 2 }
        ]),
        /duplikat/
    );
});
