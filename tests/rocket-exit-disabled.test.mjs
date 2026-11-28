import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const execFileAsync = promisify(execFile);

test('disabling rocket exit removes only its generated keys', async () => {
    const fixture = await mkdtemp(join(root, 'tests', 'rocket-exit-fixture-'));
    try {
        await mkdir(join(fixture, 'scripts'));
        await mkdir(join(fixture, 'animations'));
        await copyFile(join(root, 'scripts', 'generate-rocket-exit-state.mjs'),
            join(fixture, 'scripts', 'generate-rocket-exit-state.mjs'));
        const config = JSON.parse(await readFile(join(root, 'animations', 'rocket-exit.json'), 'utf8'));
        config.enabled = false;
        const state = JSON.parse(await readFile(join(root, 'theatre-state.json'), 'utf8'));
        const tracks = Object.values(state.sheetsById.Scene.sequence.tracksByObject.Astronaut.trackData);
        const position = tracks.find(track => track.__debugName === 'Astronaut:["position","x"]');
        position.keyframes = [
            { id: 'rocket_exit_astronaut_position_x_1', position: 1, value: 1 },
            { id: 'manual-key', position: 2, value: 2 }
        ];
        await writeFile(join(fixture, 'animations', 'rocket-exit.json'), JSON.stringify(config));
        await writeFile(join(fixture, 'theatre-state.json'), JSON.stringify(state));
        const script = join(fixture, 'scripts', 'generate-rocket-exit-state.mjs');
        await execFileAsync(process.execPath, [script]);
        const saved = JSON.parse(await readFile(join(fixture, 'theatre-state.json'), 'utf8'));
        const savedTracks = Object.values(saved.sheetsById.Scene.sequence.tracksByObject.Astronaut.trackData);
        assert.deepEqual(
            savedTracks.find(track => track.__debugName === 'Astronaut:["position","x"]')
                .keyframes.map(key => key.id),
            ['manual-key']
        );
        await execFileAsync(process.execPath, [script, '--check']);
    } finally {
        await rm(fixture, { recursive: true, force: true });
    }
});
