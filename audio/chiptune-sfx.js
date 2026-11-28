const SOUND_PRESETS = {
    rattle: {
        notes: [
            { offset: 0, frequency: 170, endFrequency: 130, duration: 0.055, waveform: 'square', gain: 0.7 },
            { offset: 0.075, frequency: 205, endFrequency: 145, duration: 0.06, waveform: 'square', gain: 0.6 },
            { offset: 0.16, frequency: 155, endFrequency: 115, duration: 0.07, waveform: 'square', gain: 0.7 }
        ],
        noise: { duration: 0.22, lowFrequency: 180, highFrequency: 850, gain: 0.18 }
    },
    ignition: {
        notes: [
            { offset: 0, frequency: 90, endFrequency: 330, duration: 0.34, waveform: 'square', gain: 0.65 },
            { offset: 0.04, frequency: 180, endFrequency: 660, duration: 0.28, waveform: 'triangle', gain: 0.32 }
        ],
        noise: { duration: 0.3, lowFrequency: 120, highFrequency: 1500, gain: 0.28 }
    },
    launch: {
        notes: [
            { offset: 0, frequency: 145, endFrequency: 740, duration: 0.48, waveform: 'square', gain: 0.58 },
            { offset: 0.035, frequency: 290, endFrequency: 1180, duration: 0.34, waveform: 'triangle', gain: 0.32 }
        ],
        noise: { duration: 0.52, lowFrequency: 100, highFrequency: 2600, gain: 0.38 }
    },
    shutdown: {
        notes: [
            { offset: 0, frequency: 520, endFrequency: 74, duration: 0.56, waveform: 'square', gain: 0.62 },
            { offset: 0.08, frequency: 260, endFrequency: 48, duration: 0.46, waveform: 'triangle', gain: 0.28 }
        ],
        noise: { duration: 0.24, lowFrequency: 110, highFrequency: 720, gain: 0.2 }
    },
    hatch: {
        notes: [
            { offset: 0, frequency: 560, endFrequency: 190, duration: 0.17, waveform: 'square', gain: 0.56 },
            { offset: 0.1, frequency: 210, endFrequency: 125, duration: 0.14, waveform: 'triangle', gain: 0.42 }
        ],
        noise: { duration: 0.22, lowFrequency: 250, highFrequency: 1700, gain: 0.24 }
    },
    exit: {
        notes: [
            { offset: 0, frequency: 420, endFrequency: 820, duration: 0.28, waveform: 'square', gain: 0.48 },
            { offset: 0.12, frequency: 660, endFrequency: 990, duration: 0.32, waveform: 'triangle', gain: 0.36 }
        ],
        noise: { duration: 0.28, lowFrequency: 420, highFrequency: 2400, gain: 0.12 }
    },
    sparkle: {
        notes: [
            { offset: 0, frequency: 880, endFrequency: 1180, duration: 0.15, waveform: 'square', gain: 0.36 },
            { offset: 0.1, frequency: 660, endFrequency: 990, duration: 0.18, waveform: 'triangle', gain: 0.3 },
            { offset: 0.21, frequency: 990, endFrequency: 1320, duration: 0.2, waveform: 'square', gain: 0.28 }
        ]
    },
    jump: {
        notes: [
            { offset: 0, frequency: 180, endFrequency: 650, duration: 0.2, waveform: 'square', gain: 0.6 }
        ],
        noise: { duration: 0.16, lowFrequency: 360, highFrequency: 1900, gain: 0.16 }
    },
    maneuver: {
        notes: [
            { offset: 0, frequency: 130, endFrequency: 220, duration: 0.18, waveform: 'square', gain: 0.45 },
            { offset: 0.045, frequency: 260, endFrequency: 410, duration: 0.22, waveform: 'triangle', gain: 0.32 },
            { offset: 0.11, frequency: 420, endFrequency: 690, duration: 0.24, waveform: 'square', gain: 0.24 },
            { offset: 0.2, frequency: 710, endFrequency: 390, duration: 0.2, waveform: 'triangle', gain: 0.22 },
            { offset: 0.29, frequency: 520, endFrequency: 880, duration: 0.16, waveform: 'square', gain: 0.15 }
        ],
        noise: { duration: 0.34, lowFrequency: 160, highFrequency: 1800, gain: 0.18 }
    },
    land: {
        notes: [
            { offset: 0, frequency: 240, endFrequency: 68, duration: 0.22, waveform: 'square', gain: 0.62 },
            { offset: 0.025, frequency: 120, endFrequency: 52, duration: 0.16, waveform: 'triangle', gain: 0.38 }
        ],
        noise: { duration: 0.12, lowFrequency: 90, highFrequency: 520, gain: 0.3 }
    },
    blast: {
        notes: [
            { offset: 0, frequency: 92, endFrequency: 38, duration: 0.52, waveform: 'square', gain: 0.72 },
            { offset: 0.035, frequency: 184, endFrequency: 54, duration: 0.36, waveform: 'triangle', gain: 0.42 },
            { offset: 0.08, frequency: 760, endFrequency: 210, duration: 0.13, waveform: 'square', gain: 0.18 }
        ],
        noise: { duration: 0.48, lowFrequency: 70, highFrequency: 2200, gain: 0.32 }
    }
};

const LAYER_TYPES = new Set(['vibration', 'engine', 'servo', 'ambience']);
const SOURCE_NAMES = new Set(['rocket', 'astronaut', 'camera']);

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function smoothstep(value) {
    const clamped = Math.max(0, Math.min(1, value));
    return clamped * clamped * (3 - 2 * clamped);
}

function validateCueConfig(config) {
    assert(config?.version === 1, 'Versi konfigurasi audio tidak didukung.');
    assert(Number.isFinite(config.frameRate) && config.frameRate > 0,
        'frameRate audio tidak valid.');
    assert(Number.isFinite(config.durationFrames) && config.durationFrames > 0,
        'durationFrames audio tidak valid.');
    assert(Number.isFinite(config.masterVolume) &&
        config.masterVolume >= 0 && config.masterVolume <= 1,
    'masterVolume audio harus berada pada 0–1.');
    if (config.longBarThresholdFrames !== undefined) {
        assert(Number.isFinite(config.longBarThresholdFrames) &&
            config.longBarThresholdFrames > 0,
        'longBarThresholdFrames audio tidak valid.');
    }
    assert(Array.isArray(config.layers) && Array.isArray(config.events),
        'Konfigurasi audio harus memiliki layers dan events.');

    const ids = new Set();
    config.layers.forEach(layer => {
        assert(typeof layer.id === 'string' && !ids.has(layer.id),
            `ID layer audio kosong atau duplikat: ${layer.id}`);
        ids.add(layer.id);
        assert(LAYER_TYPES.has(layer.type), `Jenis layer audio tidak didukung: ${layer.type}`);
        assert(SOURCE_NAMES.has(layer.source), `Sumber audio tidak didukung: ${layer.source}`);
        assert(Number.isFinite(layer.startFrame) && Number.isFinite(layer.endFrame) &&
            layer.startFrame >= 0 && layer.endFrame > layer.startFrame &&
            layer.endFrame <= config.durationFrames,
        `Rentang frame layer audio tidak valid: ${layer.id}`);
        assert(Number.isFinite(layer.volume) && layer.volume >= 0 && layer.volume <= 1,
            `Volume layer audio tidak valid: ${layer.id}`);
        ['fadeInFrames', 'fadeOutFrames'].forEach(field => {
            if (layer[field] !== undefined) {
                assert(Number.isFinite(layer[field]) && layer[field] >= 0,
                    `${field} layer audio tidak valid: ${layer.id}`);
            }
        });
    });

    config.events.forEach(event => {
        assert(typeof event.id === 'string' && !ids.has(event.id),
            `ID cue audio kosong atau duplikat: ${event.id}`);
        ids.add(event.id);
        assert(Number.isFinite(event.frame) && event.frame >= 0 &&
            event.frame <= config.durationFrames,
        `Frame cue audio tidak valid: ${event.id}`);
        assert(Number.isInteger(event.durationFrames) && event.durationFrames > 0 &&
            event.frame + event.durationFrames <= config.durationFrames,
        `Durasi cue audio tidak valid: ${event.id}`);
        assert(SOUND_PRESETS[event.type], `Jenis cue audio tidak didukung: ${event.type}`);
        assert(SOURCE_NAMES.has(event.source), `Sumber cue audio tidak didukung: ${event.source}`);
        assert(Number.isFinite(event.volume) && event.volume >= 0 && event.volume <= 1,
            `Volume cue audio tidak valid: ${event.id}`);
    });
}

export function createChiptuneSfx(config) {
    validateCueConfig(config);

    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    let context = null;
    let masterGain = null;
    let compressor = null;
    let noiseBuffer = null;
    let enabled = false;
    let previousFrame = null;
    let wasPlaying = false;
    let previewSequence = 0;
    const sourceBuses = new Map();
    const layers = [];
    const activeCuePreviews = new Map();

    function setParam(param, value, now, timeConstant = 0.025) {
        if (!param) return;
        param.cancelScheduledValues(now);
        param.setTargetAtTime(value, now, timeConstant);
    }

    function registerPreviewNode(previewId, source, gain) {
        if (!previewId) return;
        if (!activeCuePreviews.has(previewId)) {
            activeCuePreviews.set(previewId, new Set());
        }
        activeCuePreviews.get(previewId).add({ source, gain });
    }

    function unregisterPreviewNode(previewId, source) {
        if (!previewId) return;
        const nodes = activeCuePreviews.get(previewId);
        if (!nodes) return;
        nodes.forEach(node => {
            if (node.source === source) nodes.delete(node);
        });
        if (nodes.size === 0) activeCuePreviews.delete(previewId);
    }

    function stopCuePreview(previewId) {
        const nodes = activeCuePreviews.get(previewId);
        if (!nodes || !context) return;
        const now = context.currentTime;
        nodes.forEach(({ source, gain }) => {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setTargetAtTime(0.0001, now, 0.003);
            source.stop(now + 0.01);
        });
    }

    function createSourceBus(sourceName) {
        if (sourceBuses.has(sourceName)) return sourceBuses.get(sourceName);
        const panner = context.createPanner();
        const focusGain = context.createGain();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = sourceName === 'camera' ? 1 : 8;
        panner.maxDistance = 60;
        panner.rolloffFactor = 0.75;
        focusGain.gain.value = 1;
        panner.connect(focusGain);
        focusGain.connect(masterGain);
        const bus = { panner, focusGain };
        sourceBuses.set(sourceName, bus);
        return bus;
    }

    function makeNoiseBuffer() {
        const length = context.sampleRate * 2;
        const buffer = context.createBuffer(1, length, context.sampleRate);
        const channel = buffer.getChannelData(0);
        let seed = 0x5eed;
        for (let index = 0; index < length; index++) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            channel[index] = (seed / 0x100000000) * 2 - 1;
        }
        return buffer;
    }

    function addLayerVoice(layer, type, frequency, volume) {
        const oscillator = context.createOscillator();
        const voiceGain = context.createGain();
        oscillator.type = type;
        oscillator.frequency.value = frequency;
        voiceGain.gain.value = volume;
        oscillator.connect(voiceGain);
        voiceGain.connect(layer.filter);
        oscillator.start();
        layer.oscillators.push(oscillator);
        layer.voiceGains.push(voiceGain);
        return oscillator;
    }

    function addLayerNoise(layer, volume, centerFrequency) {
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = noiseBuffer;
        source.loop = true;
        filter.type = 'bandpass';
        filter.frequency.value = centerFrequency;
        filter.Q.value = 0.7;
        gain.gain.value = volume;
        source.connect(filter);
        filter.connect(gain);
        gain.connect(layer.filter);
        source.start();
        layer.noiseFilters.push(filter);
        layer.noiseSources.push(source);
    }

    function createLayer(layerConfig) {
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        filter.type = 'lowpass';
        filter.frequency.value = layerConfig.type === 'engine' ? 1100 : 650;
        filter.Q.value = 0.55;
        gain.gain.value = 0;
        filter.connect(gain);
        gain.connect(createSourceBus(layerConfig.source).panner);

        const layer = {
            ...layerConfig,
            filter,
            gain,
            oscillators: [],
            voiceGains: [],
            noiseFilters: [],
            noiseSources: [],
            previewActive: false,
            stopPreviewImmediately: false,
            modulation: null
        };

        if (layer.type === 'vibration') {
            const voice = addLayerVoice(layer, 'square', 46, 0.42);
            const lfo = context.createOscillator();
            const depth = context.createGain();
            lfo.type = 'sine';
            lfo.frequency.value = 17;
            depth.gain.value = 0.12;
            lfo.connect(depth);
            depth.connect(layer.voiceGains[0].gain);
            lfo.start();
            layer.oscillators.push(lfo);
            layer.modulation = { voice, lfo };
            addLayerNoise(layer, 0.08, 170);
        } else if (layer.type === 'engine') {
            addLayerVoice(layer, 'square', 58, 0.62);
            addLayerVoice(layer, 'sawtooth', 116, 0.18);
            addLayerNoise(layer, 0.16, 420);
        } else if (layer.type === 'servo') {
            addLayerVoice(layer, 'square', 150, 0.38);
            addLayerVoice(layer, 'sawtooth', 300, 0.16);
            addLayerNoise(layer, 0.12, 850);
        } else {
            addLayerVoice(layer, 'triangle', 92, 0.24);
            addLayerVoice(layer, 'sine', 138, 0.12);
        }

        return layer;
    }

    function createAudioGraph() {
        assert(AudioContextConstructor, 'Browser ini tidak mendukung Web Audio API.');
        context = new AudioContextConstructor({
            latencyHint: 'interactive',
            sampleRate: 48000
        });
        masterGain = context.createGain();
        compressor = context.createDynamicsCompressor();
        masterGain.gain.value = 0.0001;
        compressor.threshold.value = -16;
        compressor.knee.value = 18;
        compressor.ratio.value = 3;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.18;
        masterGain.connect(compressor);
        compressor.connect(context.destination);
        noiseBuffer = makeNoiseBuffer();
        SOURCE_NAMES.forEach(createSourceBus);
        config.layers.forEach(layer => layers.push(createLayer(layer)));
    }

    function updateListener(listenerState, now) {
        const listener = context.listener;
        const { position, forward, up } = listenerState;
        if (listener.positionX) {
            setParam(listener.positionX, position.x, now);
            setParam(listener.positionY, position.y, now);
            setParam(listener.positionZ, position.z, now);
            setParam(listener.forwardX, forward.x, now);
            setParam(listener.forwardY, forward.y, now);
            setParam(listener.forwardZ, forward.z, now);
            setParam(listener.upX, up.x, now);
            setParam(listener.upY, up.y, now);
            setParam(listener.upZ, up.z, now);
        } else {
            listener.setPosition(position.x, position.y, position.z);
            listener.setOrientation(
                forward.x, forward.y, forward.z,
                up.x, up.y, up.z
            );
        }
    }

    function updateSourceBuses(sourcePositions, listenerState, now) {
        sourceBuses.forEach(({ panner, focusGain }, sourceName) => {
            const position = sourcePositions[sourceName];
            if (!position) return;
            if (panner.positionX) {
                setParam(panner.positionX, position.x, now);
                setParam(panner.positionY, position.y, now);
                setParam(panner.positionZ, position.z, now);
            } else {
                panner.setPosition(position.x, position.y, position.z);
            }
            if (sourceName !== 'camera') {
                const directionX = position.x - listenerState.position.x;
                const directionY = position.y - listenerState.position.y;
                const directionZ = position.z - listenerState.position.z;
                const distance = Math.hypot(directionX, directionY, directionZ);
                const facing = distance > 0
                    ? (
                        directionX * listenerState.forward.x +
                        directionY * listenerState.forward.y +
                        directionZ * listenerState.forward.z
                    ) / distance
                    : 1;
                const cameraFocus = 0.68 + 0.32 * smoothstep((facing + 0.15) / 1.15);
                setParam(focusGain.gain, cameraFocus, now, 0.08);
            }
        });
    }

    function scheduleTone(bus, note, volume, startTime, previewId = null) {
        const oscillator = context.createOscillator();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        const peak = Math.max(0.0001, volume * note.gain);
        const attack = Math.min(0.012, note.duration * 0.25);
        const endTime = startTime + note.duration;
        oscillator.type = note.waveform;
        oscillator.frequency.setValueAtTime(note.frequency, startTime);
        if (note.endFrequency && note.endFrequency !== note.frequency) {
            oscillator.frequency.exponentialRampToValueAtTime(note.endFrequency, endTime);
        }
        filter.type = 'lowpass';
        filter.frequency.value = note.waveform === 'triangle' ? 4200 : 6200;
        filter.Q.value = 0.45;
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(peak, startTime + attack);
        gain.gain.setValueAtTime(peak * 0.72, Math.max(startTime + attack, endTime - 0.045));
        gain.gain.exponentialRampToValueAtTime(0.0001, endTime);
        oscillator.connect(filter);
        filter.connect(gain);
        gain.connect(bus);
        oscillator.onended = () => {
            unregisterPreviewNode(previewId, oscillator);
            oscillator.disconnect();
            filter.disconnect();
            gain.disconnect();
        };
        registerPreviewNode(previewId, oscillator, gain);
        oscillator.start(startTime);
        oscillator.stop(endTime + 0.01);
    }

    function scheduleNoise(bus, noise, volume, startTime, previewId = null) {
        if (!noise) return;
        const source = context.createBufferSource();
        const filter = context.createBiquadFilter();
        const gain = context.createGain();
        const endTime = startTime + noise.duration;
        const peak = Math.max(0.0001, volume * noise.gain);
        source.buffer = noiseBuffer;
        filter.type = 'bandpass';
        filter.Q.value = 0.65;
        filter.frequency.setValueAtTime(noise.lowFrequency, startTime);
        filter.frequency.exponentialRampToValueAtTime(noise.highFrequency, endTime);
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(peak, startTime + Math.min(0.025, noise.duration / 3));
        gain.gain.exponentialRampToValueAtTime(0.0001, endTime);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(bus);
        source.onended = () => {
            unregisterPreviewNode(previewId, source);
            source.disconnect();
            filter.disconnect();
            gain.disconnect();
        };
        registerPreviewNode(previewId, source, gain);
        source.start(startTime);
        source.stop(endTime + 0.01);
    }

    function playCue(event, now, previewId = null) {
        const preset = SOUND_PRESETS[event.type];
        const { panner: bus } = createSourceBus(event.source);
        const startTime = now + 0.012;
        preset.notes.forEach(note =>
            scheduleTone(bus, note, event.volume, startTime + note.offset, previewId)
        );
        scheduleNoise(bus, preset.noise, event.volume, startTime, previewId);
    }

    function updateLayer(layer, frame, playing, now) {
        const inside = frame >= layer.startFrame && frame <= layer.endFrame;
        const localProgress = (frame - layer.startFrame) /
            (layer.endFrame - layer.startFrame);
        const fadeIn = smoothstep((frame - layer.startFrame) /
            Math.max(1, layer.fadeInFrames || 1));
        const fadeOut = smoothstep((layer.endFrame - frame) /
            Math.max(1, layer.fadeOutFrames || 1));
        const volume = layer.previewActive
            ? layer.volume
            : playing && inside
                ? layer.volume * fadeIn * fadeOut
                : 0;
        const smoothing = layer.stopPreviewImmediately ? 0.008 : 0.035;
        layer.stopPreviewImmediately = false;
        setParam(layer.gain.gain, volume, now, smoothing);

        if (layer.type === 'engine') {
            const frequency = 54 + Math.max(0, Math.min(1, localProgress)) * 62;
            setParam(layer.oscillators[0].frequency, frequency, now, 0.05);
            setParam(layer.oscillators[1].frequency, frequency * 2, now, 0.05);
            setParam(layer.filter.frequency, 700 + volume * 2100, now, 0.06);
        } else if (layer.type === 'servo') {
            const pulse = 145 + Math.sin(frame * 0.52) * 42;
            setParam(layer.oscillators[0].frequency, pulse, now, 0.04);
            setParam(layer.oscillators[1].frequency, pulse * 2, now, 0.04);
        } else if (layer.type === 'vibration') {
            setParam(layer.modulation.lfo.frequency, 15 + Math.min(1, localProgress) * 7, now, 0.04);
        }
    }

    return {
        async enable() {
            if (!context) createAudioGraph();
            if (context.state !== 'running') await context.resume();
            assert(context.state === 'running', 'AudioContext tidak dapat dijalankan.');
            enabled = true;
            previousFrame = null;
            wasPlaying = false;
            setParam(masterGain.gain, config.masterVolume, context.currentTime, 0.08);
        },
        disable() {
            if (!context) return;
            enabled = false;
            previousFrame = null;
            wasPlaying = false;
            [...activeCuePreviews.keys()].forEach(stopCuePreview);
            layers.forEach(layer => {
                layer.previewActive = false;
                layer.stopPreviewImmediately = true;
                setParam(layer.gain.gain, 0, context.currentTime, 0.008);
            });
            setParam(masterGain.gain, 0.0001, context.currentTime, 0.035);
        },
        playCuePreview(eventId) {
            assert(enabled && context?.state === 'running',
                'Aktifkan audio sebelum memutar preview cue.');
            const event = config.events.find(candidate => candidate.id === eventId);
            assert(event, `Cue audio tidak ditemukan: ${eventId}`);
            playCue(event, context.currentTime);
        },
        startCuePreview(eventId) {
            assert(enabled && context?.state === 'running',
                'Aktifkan audio sebelum memutar preview cue.');
            const event = config.events.find(candidate => candidate.id === eventId);
            assert(event, `Cue audio tidak ditemukan: ${eventId}`);
            const previewId = `preview-${eventId}-${++previewSequence}`;
            playCue(event, context.currentTime, previewId);
            return previewId;
        },
        stopCuePreview(previewId) {
            stopCuePreview(previewId);
        },
        startLayerPreview(layerId) {
            assert(enabled && context?.state === 'running',
                'Aktifkan audio sebelum memutar preview layer.');
            const layer = layers.find(candidate => candidate.id === layerId);
            assert(layer, `Layer audio tidak ditemukan: ${layerId}`);
            layer.previewActive = true;
            layer.stopPreviewImmediately = false;
            setParam(layer.gain.gain, layer.volume, context.currentTime, 0.008);
        },
        stopLayerPreview(layerId) {
            const layer = layers.find(candidate => candidate.id === layerId);
            if (!layer) return;
            layer.previewActive = false;
            layer.stopPreviewImmediately = true;
            if (context?.state === 'running') {
                setParam(layer.gain.gain, 0, context.currentTime, 0.008);
            }
        },
        update(timeSeconds, playing, frameState) {
            if (!enabled || !context || context.state !== 'running') return;
            const now = context.currentTime;
            const frame = Math.max(0, Math.min(
                config.durationFrames,
                timeSeconds * config.frameRate
            ));
            updateListener(frameState.listener, now);
            updateSourceBuses(frameState.sources, frameState.listener, now);

            if (playing) {
                if (!wasPlaying) {
                    const startFrame = previousFrame ?? frame;
                    config.events.forEach(event => {
                        if (event.frame >= startFrame && event.frame <= frame) playCue(event, now);
                    });
                } else if (previousFrame !== null && frame >= previousFrame) {
                    config.events.forEach(event => {
                        if (event.frame > previousFrame && event.frame <= frame) {
                            playCue(event, now);
                        }
                    });
                }
            }
            layers.forEach(layer => updateLayer(layer, frame, playing, now));
            previousFrame = frame;
            wasPlaying = playing;
        },
        async dispose() {
            if (context && context.state !== 'closed') {
                this.disable();
                await context.close();
            }
        }
    };
}
