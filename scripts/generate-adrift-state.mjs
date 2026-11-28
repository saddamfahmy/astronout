import { readFile, writeFile } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../mappings/adrift-scene.json', import.meta.url), 'utf8'));
const stateUrl = new URL('../theatre-state.json', import.meta.url);
const original = await readFile(stateUrl, 'utf8');
const state = JSON.parse(original);
const sequence = state.sheetsById.Scene.sequence;
if (config.version !== 1 || config.frameRate !== sequence.subUnitsPerUnit ||
    config.durationFrames !== sequence.length * config.frameRate) {
    throw new Error('Rentang animasi Adrift tidak cocok dengan sequence Theatre.');
}

for (const definition of config.tracks) {
    const objectTracks = sequence.tracksByObject[definition.object] ||= {
        trackIdByPropPath: {},
        trackData: {}
    };
    const vector = Array.isArray(definition.keys[0][1]);
    const axes = vector ? ['x', 'y', 'z'] : [null];
    for (const [axisIndex, axis] of axes.entries()) {
        const path = JSON.stringify(axis ? [definition.property, axis] : [definition.property]);
        const trackId = objectTracks.trackIdByPropPath[path] ||
            `adrift_${definition.object}_${definition.property}${axis ? `_${axis}` : ''}`;
        objectTracks.trackIdByPropPath[path] = trackId;
        const track = objectTracks.trackData[trackId] ||= {
            type: 'BasicKeyframedTrack',
            __debugName: `${definition.object}:${path}`,
            keyframes: []
        };
        const kept = track.keyframes.filter(key => !key.id.startsWith('adrift_scene_'));
        const keys = definition.keys.map(([frame, value]) => {
            if (!Number.isInteger(frame) || frame < 0 || frame > config.durationFrames ||
                (vector && (!Array.isArray(value) || value.length !== 3)) ||
                !Number.isFinite(axis ? value[axisIndex] : value)) {
                throw new Error(`Keyframe Adrift tidak valid: ${definition.object} ${path} frame ${frame}.`);
            }
            return {
                id: `adrift_scene_${definition.object}_${definition.property}_${axis || 'value'}_${frame}`,
                position: frame / config.frameRate,
                connectedRight: true,
                handles: [0.5, 0.5, 0.5, 0.5],
                type: 'bezier',
                value: axis ? value[axisIndex] : value
            };
        });
        const combined = [...kept, ...keys].sort((a, b) => a.position - b.position);
        for (let index = 1; index < combined.length; index++) {
            if (combined[index].position === combined[index - 1].position) {
                throw new Error(`Keyframe bertabrakan: ${definition.object} ${path} pada ${combined[index].position} detik.`);
            }
        }
        track.keyframes = combined;
    }
}

const generated = `${JSON.stringify(state, null, 2)}\n`;
if (process.argv.includes('--check')) {
    if (original !== generated) throw new Error('State Adrift belum sesuai konfigurasi.');
} else {
    await writeFile(stateUrl, generated, 'utf8');
}
