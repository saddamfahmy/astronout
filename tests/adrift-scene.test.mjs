import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

const readJson = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const execFileAsync = promisify(execFile);

test('narration pauses and effects stay within the authored sequence', async () => {
    const [narration, scene, audio, state] = await Promise.all([
        readJson('../mappings/narration-timeline.json'),
        readJson('../mappings/adrift-scene.json'),
        readJson('../animations/sound-cues.json'),
        readJson('../theatre-state.json')
    ]);
    assert.equal(narration.items.length, 12);
    for (let index = 1; index < narration.items.length; index++) {
        const previous = narration.items[index - 1];
        assert.equal(narration.items[index].startFrame - previous.startFrame - previous.durationFrames,
            12, 'Narration bars should have a 12-frame pause');
    }
    assert.equal(scene.durationFrames, state.sheetsById.Scene.sequence.length * scene.frameRate);
    assert.equal(audio.durationFrames, scene.durationFrames);
    assert.ok(narration.items.at(-1).startFrame + narration.items.at(-1).durationFrames <= scene.durationFrames);
    assert.ok(audio.events.length > 0);
    for (const event of audio.events) {
        assert.ok(event.frame >= 0 && event.frame + event.durationFrames <= scene.durationFrames);
    }
    const astronautTracks = scene.tracks.filter(track => track.object === 'Astronaut');
    assert.ok(astronautTracks.length > 0);
    assert.ok(astronautTracks.every(track => ['position', 'rotation'].includes(track.property)),
        'Astronaut bone tracks must remain separate');
});

test('scene generation preserves other keys and rejects collisions', async () => {
    const fixture = await mkdtemp(join(tmpdir(), 'adrift-scene-'));
    try {
        await mkdir(join(fixture, 'scripts'));
        await mkdir(join(fixture, 'mappings'));
        await copyFile(new URL('../scripts/generate-adrift-state.mjs', import.meta.url),
            join(fixture, 'scripts', 'generate-adrift-state.mjs'));
        await copyFile(new URL('../mappings/adrift-scene.json', import.meta.url),
            join(fixture, 'mappings', 'adrift-scene.json'));
        const state = await readJson('../theatre-state.json');
        const tracks = state.sheetsById.Scene.sequence.tracksByObject.Astronaut.trackData;
        const position = Object.values(tracks).find(track => track.__debugName === 'Astronaut:["position","x"]');
        position.keyframes.push({ id: 'manual', position: 0.1, value: 1 });
        const statePath = join(fixture, 'theatre-state.json');
        await writeFile(statePath, JSON.stringify(state));
        const script = join(fixture, 'scripts', 'generate-adrift-state.mjs');
        await execFileAsync(process.execPath, [script]);
        const saved = JSON.parse(await readFile(statePath, 'utf8'));
        const savedPosition = Object.values(saved.sheetsById.Scene.sequence.tracksByObject.Astronaut.trackData)
            .find(track => track.__debugName === 'Astronaut:["position","x"]');
        assert.ok(savedPosition.keyframes.some(key => key.id === 'manual'));
        await execFileAsync(process.execPath, [script, '--check']);

        savedPosition.keyframes.find(key => key.id === 'manual').position = 0;
        await writeFile(statePath, JSON.stringify(saved));
        await assert.rejects(execFileAsync(process.execPath, [script]), /Keyframe bertabrakan/);
        const afterCollision = JSON.parse(await readFile(statePath, 'utf8'));
        const afterPosition = Object.values(afterCollision.sheetsById.Scene.sequence.tracksByObject.Astronaut.trackData)
            .find(track => track.__debugName === 'Astronaut:["position","x"]');
        assert.ok(afterPosition.keyframes.some(key => key.id === 'manual' && key.position === 0));
    } finally {
        await rm(fixture, { recursive: true, force: true });
    }
});
