import { readFile, rename, writeFile } from 'node:fs/promises';
import { Euler, Quaternion, Vector3 } from 'three';

const configUrl = new URL('../animations/rocket-exit.json', import.meta.url);
const stateUrl = new URL('../theatre-state.json', import.meta.url);
const isCheck = process.argv.includes('--check');
const defaultHandles = [0.5, 0.5, 0.5, 0.5];

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function validateKeyList(label, keys, valueLength, sequenceLength) {
    assert(Array.isArray(keys) && keys.length > 0, `${label} harus berisi keyframe.`);
    const times = new Set();
    keys.forEach((key, index) => {
        assert(Number.isFinite(key.time) && key.time >= 0,
            `${label}[${index}].time tidak valid.`);
        assert(key.time <= sequenceLength,
            `${label}[${index}] melewati sequenceLength.`);
        assert(!times.has(key.time), `${label} memiliki waktu duplikat ${key.time}.`);
        times.add(key.time);
        if (valueLength === 1) {
            assert(Number.isFinite(key.value), `${label}[${index}].value tidak valid.`);
        } else {
            assert(Array.isArray(key.value) && key.value.length === valueLength &&
                key.value.every(Number.isFinite), `${label}[${index}].value harus berupa vektor.`);
        }
        if (key.handles) {
            assert(Array.isArray(key.handles) && key.handles.length === 4 &&
                key.handles.every(Number.isFinite), `${label}[${index}].handles tidak valid.`);
        }
    });
    for (let index = 1; index < keys.length; index++) {
        assert(keys[index - 1].time < keys[index].time,
            `${label} harus diurutkan berdasarkan waktu.`);
    }
}

function collectTracks(value, tracks = new Map(), visited = new WeakSet()) {
    if (!value || typeof value !== 'object' || visited.has(value)) return tracks;
    visited.add(value);
    if (Array.isArray(value.keyframes) && typeof value.__debugName === 'string') {
        assert(!tracks.has(value.__debugName), `Track duplikat: ${value.__debugName}`);
        tracks.set(value.__debugName, value);
    }
    Object.values(value).forEach(child => collectTracks(child, tracks, visited));
    return tracks;
}

function trackFor(tracks, objectName, property, axis) {
    const path = axis
        ? `[${JSON.stringify(property)},${JSON.stringify(axis)}]`
        : `[${JSON.stringify(property)}]`;
    const debugName = `${objectName}:${path}`;
    const track = tracks.get(debugName);
    assert(track && Array.isArray(track.keyframes),
        `Track Theatre tidak ditemukan: ${debugName}`);
    return track;
}

function keyframeId(prefix, time) {
    return `${prefix}${String(time).replace('.', '_')}`;
}

function replaceGeneratedKeys(track, entries, {
    label,
    removeIds = [],
    removePrefixes = [],
    idPrefix
}) {
    const idsToRemove = new Set(removeIds);
    const kept = track.keyframes.filter(keyframe =>
        !idsToRemove.has(keyframe.id) &&
        !removePrefixes.some(prefix => keyframe.id.startsWith(prefix))
    );

    const generated = entries.map(entry => ({
        id: keyframeId(idPrefix, entry.time),
        position: entry.time,
        connectedRight: entry.connectedRight ?? true,
        handles: entry.handles || defaultHandles,
        type: 'bezier',
        value: entry.value
    }));

    const allTimes = [...kept, ...generated].map(keyframe => keyframe.position).sort((a, b) => a - b);
    for (let index = 1; index < allTimes.length; index++) {
        assert(Math.abs(allTimes[index] - allTimes[index - 1]) > 1e-8,
            `${label}: keyframe manual bertabrakan pada ${allTimes[index]} detik.`);
    }

    track.keyframes = [...kept, ...generated].sort((a, b) => a.position - b.position);
}

function easingProgress(keyframe, linearProgress) {
    if (keyframe.type === 'hold') return 0;
    if (keyframe.type !== 'bezier') return linearProgress;
    const handles = keyframe.handles || defaultHandles;
    const cubic = (t, p1, p2) =>
        3 * (1 - t) ** 2 * t * p1 +
        3 * (1 - t) * t ** 2 * p2 +
        t ** 3;
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 32; iteration++) {
        const middle = (low + high) / 2;
        if (cubic(middle, handles[0], handles[2]) < linearProgress) low = middle;
        else high = middle;
    }
    return cubic((low + high) / 2, handles[1], handles[3]);
}

function sampleScalar(keys, time) {
    if (time <= keys[0].position) return keys[0].value;
    const last = keys[keys.length - 1];
    if (time >= last.position) return last.value;
    const rightIndex = keys.findIndex(keyframe => keyframe.position >= time);
    const right = keys[rightIndex];
    if (right.position === time) return right.value;
    const left = keys[rightIndex - 1];
    const progress = (time - left.position) / (right.position - left.position);
    const eased = easingProgress(left, progress);
    return left.value + (right.value - left.value) * eased;
}

function sampleVectorKeys(keys, time) {
    if (time <= keys[0].time) return { value: keys[0].value, source: keys[0] };
    const last = keys[keys.length - 1];
    if (time >= last.time) return { value: last.value, source: last };
    const rightIndex = keys.findIndex(key => key.time >= time);
    const right = keys[rightIndex];
    if (right.time === time) return { value: right.value, source: right };
    const left = keys[rightIndex - 1];
    const progress = easingProgress(
        { type: 'bezier', handles: left.handles || defaultHandles },
        (time - left.time) / (right.time - left.time)
    );
    return {
        value: left.value.map((value, index) =>
            value + (right.value[index] - value) * progress
        ),
        source: left
    };
}

function sampleLocalPose(poses, time) {
    const position = sampleVectorKeys(
        poses.map(pose => ({
            ...pose,
            handles: pose.positionHandles,
            value: pose.position
        })),
        time
    );
    const rotation = sampleVectorKeys(
        poses.map(pose => ({
            ...pose,
            handles: pose.rotationHandles,
            value: pose.rotation
        })),
        time
    );
    const exactPose = poses.find(pose => pose.time === time);
    return {
        position: position.value,
        rotation: rotation.value,
        positionHandles: exactPose?.positionHandles || defaultHandles,
        rotationHandles: exactPose?.rotationHandles || defaultHandles
    };
}

function generateAstronautWorldKeys(config, tracks) {
    const poses = config.astronautExit.localPoses;
    validateKeyList('astronautExit.localPoses', poses.map(pose => ({
        time: pose.time,
        value: pose.position,
        handles: pose.positionHandles
    })), 3, config.sequenceLength);
    poses.forEach((pose, index) => {
        assert(Array.isArray(pose.rotation) && pose.rotation.length === 3 &&
            pose.rotation.every(Number.isFinite),
        `astronautExit.localPoses[${index}].rotation harus berupa vektor Euler.`);
        if (pose.rotationHandles) {
            assert(Array.isArray(pose.rotationHandles) && pose.rotationHandles.length === 4 &&
                pose.rotationHandles.every(Number.isFinite),
            `astronautExit.localPoses[${index}].rotationHandles tidak valid.`);
        }
    });

    const rocketPositionTracks = ['x', 'y', 'z'].map(axis =>
        trackFor(tracks, 'Rocket', 'position', axis).keyframes
    );
    const rocketRotationTracks = ['x', 'y', 'z'].map(axis =>
        trackFor(tracks, 'Rocket', 'rotation', axis).keyframes
    );
    const rocketScaleTrack = trackFor(tracks, 'Rocket', 'scale').keyframes;
    const poseStart = poses[0].time;
    const poseEnd = poses[poses.length - 1].time;
    const times = new Set(poses.map(pose => pose.time));
    [...rocketPositionTracks, ...rocketRotationTracks].forEach(axisTrack => {
        axisTrack.forEach(keyframe => {
            if (keyframe.position >= poseStart && keyframe.position <= poseEnd) {
                times.add(keyframe.position);
            }
        });
    });

    return [...times].sort((a, b) => a - b).map(time => {
        const local = sampleLocalPose(poses, time);
        const rocketPosition = new Vector3(
            ...rocketPositionTracks.map(keys => sampleScalar(keys, time))
        );
        const rocketEuler = new Euler(
            ...rocketRotationTracks.map(keys => sampleScalar(keys, time)),
            'XYZ'
        );
        const rocketQuaternion = new Quaternion().setFromEuler(rocketEuler);
        const rocketScale = sampleScalar(rocketScaleTrack, time);
        assert(Number.isFinite(rocketScale) && rocketScale > 0,
            `Skala roket tidak valid pada ${time} detik.`);

        const worldPosition = new Vector3(...local.position)
            .multiplyScalar(rocketScale)
            .applyQuaternion(rocketQuaternion)
            .add(rocketPosition);
        const worldQuaternion = rocketQuaternion.clone().multiply(
            new Quaternion().setFromEuler(new Euler(...local.rotation, 'XYZ'))
        );
        const worldEuler = new Euler().setFromQuaternion(worldQuaternion, 'XYZ');

        return {
            time,
            position: worldPosition.toArray(),
            rotation: [worldEuler.x, worldEuler.y, worldEuler.z],
            positionHandles: local.positionHandles,
            rotationHandles: local.rotationHandles
        };
    });
}

function applyConfig(config, state) {
    assert(config.version === 1, 'Versi konfigurasi rocket-exit tidak didukung.');
    assert(config.enabled === undefined || typeof config.enabled === 'boolean',
        'enabled rocket-exit harus berupa boolean.');
    assert(Number.isFinite(config.sequenceLength) && config.sequenceLength > 0,
        'sequenceLength tidak valid.');
    const transition = config.astronautExit?.scaleTransition;
    assert(transition && Number.isFinite(transition.startTime) &&
        Number.isFinite(transition.endTime) && transition.startTime < transition.endTime &&
        transition.startTime >= 0 && transition.endTime <= config.sequenceLength &&
        Number.isFinite(transition.startScale) && transition.startScale > 0,
    'astronautExit.scaleTransition tidak valid.');
    assert(state.sheetsById?.Scene?.sequence?.length === config.sequenceLength,
        'sequenceLength pada config tidak cocok dengan sequence Theatre Scene.');

    const tracks = collectTracks(state);
    if (config.enabled === false) {
        for (const axis of ['x', 'y', 'z']) {
            for (const [object, property] of [
                ['Rocket', 'position'], ['Rocket', 'rotation'],
                ['Astronaut', 'position'], ['Astronaut', 'rotation'],
                ['Camera', 'target']
            ]) {
                const prefix = `rocket_exit_${object.toLowerCase()}_${property}_${axis}_`;
                const track = trackFor(tracks, object, property, axis);
                track.keyframes = track.keyframes.filter(keyframe => !keyframe.id.startsWith(prefix));
            }
        }
        const hatch = trackFor(tracks, 'Rocket', 'hatchOpen');
        hatch.keyframes = hatch.keyframes.filter(keyframe =>
            !keyframe.id.startsWith('rocket_exit_rocket_hatch_')
        );
        return;
    }
    const rocket = config.rocket;
    for (const axis of ['x', 'y', 'z']) {
        const positionKeys = rocket.positionKeys.map(key => ({
            time: key.time,
            value: key.value[['x', 'y', 'z'].indexOf(axis)]
        }));
        const rotationKeys = rocket.verticalRotationKeys.map(key => ({
            time: key.time,
            value: key.value[['x', 'y', 'z'].indexOf(axis)]
        }));
        validateKeyList(`rocket.positionKeys.${axis}`, positionKeys, 1, config.sequenceLength);
        validateKeyList(`rocket.verticalRotationKeys.${axis}`, rotationKeys, 1, config.sequenceLength);
        replaceGeneratedKeys(trackFor(tracks, 'Rocket', 'position', axis), positionKeys, {
            label: `Rocket position ${axis}`,
            removePrefixes: [
                `rocket_exit_rocket_position_${axis}_`,
                `rocket_position_${axis}_exit_`
            ],
            idPrefix: `rocket_exit_rocket_position_${axis}_`
        });
        replaceGeneratedKeys(trackFor(tracks, 'Rocket', 'rotation', axis), rotationKeys, {
            label: `Rocket rotation ${axis}`,
            removePrefixes: [
                `rocket_exit_rocket_rotation_${axis}_`,
                `rocket_vertical_${axis}_`
            ],
            idPrefix: `rocket_exit_rocket_rotation_${axis}_`
        });
    }

    const hatchKeys = config.rocket.hatchOpenKeys;
    validateKeyList('rocket.hatchOpenKeys', hatchKeys, 1, config.sequenceLength);
    replaceGeneratedKeys(trackFor(tracks, 'Rocket', 'hatchOpen'), hatchKeys, {
        label: 'Rocket hatch',
        removePrefixes: ['rocket_hatch_', 'rocket_exit_rocket_hatch_'],
        idPrefix: 'rocket_exit_rocket_hatch_'
    });

    const cameraTargetLegacyIds = config.cameraTargetLegacyKeyframeIds || [];
    assert(Array.isArray(cameraTargetLegacyIds), 'cameraTargetLegacyKeyframeIds harus berupa array.');
    for (const axis of ['x', 'y', 'z']) {
        const index = ['x', 'y', 'z'].indexOf(axis);
        const targetKeys = config.cameraTargetKeys.map(key => ({
            time: key.time,
            value: key.value[index]
        }));
        validateKeyList(`cameraTargetKeys.${axis}`, targetKeys, 1, config.sequenceLength);
        replaceGeneratedKeys(trackFor(tracks, 'Camera', 'target', axis), targetKeys, {
            label: `Camera target ${axis}`,
            removeIds: cameraTargetLegacyIds,
            removePrefixes: [
                `camera_target_${axis}_`,
                `rocket_exit_camera_target_${axis}_`
            ],
            idPrefix: `rocket_exit_camera_target_${axis}_`
        });
    }

    const worldPoses = generateAstronautWorldKeys(config, tracks);
    const astronautLegacyIds = config.astronautExit.legacyKeyframeIds || [];
    assert(Array.isArray(astronautLegacyIds), 'astronautExit.legacyKeyframeIds harus berupa array.');
    for (const [property, field] of [['position', 'position'], ['rotation', 'rotation']]) {
        for (const axis of ['x', 'y', 'z']) {
            const index = ['x', 'y', 'z'].indexOf(axis);
            const entries = worldPoses.map(pose => ({
                time: pose.time,
                value: pose[field][index],
                handles: field === 'position'
                    ? pose.positionHandles
                    : pose.rotationHandles
            }));
            replaceGeneratedKeys(trackFor(tracks, 'Astronaut', property, axis), entries, {
                label: `Astronaut ${property} ${axis}`,
                removeIds: astronautLegacyIds,
                removePrefixes: [`rocket_exit_astronaut_${property}_${axis}_`],
                idPrefix: `rocket_exit_astronaut_${property}_${axis}_`
            });
        }
    }
}

async function main() {
    const [configText, stateText] = await Promise.all([
        readFile(configUrl, 'utf8'),
        readFile(stateUrl, 'utf8')
    ]);
    const config = JSON.parse(configText);
    const state = JSON.parse(stateText);
    applyConfig(config, state);
    const generatedText = `${JSON.stringify(state, null, 2)}\n`;

    if (isCheck) {
        assert(stateText === generatedText,
            'theatre-state.json tidak sinkron. Jalankan npm run generate:rocket-exit.');
        console.log('Rocket-exit config dan Theatre state sinkron.');
        return;
    }

    const temporaryUrl = new URL(`../theatre-state.${process.pid}.tmp`, import.meta.url);
    await writeFile(temporaryUrl, generatedText, 'utf8');
    await rename(temporaryUrl, stateUrl);
    console.log('Keyframe rocket-exit berhasil dibuat di theatre-state.json.');
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
