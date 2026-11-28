import { createChiptuneSfx } from '/audio/chiptune-sfx.js';
import { allocateAudioRows } from '/audio/timeline-layout.mjs';

const token = new URLSearchParams(location.search).get('token');
const connectionStatus = document.getElementById('connection-status');
const timelineContent = document.getElementById('timeline-content');
const timelineScroll = document.getElementById('timeline-scroll');
const ruler = document.getElementById('ruler');
const tracksContainer = document.getElementById('tracks');
const emptyState = document.getElementById('empty-state');
const timeDisplay = document.getElementById('time-display');
const frameDisplay = document.getElementById('frame-display');
const playButton = document.getElementById('play-button');
const rangeStartInput = document.getElementById('range-start');
const rangeEndInput = document.getElementById('range-end');
const loopInput = document.getElementById('loop-enabled');
const animationSelect = document.getElementById('animation-select');
const deleteSelectionButton = document.getElementById('delete-selection');
const narrationPicker = document.getElementById('narration-picker');
const narrationProjectList = document.getElementById('narration-project-list');
const narrationPickerStatus = document.getElementById('narration-picker-status');

const TRACK_STYLES = {
    Camera: { icon: '📷', color: '#c4b5fd', detail: 'position + target' },
    Earth: { icon: '🌍', color: '#6ee7b7', detail: 'position + rotation' },
    Clouds: { icon: '☁️', color: '#7dd3fc', detail: 'position + rotation' },
    Satellite: { icon: '🛰️', color: '#fde047', detail: 'orbit 3D' },
    Moon: { icon: '🌕', color: '#fde68a', detail: 'lunar orbit' },
    Astronaut: { icon: '🧑‍🚀', color: '#f9a8d4', detail: 'pose + clips' },
    Rocket: { icon: '🚀', color: '#fdba74', detail: 'movement + hatch' },
    Lamp: { icon: '💡', color: '#fcd34d', detail: 'position + intensity' }
};

let clientId = null;
let snapshot = null;
let layoutSignature = '';
let activeDrag = null;
let pendingSnapshot = null;
let timelineEventSource = null;
const pendingCommands = new Map();
let selectedNarrationItemIds = new Set();
let copiedNarrationItems = [];
let audioLoadError = null;
const audioEnginePromise = fetch('/animations/sound-cues.json')
    .then(async response => {
        if (!response.ok) throw new Error(`Konfigurasi audio gagal (HTTP ${response.status}).`);
        return createChiptuneSfx(await response.json());
    });
audioEnginePromise.catch(error => {
    audioLoadError = error;
});

function setStatus(message, state = 'connected') {
    connectionStatus.textContent = message;
    connectionStatus.classList.toggle('connected', state === 'connected');
    connectionStatus.classList.toggle('error', state === 'error');
}

function frameFromPointer(lane, clientX, totalFrames) {
    const rect = lane.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const offset = Math.max(0, Math.min(rect.width, clientX - rect.left));
    return Math.max(0, Math.min(totalFrames, Math.round(offset / rect.width * totalFrames)));
}

async function sendCommand(command) {
    if (!clientId || !token) {
        setStatus('Koneksi timeline belum siap.', 'error');
        return;
    }
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pendingCommands.set(requestId, Date.now());
    try {
        const response = await fetch('/api/timeline-sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                kind: 'command',
                token,
                clientId,
                payload: { ...command, requestId }
            })
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        setStatus('Terhubung · perubahan dikirim ke editor utama');
    } catch (error) {
        pendingCommands.delete(requestId);
        setStatus(`Sinkronisasi gagal: ${error.message}`, 'error');
    }
}

function makeTimelineItem(className, label, title, startFrame, endFrame, totalFrames) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = className;
    item.textContent = label;
    item.title = title;
    item.style.left = `${startFrame / totalFrames * 100}%`;
    if (Number.isFinite(endFrame)) {
        item.style.width = `${Math.max(0.35, (endFrame - startFrame) / totalFrames * 100)}%`;
    }
    return item;
}

function makeTrackRow(track, snapshotState, laneWidth) {
    const row = document.createElement('div');
    row.className = 'track-row';

    const style = TRACK_STYLES[track.name] || {
        icon: '◉',
        color: '#c7d2fe',
        detail: ''
    };
    const label = document.createElement('div');
    label.className = 'track-label';
    label.style.setProperty('--track-color', style.color);
    label.title = `Pilih track ${track.name}`;
    const icon = document.createElement('span');
    icon.textContent = style.icon;
    const name = document.createElement('span');
    name.textContent = track.name;
    const detail = document.createElement('small');
    detail.textContent = style.detail;
    label.append(icon, name, detail);
    label.addEventListener('click', () => {
        void sendCommand({ type: 'select-object', objectName: track.name });
    });

    const lane = document.createElement('div');
    lane.className = 'lane';
    lane.style.backgroundSize =
        `${laneWidth / (snapshotState.totalFrames / snapshotState.frameRate)}px 100%`;
    lane.addEventListener('click', event => {
        if (event.target.closest('.keyframe, .clip, .audio-bar, .audio-event')) return;
        const frame = frameFromPointer(lane, event.clientX, snapshotState.totalFrames);
        if (frame !== null) void sendCommand({ type: 'seek', frame });
    });

    const playhead = document.createElement('div');
    playhead.className = 'playhead';
    playhead.dataset.playhead = 'true';
    lane.appendChild(playhead);

    track.keyframes.forEach(keyframe => {
        const marker = document.createElement('button');
        marker.type = 'button';
        marker.className = 'keyframe';
        marker.dataset.object = track.name;
        marker.dataset.time = String(keyframe.time);
        marker.style.left =
            `${keyframe.time * snapshotState.frameRate / snapshotState.totalFrames * 100}%`;
        marker.title =
            `${track.name} · frame ${Math.round(keyframe.time * snapshotState.frameRate)}`;
            marker.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
            });
        attachKeyframeDrag(marker, lane, track.name, keyframe.time, snapshotState.totalFrames);
        lane.appendChild(marker);
    });

    if (track.name === 'Astronaut') {
        snapshotState.clips.forEach(clip => {
            const endFrame = clip.startFrame + (clip.durationFrames ?? clip.frameSpan);
            const button = makeTimelineItem(
                `clip${snapshotState.selectedClipId === clip.id ? ' selected' : ''}`,
                clip.name,
                `${clip.name} · frame ${clip.startFrame}–${endFrame}`,
                clip.startFrame,
                endFrame,
                snapshotState.totalFrames
            );
            button.dataset.clipId = clip.id;
            button.addEventListener('pointerdown', event => {
                beginClipDrag(event, button, lane, clip, snapshotState.totalFrames);
            });
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
            });
            lane.appendChild(button);
        });
    }

    row.append(label, lane);
    return row;
}

function attachKeyframeDrag(marker, lane, objectName, sourceTime, totalFrames) {
    marker.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const sourceFrame = sourceTime * snapshot.frameRate;
        activeDrag = {
            type: 'keyframe',
            pointerId: event.pointerId,
            marker,
            lane,
            objectName,
            sourceTime,
            sourceFrame,
            startX: event.clientX,
            targetFrame: sourceFrame,
            moved: false,
            totalFrames
        };
        marker.setPointerCapture(event.pointerId);
        sendCommand({ type: 'select-keyframe', objectName, sourceTime });
        const onMove = moveEvent => {
            if (!activeDrag || activeDrag.pointerId !== moveEvent.pointerId) return;
            if (Math.abs(moveEvent.clientX - activeDrag.startX) > 3) {
                activeDrag.moved = true;
            }
            if (!activeDrag.moved) return;
            const target = frameFromPointer(lane, moveEvent.clientX, totalFrames);
            if (target === null) return;
            activeDrag.targetFrame = target;
            marker.style.left = `${target / totalFrames * 100}%`;
        };
        const finish = endEvent => {
            if (!activeDrag || activeDrag.pointerId !== endEvent.pointerId) return;
            marker.removeEventListener('pointermove', onMove);
            marker.removeEventListener('pointerup', finish);
            marker.removeEventListener('pointercancel', cancel);
            const drag = activeDrag;
            activeDrag = null;
            if (drag.moved) {
                void sendCommand({
                    type: 'move-keyframe',
                    objectName,
                    sourceTime,
                    targetFrame: drag.targetFrame
                });
            } else {
                void sendCommand({ type: 'seek', frame: Math.round(sourceFrame) });
            }
            applyPendingSnapshot();
        };
        const cancel = cancelEvent => {
            if (!activeDrag || activeDrag.pointerId !== cancelEvent.pointerId) return;
            marker.removeEventListener('pointermove', onMove);
            marker.removeEventListener('pointerup', finish);
            marker.removeEventListener('pointercancel', cancel);
            activeDrag = null;
            applyPendingSnapshot();
        };
        marker.addEventListener('pointermove', onMove);
        marker.addEventListener('pointerup', finish);
        marker.addEventListener('pointercancel', cancel);
    });
}

function beginClipDrag(event, button, lane, clip, totalFrames) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    activeDrag = {
        type: 'clip',
        pointerId: event.pointerId,
        marker: button,
        lane,
        clip,
        startX: event.clientX,
        startFrame: clip.startFrame,
        targetFrame: clip.startFrame,
        moved: false,
        totalFrames
    };
    button.setPointerCapture(event.pointerId);
    void sendCommand({ type: 'select-clip', clipId: clip.id });
    const onMove = moveEvent => {
        if (!activeDrag || activeDrag.pointerId !== moveEvent.pointerId) return;
        if (Math.abs(moveEvent.clientX - activeDrag.startX) > 3) activeDrag.moved = true;
        if (!activeDrag.moved) return;
        const target = frameFromPointer(lane, moveEvent.clientX, totalFrames);
        if (target === null) return;
        activeDrag.targetFrame = target;
        button.style.left = `${target / totalFrames * 100}%`;
    };
    const finish = endEvent => {
        if (!activeDrag || activeDrag.pointerId !== endEvent.pointerId) return;
        button.removeEventListener('pointermove', onMove);
        button.removeEventListener('pointerup', finish);
        button.removeEventListener('pointercancel', cancel);
        const drag = activeDrag;
        activeDrag = null;
        if (drag.moved) {
            void sendCommand({
                type: 'move-clip',
                clipId: clip.id,
                targetFrame: drag.targetFrame
            });
        } else {
            void sendCommand({ type: 'seek', frame: clip.startFrame });
        }
        applyPendingSnapshot();
    };
    const cancel = cancelEvent => {
        if (!activeDrag || activeDrag.pointerId !== cancelEvent.pointerId) return;
        button.removeEventListener('pointermove', onMove);
        button.removeEventListener('pointerup', finish);
        button.removeEventListener('pointercancel', cancel);
        activeDrag = null;
        applyPendingSnapshot();
    };
    button.addEventListener('pointermove', onMove);
    button.addEventListener('pointerup', finish);
    button.addEventListener('pointercancel', cancel);
}

function appendAudioRows(audioItems, totalFrames, frameRate, laneWidth) {
    const rowCount = audioItems.reduce((count, item) => Math.max(count, item.row + 1), 0);
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
        const row = document.createElement('div');
        row.className = 'track-row';
        const label = document.createElement('div');
        label.className = 'track-label';
        label.style.setProperty('--track-color', '#a5f3fc');
        label.textContent = `🔊 Audio ${rowIndex + 1}`;
        const lane = document.createElement('div');
        lane.className = 'lane';
        lane.style.backgroundSize = `${laneWidth / (totalFrames / frameRate)}px 100%`;
        lane.addEventListener('click', event => {
            if (event.target.closest('.audio-bar, .audio-event')) return;
            const frame = frameFromPointer(lane, event.clientX, totalFrames);
            if (frame !== null) void sendCommand({ type: 'seek', frame });
        });
        const playhead = document.createElement('div');
        playhead.className = 'playhead';
        playhead.dataset.playhead = 'true';
        lane.appendChild(playhead);
        audioItems.filter(item => item.row === rowIndex).forEach(item => {
            const isMarker = item.kind === 'event' && !item.isLong;
            const clip = makeTimelineItem(
                isMarker ? 'audio-event' : `audio-bar${item.kind === 'event' ? ' audio-event-bar' : ''}`,
                isMarker ? '' : item.label,
                `${item.label} · frame ${item.startFrame}–${item.endFrame}`,
                item.startFrame,
                isMarker ? undefined : item.endFrame,
                totalFrames
            );
            clip.setAttribute('aria-label', `Audio ${item.label}`);
            bindAudioPreview(clip, item);
            lane.appendChild(clip);
        });
        row.append(label, lane);
        tracksContainer.appendChild(row);
    }
}

function updateLocalNarrationSelection(itemId, additive) {
    if (!additive) selectedNarrationItemIds.clear();
    if (additive && selectedNarrationItemIds.has(itemId)) {
        selectedNarrationItemIds.delete(itemId);
    } else {
        selectedNarrationItemIds.add(itemId);
    }
    document.querySelectorAll('.narration-bar').forEach(bar => {
        bar.classList.toggle(
            'selected',
            selectedNarrationItemIds.has(bar.dataset.narrationId)
        );
    });
    void sendCommand({ type: 'select-narration', itemId, additive });
}

function renderNarrationProjects(projects) {
    narrationProjectList.replaceChildren();
    projects.forEach(project => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'narration-project-option';
        button.textContent = `${project.title} · ${project.audioCount} MP3`;
        button.disabled = project.audioCount < 1;
        button.addEventListener('click', () => {
            void sendCommand({
                type: 'add-narration-title',
                title: project.title,
                startFrame: Math.round(snapshot?.positionFrame || 0)
            });
            narrationPicker.close();
        });
        narrationProjectList.appendChild(button);
    });
    narrationPickerStatus.textContent = projects.length
        ? 'Pilih judul untuk memasukkan MP3.'
        : 'Belum ada judul narasi siap dipakai.';
}

function openNarrationRemotePicker() {
    renderNarrationProjects(snapshot?.narrationProjects || []);
    narrationPickerStatus.textContent = 'Memuat daftar narasi dari editor...';
    narrationPicker.showModal();
    void sendCommand({ type: 'request-narration-library' });
}

function beginNarrationDrag(event, button, lane, item, totalFrames) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey) {
        updateLocalNarrationSelection(item.id, true);
        button.dataset.suppressClick = 'true';
        return;
    }
    if (!selectedNarrationItemIds.has(item.id)) {
        updateLocalNarrationSelection(item.id, false);
    }
    const draggedItems = (snapshot?.narrationItems || []).filter(candidate =>
        selectedNarrationItemIds.has(candidate.id)
    );
    const originalStarts = new Map(
        draggedItems.map(candidate => [candidate.id, candidate.startFrame])
    );
    const startX = event.clientX;
    let targetDelta = 0;
    let moved = false;
    let suppressClick = false;
    activeDrag = { type: 'narration', pointerId: event.pointerId };

    const onMove = moveEvent => {
        if (moveEvent.pointerId !== event.pointerId) return;
        if (Math.abs(moveEvent.clientX - startX) > 3) {
            moved = true;
            suppressClick = true;
        }
        if (!moved || lane.clientWidth <= 0) return;
        targetDelta = Math.round(
            (moveEvent.clientX - startX) / lane.clientWidth * totalFrames
        );
        targetDelta = Math.max(-Math.min(...originalStarts.values()), targetDelta);
        draggedItems.forEach(candidate => {
            const bar = document.querySelector(
                `.narration-bar[data-narration-id="${candidate.id}"]`
            );
            if (bar) {
                bar.style.left =
                    `${(originalStarts.get(candidate.id) + targetDelta) / totalFrames * 100}%`;
            }
        });
    };
    const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', cancel);
        activeDrag = null;
        button.dataset.suppressClick = suppressClick ? 'true' : '';
    };
    const finish = endEvent => {
        if (endEvent.pointerId !== event.pointerId) return;
        cleanup();
        if (!moved || targetDelta === 0) {
            void sendCommand({ type: 'seek', frame: item.startFrame });
        } else {
            void sendCommand({
                type: 'move-narrations',
                items: draggedItems.map(candidate => ({
                    id: candidate.id,
                    startFrame: originalStarts.get(candidate.id) + targetDelta
                }))
            });
        }
        applyPendingSnapshot();
    };
    const cancel = cancelEvent => {
        if (cancelEvent.pointerId !== event.pointerId) return;
        cleanup();
        applyPendingSnapshot();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
}

function appendNarrationRows(items, totalFrames, frameRate, laneWidth, state) {
    const allocated = allocateAudioRows(items.map(item => ({
        ...item,
        endFrame: item.startFrame + item.durationFrames
    })));
    const rowCount = Math.max(
        1,
        allocated.reduce((count, item) => Math.max(count, item.row + 1), 0)
    );
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
        const row = document.createElement('div');
        row.className = 'track-row narration-track-row';
        const label = document.createElement('div');
        label.className = 'track-label narration-track-label';
        label.style.setProperty('--track-color', '#a7f3d0');
        const name = document.createElement('span');
        name.textContent = rowIndex === 0 ? '🎙 Narasi' : `Narasi ${rowIndex + 1}`;
        label.appendChild(name);
        if (rowIndex === 0) {
            const addButton = document.createElement('button');
            addButton.type = 'button';
            addButton.className = 'row-action';
            addButton.textContent = '+';
            addButton.title = 'Buka pustaka narasi di editor utama';
            addButton.setAttribute('aria-label', 'Tambahkan narasi');
            addButton.addEventListener('click', event => {
                event.stopPropagation();
                openNarrationRemotePicker();
            });
            const refreshButton = document.createElement('button');
            refreshButton.type = 'button';
            refreshButton.className = 'row-action';
            refreshButton.textContent = '↻';
            refreshButton.title = 'Segarkan data layer narasi';
            refreshButton.setAttribute('aria-label', 'Segarkan narasi');
            refreshButton.addEventListener('click', event => {
                event.stopPropagation();
                void sendCommand({ type: 'refresh-narration-timeline' });
            });
            label.append(addButton, refreshButton);
        }
        const lane = document.createElement('div');
        lane.className = 'lane';
        lane.style.backgroundSize = `${laneWidth / (totalFrames / frameRate)}px 100%`;
        lane.addEventListener('click', event => {
            if (event.target.closest('.narration-bar')) return;
            const frame = frameFromPointer(lane, event.clientX, totalFrames);
            if (frame !== null) void sendCommand({ type: 'seek', frame });
        });
        const playhead = document.createElement('div');
        playhead.className = 'playhead';
        playhead.dataset.playhead = 'true';
        lane.appendChild(playhead);
        allocated.filter(item => item.row === rowIndex).forEach(item => {
            const bar = makeTimelineItem(
                `narration-bar${(state.selectedNarrationItemIds || []).includes(item.id) ? ' selected' : ''}`,
                item.label,
                `${item.title} · ${item.label}\n${item.description || 'Arahan animasi belum diisi'}\n` +
                    `Frame ${item.startFrame}–${item.endFrame} · ${(item.durationFrames / frameRate).toFixed(2)} dtk`,
                item.startFrame,
                item.endFrame,
                totalFrames
            );
            bar.dataset.narrationId = item.id;
            bar.title = `${item.title} · ${item.label}\n` +
                `Arahan animasi: ${item.description || 'belum diisi'}\n` +
                `Frame ${item.startFrame}–${item.endFrame} · ${(item.durationFrames / frameRate).toFixed(2)} dtk`;
            bar.addEventListener('pointerdown', event => {
                beginNarrationDrag(event, bar, lane, item, totalFrames);
            });
            bar.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                if (bar.dataset.suppressClick) {
                    bar.dataset.suppressClick = '';
                    return;
                }
                updateLocalNarrationSelection(item.id, false);
                void sendCommand({ type: 'seek', frame: item.startFrame });
            });
            lane.appendChild(bar);
        });
        row.append(label, lane);
        tracksContainer.appendChild(row);
    }
}

function bindAudioPreview(clip, item) {
    if (item.kind === 'event' && !item.isLong) {
        clip.addEventListener('click', async event => {
            event.preventDefault();
            event.stopPropagation();
            try {
                const engine = await audioEnginePromise;
                await engine.enable();
                engine.playCuePreview(item.sourceId);
            } catch (error) {
                setStatus(
                    `Preview audio gagal: ${(audioLoadError || error).message}`,
                    'error'
                );
            }
        });
        return;
    }

    let activePointerId = null;
    let generation = 0;
    let cuePreviewId = null;
    clip.addEventListener('pointerdown', async event => {
        if (event.button !== 0 || activePointerId !== null) return;
        event.preventDefault();
        event.stopPropagation();
        activePointerId = event.pointerId;
        const requestGeneration = ++generation;
        clip.setPointerCapture(event.pointerId);
        try {
            const engine = await audioEnginePromise;
            await engine.enable();
            if (requestGeneration !== generation || activePointerId !== event.pointerId) return;
            if (item.kind === 'layer') {
                engine.startLayerPreview(item.sourceId);
            } else {
                cuePreviewId = engine.startCuePreview(item.sourceId);
            }
        } catch (error) {
            activePointerId = null;
            setStatus(
                `Preview audio gagal: ${(audioLoadError || error).message}`,
                'error'
            );
        }
    });
    const stopPreview = event => {
        event.preventDefault();
        event.stopPropagation();
        if (activePointerId !== event.pointerId) return;
        activePointerId = null;
        generation++;
        void audioEnginePromise.then(engine => {
            if (item.kind === 'layer') {
                engine.stopLayerPreview(item.sourceId);
            } else if (cuePreviewId) {
                engine.stopCuePreview(cuePreviewId);
                cuePreviewId = null;
            }
        }).catch(error => {
            setStatus(`Preview audio gagal dihentikan: ${error.message}`, 'error');
        });
    };
    clip.addEventListener('pointerup', stopPreview);
    clip.addEventListener('pointercancel', stopPreview);
    clip.addEventListener('lostpointercapture', stopPreview);
    clip.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
    });
}

function layoutKey(state) {
    return JSON.stringify({
        totalFrames: state.totalFrames,
        tracks: state.tracks,
        clips: state.clips,
        audioItems: state.audioItems,
        narrationItems: state.narrationItems,
        animations: state.animations
    });
}

function render(state) {
    if (!state || !Array.isArray(state.tracks)) return;
    const nextLayoutSignature = layoutKey(state);
    if (activeDrag && nextLayoutSignature !== layoutSignature) {
        pendingSnapshot = state;
        return;
    }

    snapshot = state;
    if (narrationPicker.open && Array.isArray(state.narrationProjects)) {
        renderNarrationProjects(state.narrationProjects || []);
    }
    const isNewLayout = nextLayoutSignature !== layoutSignature;
    if (isNewLayout) {
        layoutSignature = nextLayoutSignature;
        const labelWidth = 168;
        const laneWidth = Math.max(700, timelineScroll.clientWidth - labelWidth - 28);
        timelineContent.style.width = `${labelWidth + laneWidth}px`;
        ruler.replaceChildren();
        tracksContainer.replaceChildren();
        const seconds = state.totalFrames / state.frameRate;
        const majorStep = seconds <= 24 ? 1 : seconds <= 120 ? 5 : 10;
        for (let time = 0; time <= seconds; time += majorStep) {
            const tick = document.createElement('div');
            tick.className = 'tick';
            tick.style.left = `${time / seconds * 100}%`;
            const text = document.createElement('span');
            text.textContent = `${time}s`;
            tick.appendChild(text);
            ruler.appendChild(tick);
        }
        const rulerPlayhead = document.createElement('div');
        rulerPlayhead.className = 'playhead';
        rulerPlayhead.dataset.playhead = 'true';
        ruler.appendChild(rulerPlayhead);
        state.tracks.forEach(track => {
            tracksContainer.appendChild(makeTrackRow(track, state, laneWidth));
        });
        appendAudioRows(state.audioItems || [], state.totalFrames, state.frameRate, laneWidth);
        appendNarrationRows(
            state.narrationItems || [],
            state.totalFrames,
            state.frameRate,
            laneWidth,
            state
        );
        emptyState.classList.add('hidden');
    }

    updatePlayhead(state);
    if (document.activeElement !== rangeStartInput) {
        rangeStartInput.value = String(state.rangeStartFrame);
    }
    if (document.activeElement !== rangeEndInput) {
        rangeEndInput.value = String(state.rangeEndFrame);
    }
    loopInput.checked = state.loopEnabled;
    playButton.textContent = state.playing ? '⏸ Pause' : '▶ Play';
    selectedNarrationItemIds = new Set(state.selectedNarrationItemIds || []);
    document.querySelectorAll('.narration-bar').forEach(bar => {
        bar.classList.toggle(
            'selected',
            selectedNarrationItemIds.has(bar.dataset.narrationId)
        );
    });
    deleteSelectionButton.disabled =
        !state.selectedKeyframe && !state.selectedClipId && !selectedNarrationItemIds.size;
    if (isNewLayout) {
        animationSelect.replaceChildren();
        (state.animations || []).forEach(animation => {
            const option = document.createElement('option');
            option.value = animation.id;
            option.textContent = `${animation.name} (${animation.frameSpan}f)`;
            animationSelect.appendChild(option);
        });
        if (animationSelect.options.length === 0) {
            const option = document.createElement('option');
            option.value = '';
            option.textContent = 'Pustaka klip kosong';
            animationSelect.appendChild(option);
        }
        animationSelect.disabled = !state.animations?.length;
        document.getElementById('add-clip').disabled = !state.animations?.length;
    }
    document.querySelectorAll('.keyframe').forEach(marker => {
        const selected = state.selectedKeyframe &&
            state.selectedKeyframe.objectName === marker.dataset.object &&
            Math.abs(state.selectedKeyframe.time - Number(marker.dataset.time)) < 0.0001;
        marker.classList.toggle('selected', Boolean(selected));
    });
    document.querySelectorAll('.clip').forEach(clip => {
        const selected = state.selectedClipId === clip.dataset.clipId;
        clip.classList.toggle('selected', Boolean(selected));
    });
}

function updatePlayhead(state) {
    const frame = Math.max(0, Math.min(state.totalFrames, state.positionFrame));
    const percent = frame / state.totalFrames * 100;
    document.querySelectorAll('[data-playhead]').forEach(playhead => {
        playhead.style.left = `${percent}%`;
    });
    timeDisplay.textContent =
        `${(frame / state.frameRate).toFixed(2)}s / ${(state.totalFrames / state.frameRate).toFixed(2)}s`;
    frameDisplay.textContent = `FR ${Math.round(frame)} / ${state.totalFrames}`;
}

function applyPendingSnapshot() {
    if (!pendingSnapshot) return;
    const next = pendingSnapshot;
    pendingSnapshot = null;
    render(next);
}

function handleResult(event) {
    const result = JSON.parse(event.data);
    pendingCommands.delete(result.requestId);
    if (result.ok) {
        setStatus(result.message || 'Perubahan tersimpan di editor utama.');
    } else {
        setStatus(result.error || 'Perubahan ditolak oleh editor utama.', 'error');
    }
}

function startTimelineConnection() {
    if (!token) {
        setStatus('URL tidak memiliki token akses.', 'error');
        return;
    }
    timelineEventSource = new EventSource(
        `/api/timeline-events?role=timeline&token=${encodeURIComponent(token)}`
    );
    timelineEventSource.addEventListener('timeline-welcome', event => {
        const welcome = JSON.parse(event.data);
        clientId = welcome.clientId;
        setStatus('Terhubung · menunggu snapshot timeline');
    });
    timelineEventSource.addEventListener('timeline-state', event => {
        render(JSON.parse(event.data));
        setStatus('Terhubung · perubahan tersinkron langsung');
    });
    timelineEventSource.addEventListener('timeline-result', handleResult);
    timelineEventSource.onopen = () => setStatus('Terhubung · menunggu editor utama');
    timelineEventSource.onerror = () => setStatus('Koneksi terputus; mencoba menghubungkan ulang...', 'error');
}

ruler.addEventListener('click', event => {
    const totalFrames = snapshot?.totalFrames;
    if (!totalFrames) return;
    const frame = frameFromPointer(ruler, event.clientX, totalFrames);
    if (frame !== null) void sendCommand({ type: 'seek', frame });
});

document.querySelectorAll('[data-command]').forEach(button => {
    button.addEventListener('click', () => {
        const type = button.dataset.command;
        if (type === 'toggle-play') {
            void sendCommand({ type: 'set-playing', playing: !snapshot?.playing });
        } else {
            void sendCommand({ type });
        }
    });
});

rangeStartInput.addEventListener('change', () => {
    void sendCommand({ type: 'set-range-start', frame: Number(rangeStartInput.value) });
});
rangeEndInput.addEventListener('change', () => {
    void sendCommand({ type: 'set-range-end', frame: Number(rangeEndInput.value) });
});
loopInput.addEventListener('change', () => {
    void sendCommand({ type: 'set-loop', enabled: loopInput.checked });
});
document.getElementById('add-clip').addEventListener('click', () => {
    if (animationSelect.value) {
        void sendCommand({
            type: 'add-clip',
            animationId: animationSelect.value,
            startFrame: Math.round(snapshot?.positionFrame || 0)
        });
    }
});
deleteSelectionButton.addEventListener('click', () => {
    if (selectedNarrationItemIds.size) {
        void sendCommand({
            type: 'delete-narrations',
            items: [...selectedNarrationItemIds].map(id => ({ id }))
        });
    } else if (snapshot?.selectedKeyframe) {
        void sendCommand({
            type: 'delete-keyframe',
            objectName: snapshot.selectedKeyframe.objectName,
            sourceTime: snapshot.selectedKeyframe.time
        });
    } else if (snapshot?.selectedClipId) {
        void sendCommand({ type: 'delete-clip', clipId: snapshot.selectedClipId });
    }
});
window.addEventListener('keydown', event => {
    const isTextEntry = ['INPUT', 'SELECT', 'TEXTAREA'].includes(
        document.activeElement.tagName
    );
    if (!isTextEntry && (event.ctrlKey || event.metaKey) &&
        event.key === 'Delete' && selectedNarrationItemIds.size) {
        event.preventDefault();
        void sendCommand({
            type: 'delete-narrations',
            items: [...selectedNarrationItemIds].map(id => ({ id }))
        });
        return;
    }
    if (!isTextEntry && (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'c' && selectedNarrationItemIds.size) {
        event.preventDefault();
        const selected = (snapshot?.narrationItems || []).filter(item =>
            selectedNarrationItemIds.has(item.id)
        );
        if (selected.length) {
            const earliestStartFrame = Math.min(...selected.map(item => item.startFrame));
            copiedNarrationItems = selected.map(item => ({
                title: item.title,
                sentenceId: item.sentenceId,
                offsetFrames: item.startFrame - earliestStartFrame
            }));
        }
        return;
    }
    if (!isTextEntry && (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'v' && copiedNarrationItems.length) {
        event.preventDefault();
        const playheadFrame = Math.round(snapshot?.positionFrame || 0);
        void sendCommand({
            type: 'duplicate-narrations',
            items: copiedNarrationItems.map(item => ({
                title: item.title,
                sentenceId: item.sentenceId,
                startFrame: playheadFrame + item.offsetFrames
            }))
        });
        return;
    }
    if (!isTextEntry && (event.key === 'Delete' || event.key === 'Backspace')) {
        deleteSelectionButton.click();
    }
});
window.addEventListener('resize', () => {
    if (snapshot) {
        layoutSignature = '';
        render(snapshot);
    }
});
document.getElementById('narration-picker-close').addEventListener('click', () => {
    narrationPicker.close();
});
window.addEventListener('beforeunload', () => {
    timelineEventSource?.close();
    void audioEnginePromise.then(engine => engine.dispose()).catch(error => {
        console.error('Gagal menutup preview audio timeline:', error);
    });
});

startTimelineConnection();
