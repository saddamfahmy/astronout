(function (global) {
    'use strict';

    const STORE_URL = '/api/character-animations';

    function create(options) {
        const {
            THREE,
            container,
            groups,
            boneLengths = { height: 1 },
            importBvhFrames,
            saveGlobalCorrections,
            onCorrectionsChange,
            onActivate,
            onSelectGroup,
            onAnimationChange
        } = options;
        if (!container || !Array.isArray(groups) || !groups.length) {
            throw new TypeError('Timeline karakter membutuhkan container dan daftar rig.');
        }

        const ui = {
            timelineToggle: container.querySelector('#animation-timeline-toggle'),
            timelineContent: container.querySelector('#animation-timeline-content'),
            animation: container.querySelector('#animation-clip'),
            name: container.querySelector('#animation-name'),
            play: container.querySelector('#animation-play'),
            previous: container.querySelector('#animation-previous'),
            next: container.querySelector('#animation-next'),
            time: container.querySelector('#animation-time'),
            timeLabel: container.querySelector('#animation-time-label'),
            ruler: container.querySelector('#animation-ruler'),
            layers: container.querySelector('#animation-layer-list'),
            layerContent: container.querySelector('#animation-layer-content'),
            playhead: container.querySelector('#animation-playhead'),
            group: container.querySelector('#animation-rig-group'),
            rotation: ['x', 'y', 'z'].map(axis =>
                container.querySelector(`#animation-rotation-${axis}`)
            ),
            deleteKeyframe: container.querySelector('#animation-delete-keyframe'),
            newAnimation: container.querySelector('#animation-new'),
            importBvh: container.querySelector('#animation-import-bvh'),
            importFbx: container.querySelector('#animation-import-fbx'),
            importFbxFile: container.querySelector('#animation-import-fbx-file'),
            save: container.querySelector('#animation-save'),
            status: container.querySelector('#animation-status'),
            correctionModeGlobal: container.querySelector('#rig-correction-mode-global'),
            correctionModeAnimation: container.querySelector('#rig-correction-mode-animation'),
            correctionPanel: container.querySelector('#rig-correction-panel'),
            selectedLayer: container.querySelector('#animation-selected-layer'),
            correctionSelectedLayer: container.querySelector('#rig-correction-selected-layer'),
            correctionRotation: ['x', 'y', 'z'].map(axis =>
                container.querySelector(`#rig-correction-rotation-${axis}`)
            ),
            correctionRotationValue: ['x', 'y', 'z'].map(axis =>
                container.querySelector(`#rig-correction-rotation-${axis}-value`)
            ),
            correctionPosition: ['x', 'y', 'z'].map(axis =>
                container.querySelector(`#rig-correction-position-${axis}`)
            ),
            correctionPositionValue: ['x', 'y', 'z'].map(axis =>
                container.querySelector(`#rig-correction-position-${axis}-value`)
            ),
            correctionLength: container.querySelector('#rig-correction-length'),
            correctionLengthValue: container.querySelector('#rig-correction-length-value'),
            correctionSave: container.querySelector('#rig-correction-save'),
            correctionReset: container.querySelector('#rig-correction-reset'),
            correctionStatus: container.querySelector('#rig-correction-status')
        };
        if (Object.values(ui).some(element => !element) ||
            ui.correctionRotation.some(element => !element) ||
            ui.correctionRotationValue.some(element => !element) ||
            ui.correctionPosition.some(element => !element) ||
            ui.correctionPositionValue.some(element => !element)) {
            throw new Error('Elemen kontrol timeline karakter tidak lengkap.');
        }

        const groupById = new Map(groups.map(group => [group.id, group]));
        if (groupById.size !== groups.length ||
            groups.some(group => !group.id || !group.object || !group.object.isObject3D)) {
            throw new Error('Daftar rig timeline harus memiliki ID unik dan objek Three.js.');
        }
        const targetBoneLengths = { ...boneLengths };
        if (!Number.isFinite(targetBoneLengths.height) || targetBoneLengths.height <= 0 ||
            groups.some(group => {
                const lengthKey = group.positionLengthKey || 'height';
                return !Number.isFinite(targetBoneLengths[lengthKey]) ||
                    targetBoneLengths[lengthKey] <= 0;
            })) {
            throw new Error('Data panjang tulang untuk retarget animasi tidak valid.');
        }
        let store = { version: 1, animations: [] };
        let activeAnimation = null;
        let currentTime = 0;
        let animationFrame = null;
        let playStartedAt = 0;
        let playStartedTime = 0;
        let activated = false;
        let isDirty = false;
        let storeReady = Promise.resolve();
        let selectedKeyframeTime = null;
        let selectedKeyframeGroupId = null;
        let correctionMode = 'animation';
        let shiftHeld = false;
        let globalCorrections = {};
        let globalCorrectionsDirty = false;
        let globalCorrectionsReady = false;
        const baseTransforms = new Map(groups.map(({ id, object }) => [
            id,
            {
                position: object.position.clone(),
                quaternion: object.quaternion.clone()
            }
        ]));
        const baseScales = new Map(groups.map(({ id, object }) => [id, object.scale.clone()]));
        const appliedCorrections = new Map();
        const appliedPositionOffsets = new Map();
        globalCorrections = normalizeCorrectionMap(options.globalCorrections || {});
        globalCorrectionsReady = Object.prototype.hasOwnProperty.call(options, 'globalCorrections');

        function setStatus(message, isError = false) {
            ui.status.textContent = message;
            ui.status.classList.toggle('text-red-700', isError);
            ui.status.classList.toggle('text-slate-600', !isError);
        }

        function notifyAnimationChange() {
            if (typeof onAnimationChange === 'function') onAnimationChange(activeAnimation);
        }

        function takeControl() {
            if (activated) return;
            activated = true;
            if (typeof onActivate === 'function') onActivate();
        }

        function normalizeCorrection(value) {
            const correction = {
                rotation: [0, 0, 0],
                position: [0, 0, 0],
                lengthScale: 100
            };
            if (value === undefined || value === null) return correction;
            if (typeof value !== 'object' || Array.isArray(value)) {
                throw new Error('Data koreksi rig harus berupa objek.');
            }
            ['rotation', 'position'].forEach(property => {
                if (value[property] === undefined) return;
                const maximum = property === 'rotation' ? 3600 : 1000;
                if (!Array.isArray(value[property]) || value[property].length !== 3 ||
                    value[property].some(number =>
                        !Number.isFinite(number) || Math.abs(number) > maximum
                    )) {
                    throw new Error(`Nilai ${property} koreksi rig tidak valid.`);
                }
                correction[property] = [...value[property]];
            });
            if (value.lengthScale !== undefined) {
                if (!Number.isFinite(value.lengthScale) ||
                    value.lengthScale < 10 || value.lengthScale > 300) {
                    throw new Error('Panjang tulang harus berada antara 10% dan 300%.');
                }
                correction.lengthScale = value.lengthScale;
            }
            return correction;
        }

        function normalizeCorrectionMap(value) {
            if (value === undefined || value === null) return {};
            if (typeof value !== 'object' || Array.isArray(value) ||
                Object.keys(value).length > 100) {
                throw new Error('Daftar koreksi rig tidak valid.');
            }
            return Object.fromEntries(Object.entries(value).map(([id, correction]) => [
                id,
                normalizeCorrection(correction)
            ]));
        }

        function getCorrectionLayers(id, animation = activeAnimation) {
            return {
                global: normalizeCorrection(globalCorrections[id]),
                animation: normalizeCorrection(
                    animation && animation.rigCorrections && animation.rigCorrections[id]
                )
            };
        }

        function correctionQuaternion(correction) {
            const angles = correction.rotation.map(THREE.MathUtils.degToRad);
            return new THREE.Quaternion().setFromEuler(
                new THREE.Euler(angles[0], angles[1], angles[2], 'XYZ')
            );
        }

        function rootOffsetToParent(group, offsetInRootCm) {
            const root = groupById.get('root').object;
            root.updateMatrixWorld(true);
            const rootOrigin = root.getWorldPosition(new THREE.Vector3());
            const worldOffset = root.localToWorld(
                new THREE.Vector3(...offsetInRootCm).multiplyScalar(0.01)
            ).sub(rootOrigin);
            const parent = group.object.parent;
            if (!parent) return worldOffset;
            parent.updateMatrixWorld(true);
            const parentOrigin = parent.getWorldPosition(new THREE.Vector3());
            return parent.worldToLocal(parentOrigin.add(worldOffset));
        }

        function captureBaseTransform(group) {
            const applied = appliedCorrections.get(group.id) || getCorrectionLayers(group.id);
            const globalCorrection = applied.global;
            const animationCorrection = applied.animation;
            const position = group.object.position.clone();
            const appliedOffset = appliedPositionOffsets.get(group.id);
            if (appliedOffset) position.sub(appliedOffset);
            const quaternion = group.object.quaternion.clone()
                .multiply(correctionQuaternion(animationCorrection).invert())
                .multiply(correctionQuaternion(globalCorrection).invert())
                .normalize();
            return {
                position: position.toArray(),
                quaternion: quaternion.toArray()
            };
        }

        function capturePose() {
            const pose = {};
            groups.forEach(group => {
                pose[group.id] = captureBaseTransform(group);
            });
            return pose;
        }

        function applyRigCorrections(animation = activeAnimation) {
            groups.forEach(group => {
                const { global: globalCorrection, animation: animationCorrection } =
                    getCorrectionLayers(group.id, animation);
                appliedCorrections.set(group.id, {
                    global: globalCorrection,
                    animation: animationCorrection
                });
                const offsetInRoot = new THREE.Vector3(...globalCorrection.position)
                    .add(new THREE.Vector3(...animationCorrection.position))
                    .toArray();
                const offset = rootOffsetToParent(group, offsetInRoot);
                appliedPositionOffsets.set(group.id, offset.clone());
                group.object.position.add(offset);
                group.object.quaternion
                    .multiply(correctionQuaternion(globalCorrection))
                    .multiply(correctionQuaternion(animationCorrection))
                    .normalize();
                const scale = baseScales.get(group.id).clone();
                const lengthScale = globalCorrection.lengthScale *
                    animationCorrection.lengthScale / 10000;
                if (group.lengthAxis === 'all') {
                    scale.multiplyScalar(lengthScale);
                } else {
                    const axis = group.lengthAxis || 'y';
                    scale[axis] *= lengthScale;
                }
                group.object.scale.copy(scale);
            });
            if (groups[0]) groups[0].object.updateMatrixWorld(true);
        }

        function applyPose(pose) {
            if (!pose || typeof pose !== 'object') return;
            groups.forEach(group => {
                const { id, object } = group;
                const transform = pose[id] || baseTransforms.get(id);
                if (!transform) return;
                if (Array.isArray(transform.position) && transform.position.length === 3) {
                    object.position.fromArray(transform.position);
                }
                if (Array.isArray(transform.quaternion) && transform.quaternion.length === 4) {
                    object.quaternion.fromArray(transform.quaternion).normalize();
                }
            });
            applyRigCorrections();
        }

        function retargetAnimationToCharacter(animation) {
            const sourceLengths = animation.boneLengths;
            if (sourceLengths) {
                const sourceBoneIds = Object.keys(sourceLengths)
                    .filter(id => id !== 'height')
                    .sort();
                const targetBoneIds = Object.keys(targetBoneLengths)
                    .filter(id => id !== 'height')
                    .sort();
                if (sourceBoneIds.length !== targetBoneIds.length ||
                    sourceBoneIds.some((id, index) => id !== targetBoneIds[index])) {
                    throw new Error(
                        `Rig animasi "${animation.name}" tidak kompatibel dengan karakter ini.`
                    );
                }
            }
            animation.keyframes.forEach(keyframe => {
                groups.forEach(group => {
                    if (group.legacyId && group.legacyId !== group.id &&
                        keyframe.pose[group.legacyId] !== undefined) {
                        if (keyframe.pose[group.id] === undefined) {
                            keyframe.pose[group.id] = keyframe.pose[group.legacyId];
                        }
                        delete keyframe.pose[group.legacyId];
                    }
                    const transform = keyframe.pose[group.id];
                    if (!transform || !Array.isArray(transform.position) ||
                        !sourceLengths) return;
                    const lengthKey = group.positionLengthKey || 'height';
                    const sourceLength = sourceLengths[lengthKey];
                    const targetLength = targetBoneLengths[lengthKey];
                    if (!Number.isFinite(sourceLength) || sourceLength <= 0) {
                        throw new Error(
                            `Panjang tulang "${lengthKey}" tidak ditemukan pada animasi "${animation.name}".`
                        );
                    }
                    const ratio = targetLength / sourceLength;
                    transform.position = transform.position.map(value => value * ratio);
                });
            });
            animation.boneLengths = { ...targetBoneLengths };
            if (animation.rigCorrections !== undefined) {
                animation.rigCorrections = normalizeCorrectionMap(animation.rigCorrections);
            }
        }

        function arraysMatch(first, second, tolerance = 1e-5) {
            if (first == null || second == null) return first == null && second == null;
            return Array.isArray(first) && Array.isArray(second) &&
                first.length === second.length &&
                first.every((value, index) => Math.abs(value - second[index]) <= tolerance);
        }

        function transformsMatch(first, second) {
            if (!first || !second) return false;
            const positionMatches = arraysMatch(first.position, second.position);
            const firstRotation = first.quaternion;
            const secondRotation = second.quaternion;
            let rotationMatches = firstRotation == null && secondRotation == null;
            if (Array.isArray(firstRotation) && Array.isArray(secondRotation) &&
                firstRotation.length === 4 && secondRotation.length === 4) {
                const dot = firstRotation.reduce(
                    (total, value, index) => total + value * secondRotation[index],
                    0
                );
                rotationMatches = 1 - Math.min(1, Math.abs(dot)) <= 1e-6;
            }
            return positionMatches && rotationMatches;
        }

        function sparsePose(pose, previousPose) {
            const result = {};
            groups.forEach(({ id }) => {
                const transform = pose[id];
                if (transform && (!previousPose || !transformsMatch(transform, previousPose[id]))) {
                    result[id] = transform;
                }
            });
            return result;
        }

        function findKeyframe(time) {
            if (!activeAnimation || !activeAnimation.keyframes.length) return null;
            const frames = activeAnimation.keyframes;
            let beforeIndex = 0;
            let afterIndex = frames.length - 1;
            for (let index = 0; index < frames.length; index++) {
                if (frames[index].time <= time) beforeIndex = index;
                if (frames[index].time >= time) {
                    afterIndex = index;
                    break;
                }
            }
            const pose = {};
            groups.forEach(({ id }) => {
                let first = null;
                let second = null;
                let firstIndex = -1;
                let secondIndex = -1;
                for (let index = beforeIndex; index >= 0; index--) {
                    if (frames[index].pose[id]) {
                        first = frames[index].pose[id];
                        firstIndex = index;
                        break;
                    }
                }
                for (let index = afterIndex; index < frames.length; index++) {
                    if (frames[index].pose[id]) {
                        second = frames[index].pose[id];
                        secondIndex = index;
                        break;
                    }
                }
                if (!first) {
                    first = second;
                    firstIndex = secondIndex;
                }
                if (!second) {
                    second = first;
                    secondIndex = firstIndex;
                }
                if (!first || !second) return;
                const groupSpan = frames[secondIndex].time - frames[firstIndex].time;
                const groupAmount = groupSpan > 0
                    ? THREE.MathUtils.clamp(
                        (time - frames[firstIndex].time) / groupSpan,
                        0,
                        1
                    )
                    : 0;
                const transform = {};
                const firstPosition = first.position || second.position;
                const secondPosition = second.position || firstPosition;
                if (firstPosition && secondPosition) {
                    transform.position = firstPosition.map((value, axis) =>
                        THREE.MathUtils.lerp(value, secondPosition[axis], groupAmount)
                    );
                }
                const startRotation = first.quaternion || second.quaternion;
                const endRotation = second.quaternion || startRotation;
                if (startRotation && endRotation) {
                    const firstQuaternion = new THREE.Quaternion(...startRotation);
                    const secondQuaternion = new THREE.Quaternion(...endRotation);
                    transform.quaternion = firstQuaternion.slerp(secondQuaternion, groupAmount).toArray();
                }
                pose[id] = transform;
            });
            return pose;
        }

        function duration() {
            return activeAnimation ? Math.max(activeAnimation.duration, 1 / activeAnimation.fps) : 1;
        }

        function syncTimeControls() {
            const fps = activeAnimation ? activeAnimation.fps : 30;
            const frameCount = Math.max(1, Math.ceil(duration() * fps));
            ui.time.max = String(frameCount);
            ui.time.value = String(Math.round(currentTime * fps));
            ui.timeLabel.textContent = `${currentTime.toFixed(2)}s / ${duration().toFixed(2)}s`;
            updatePlayhead();
        }

        function renderMarkers() {
            ui.ruler.replaceChildren();
            ui.layers.replaceChildren();
            const totalDuration = duration();
            const lastSecond = Math.floor(totalDuration);
            for (let second = 0; second <= lastSecond; second++) {
                const tick = document.createElement('span');
                tick.className = 'absolute top-0 h-full border-l border-slate-400/50 pl-1';
                tick.style.left = `${(second / totalDuration) * 100}%`;
                tick.textContent = `${second}s`;
                ui.ruler.appendChild(tick);
            }

            groups.forEach(group => {
                const row = document.createElement('div');
                row.className = 'flex items-center gap-2 h-6 text-[10px]';
                const name = document.createElement('button');
                name.type = 'button';
                name.className = 'animation-layer-name w-44 flex-shrink-0 truncate text-left px-1 rounded hover:bg-indigo-100';
                name.dataset.groupId = group.id;
                name.textContent = group.label || group.id;
                name.title = group.label || group.id;
                name.addEventListener('click', () => {
                    selectGroup(group.id);
                });

                const lane = document.createElement('div');
                lane.className = 'animation-layer-lane relative flex-1 h-6 overflow-hidden cursor-crosshair';
                lane.dataset.groupId = group.id;
                lane.setAttribute('aria-label', `${group.label || group.id} keyframes`);
                const canvas = document.createElement('canvas');
                canvas.className = 'animation-layer-canvas';
                canvas.setAttribute('aria-hidden', 'true');
                lane.appendChild(canvas);
                row.append(name, lane);
                ui.layers.appendChild(row);
            });
            syncSelectedLayer();
            requestAnimationFrame(() => {
                drawLayerKeyframes();
                updatePlayhead();
            });
        }

        function syncSelectedLayer() {
            ui.layers.querySelectorAll('.animation-layer-name').forEach(button => {
                const selected = button.dataset.groupId === ui.group.value;
                button.classList.toggle('bg-indigo-100', selected);
                button.classList.toggle('font-bold', selected);
                button.setAttribute('aria-pressed', String(selected));
            });
        }

        function drawLayerKeyframes() {
            const keyframes = activeAnimation ? activeAnimation.keyframes : [];
            const totalDuration = duration();
            const pixelRatio = Math.min(global.devicePixelRatio || 1, 2);
            const rulerWidth = ui.ruler.getBoundingClientRect().width;
            ui.ruler.style.backgroundSize = `${Math.max(1, rulerWidth / totalDuration)}px 100%`;
            ui.layers.querySelectorAll('.animation-layer-lane').forEach(lane => {
                const canvas = lane.querySelector('canvas');
                const bounds = lane.getBoundingClientRect();
                const width = Math.max(1, Math.round(bounds.width));
                const height = 24;
                lane.style.backgroundSize = `${Math.max(1, width / totalDuration)}px 100%`;
                canvas.width = Math.round(width * pixelRatio);
                canvas.height = Math.round(height * pixelRatio);
                const context = canvas.getContext('2d');
                context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
                context.clearRect(0, 0, width, height);
                context.fillStyle = '#ff5e9c';
                let selectedMarker = null;
                keyframes.forEach(keyframe => {
                    if (!keyframe.pose[lane.dataset.groupId]) return;
                    const x = (keyframe.time / totalDuration) * width;
                    if (selectedKeyframeTime !== null &&
                        lane.dataset.groupId === selectedKeyframeGroupId &&
                        Math.abs(keyframe.time - selectedKeyframeTime) < 1e-6) {
                        selectedMarker = x;
                        return;
                    }
                    context.save();
                    context.translate(x, height / 2);
                    context.rotate(Math.PI / 4);
                    context.fillStyle = '#ff5e9c';
                    context.fillRect(-3, -3, 6, 6);
                    context.restore();
                });
                if (selectedMarker !== null) {
                    context.beginPath();
                    context.arc(selectedMarker, height / 2, 5, 0, Math.PI * 2);
                    context.fillStyle = '#fff4a8';
                    context.fill();
                    context.lineWidth = 2;
                    context.strokeStyle = '#1e142b';
                    context.stroke();
                    context.save();
                    context.translate(selectedMarker, height / 2);
                    context.rotate(Math.PI / 4);
                    context.fillStyle = '#ff5e9c';
                    context.fillRect(-2, -2, 4, 4);
                    context.restore();
                }
            });
        }

        function updatePlayhead() {
            const lane = ui.layers.querySelector('.animation-layer-lane');
            if (!lane) return;
            const contentBounds = ui.layerContent.getBoundingClientRect();
            const laneBounds = lane.getBoundingClientRect();
            const x = laneBounds.left - contentBounds.left +
                (currentTime / duration()) * laneBounds.width;
            ui.playhead.style.left = `${x}px`;
        }

        function scrubLayer(event, lane) {
            const bounds = lane.getBoundingClientRect();
            if (!bounds.width) return;
            const ratio = THREE.MathUtils.clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
            seek(ratio * duration(), false);
        }

        function selectGroup(groupId) {
            const group = groupById.get(groupId);
            if (!group) return;
            if (selectedKeyframeTime !== null) {
                selectedKeyframeTime = null;
                selectedKeyframeGroupId = null;
                drawLayerKeyframes();
            }
            ui.group.value = groupId;
            ui.correctionPanel.hidden = false;
            syncRotationInputs();
            syncRigCorrectionControls();
            syncSelectedLayer();
            if (typeof onSelectGroup === 'function') onSelectGroup(group);
        }

        function selectKeyframe(keyframe, groupId) {
            selectGroup(groupId);
            selectedKeyframeTime = keyframe.time;
            selectedKeyframeGroupId = groupId;
            seek(keyframe.time, true, true);
            drawLayerKeyframes();
        }

        function findLaneKeyframe(lane, clientX) {
            if (!activeAnimation) return null;
            const bounds = lane.getBoundingClientRect();
            let nearest = null;
            let nearestDistance = Infinity;
            activeAnimation.keyframes.forEach(keyframe => {
                if (!keyframe.pose[lane.dataset.groupId]) return;
                const x = bounds.left + (keyframe.time / duration()) * bounds.width;
                const distance = Math.abs(clientX - x);
                if (distance < nearestDistance) {
                    nearest = keyframe;
                    nearestDistance = distance;
                }
            });
            return nearest && nearestDistance <= 7 ? nearest : null;
        }

        function startLayerScrub(event, lane) {
            event.preventDefault();
            takeControl();
            stop();
            scrubLayer(event, lane);
            const pointerId = event.pointerId;
            const onMove = moveEvent => {
                if (moveEvent.pointerId === pointerId) scrubLayer(moveEvent, lane);
            };
            const onUp = upEvent => {
                if (upEvent.pointerId !== pointerId) return;
                global.removeEventListener('pointermove', onMove);
                global.removeEventListener('pointerup', onUp);
                global.removeEventListener('pointercancel', onUp);
            };
            global.addEventListener('pointermove', onMove);
            global.addEventListener('pointerup', onUp);
            global.addEventListener('pointercancel', onUp);
        }

        function syncRotationInputs() {
            const group = groupById.get(ui.group.value);
            if (!group) return;
            const values = group.object.rotation;
            ['x', 'y', 'z'].forEach((axis, index) => {
                ui.rotation[index].value = THREE.MathUtils.radToDeg(values[axis]).toFixed(1);
            });
        }

        function setCorrectionStatus(message, isError = false) {
            ui.correctionStatus.textContent = message;
            ui.correctionStatus.classList.toggle('text-red-700', isError);
            ui.correctionStatus.classList.toggle('text-slate-600', !isError);
        }

        function syncRigCorrectionControls() {
            const group = groupById.get(ui.group.value);
            if (!group) return;
            ui.selectedLayer.textContent = group.label || group.id;
            ui.correctionSelectedLayer.textContent = group.label || group.id;
            const animationMode = correctionMode === 'animation';
            const disabled = animationMode
                ? !activeAnimation
                : !globalCorrectionsReady;
            ui.correctionModeGlobal.setAttribute('aria-pressed', String(!animationMode));
            ui.correctionModeAnimation.setAttribute('aria-pressed', String(animationMode));
            ui.correctionModeGlobal.classList.toggle('bg-[#ffd54f]', !animationMode);
            ui.correctionModeGlobal.classList.toggle('bg-white', animationMode);
            ui.correctionModeAnimation.classList.toggle('bg-[#ffd54f]', animationMode);
            ui.correctionModeAnimation.classList.toggle('bg-white', !animationMode);
            ui.correctionModeAnimation.disabled = !activeAnimation;
            const correctionMap = animationMode
                ? activeAnimation && activeAnimation.rigCorrections || {}
                : globalCorrections;
            const correction = normalizeCorrection(correctionMap[group.id]);
            correction.rotation.forEach((value, index) => {
                ui.correctionRotation[index].value = String(value);
                ui.correctionRotation[index].disabled = disabled;
                ui.correctionRotationValue[index].textContent = `${value}°`;
            });
            correction.position.forEach((value, index) => {
                ui.correctionPosition[index].value = String(value);
                ui.correctionPosition[index].disabled = disabled;
                ui.correctionPositionValue[index].textContent =
                    `${Number(value).toFixed(1)} cm`;
            });
            ui.correctionLength.value = String(correction.lengthScale);
            ui.correctionLengthValue.textContent = `${correction.lengthScale}%`;
            ui.correctionLength.disabled = disabled;
            ui.correctionReset.disabled = disabled;
            ui.correctionSave.textContent = animationMode
                ? 'Simpan koreksi ke JSON animasi'
                : 'Simpan koreksi global';
            ui.correctionSave.disabled = disabled || (animationMode
                ? !isDirty
                : !globalCorrectionsDirty);
            if (animationMode) {
                setCorrectionStatus(
                    activeAnimation
                        ? `Koreksi khusus: ${activeAnimation.name}. Koreksi global tetap ikut diterapkan.`
                        : 'Pilih animasi untuk mengatur koreksi khusus klip.'
                );
            } else if (!globalCorrectionsReady) {
                setCorrectionStatus('Memuat koreksi global karakter…');
            } else if (!globalCorrectionsDirty) {
                setCorrectionStatus(activeAnimation
                    ? 'Mode global: koreksi disimpan ke karakter dan berlaku untuk semua klip. Pilih "Animasi aktif" agar koreksi masuk ke JSON klip ini saja.'
                    : 'Koreksi global aktif untuk semua klip.');
            }
        }

        function reapplyCurrentPose() {
            if (activeAnimation) {
                const pose = findKeyframe(currentTime);
                if (pose) applyPose(pose);
            } else if (typeof onCorrectionsChange === 'function') {
                const updated = onCorrectionsChange();
                if (updated !== true) applyPose(capturePose());
            } else {
                applyPose(capturePose());
            }
            syncRotationInputs();
        }

        function updateRigCorrection() {
            const group = groupById.get(ui.group.value);
            if (!group) return;
            const correction = {
                rotation: ui.correctionRotation.map(input => Number(input.value)),
                position: ui.correctionPosition.map(input => Number(input.value)),
                lengthScale: Number(ui.correctionLength.value)
            };
            try {
                const normalized = normalizeCorrection(correction);
                normalized.rotation.forEach((value, index) => {
                    ui.correctionRotationValue[index].textContent = `${value}°`;
                });
                normalized.position.forEach((value, index) => {
                    ui.correctionPositionValue[index].textContent =
                        `${Number(value).toFixed(1)} cm`;
                });
                ui.correctionLengthValue.textContent = `${normalized.lengthScale}%`;
                const isDefault = normalized.rotation.every(value => value === 0) &&
                    normalized.position.every(value => value === 0) &&
                    normalized.lengthScale === 100;
                if (correctionMode === 'global') {
                    globalCorrections = { ...globalCorrections };
                    if (isDefault) delete globalCorrections[group.id];
                    else globalCorrections[group.id] = normalized;
                    globalCorrectionsDirty = true;
                } else {
                    if (!activeAnimation) return;
                    const corrections = { ...activeAnimation.rigCorrections };
                    if (isDefault) delete corrections[group.id];
                    else corrections[group.id] = normalized;
                    activeAnimation.rigCorrections = corrections;
                    isDirty = true;
                    ui.save.disabled = false;
                }
                ui.correctionSave.disabled = false;
                reapplyCurrentPose();
                setCorrectionStatus(correctionMode === 'global'
                    ? 'Koreksi global berubah live. Simpan koreksi global untuk menyimpan perubahan.'
                    : 'Koreksi klip berubah live. Simpan JSON untuk menyimpan perubahan.');
            } catch (error) {
                setCorrectionStatus(error.message, true);
            }
        }

        function updateRigRotationFromSlider(event) {
            const input = event.currentTarget;
            if (shiftHeld) {
                input.value = String(Math.round(Number(input.value) / 90) * 90);
            }
            updateRigCorrection();
        }

        function resetRigCorrection() {
            const group = groupById.get(ui.group.value);
            if (!group) return;
            const map = correctionMode === 'global'
                ? { ...globalCorrections }
                : { ...(activeAnimation && activeAnimation.rigCorrections) };
            if (!Object.prototype.hasOwnProperty.call(map, group.id)) {
                setCorrectionStatus('Tidak ada koreksi pada bagian rig ini di lapisan terpilih.');
                return;
            }
            delete map[group.id];
            if (correctionMode === 'global') {
                globalCorrections = map;
                globalCorrectionsDirty = true;
                ui.correctionSave.disabled = false;
            } else if (activeAnimation) {
                activeAnimation.rigCorrections = map;
                isDirty = true;
                ui.save.disabled = false;
                ui.correctionSave.disabled = false;
            } else {
                return;
            }
            syncRigCorrectionControls();
            reapplyCurrentPose();
            setCorrectionStatus(
                `Koreksi ${correctionMode === 'global' ? 'global' : 'klip'} pada bagian rig terpilih dihapus.`
            );
        }

        async function saveRigCorrection() {
            if (correctionMode === 'animation') {
                const animationName = activeAnimation ? activeAnimation.name : 'aktif';
                const saved = await saveStore();
                syncRigCorrectionControls();
                setCorrectionStatus(saved
                    ? `Koreksi klip "${animationName}" tersimpan di JSON.`
                    : 'Koreksi klip belum tersimpan. Periksa status animasi dan coba simpan JSON lagi.',
                !saved);
                return;
            }
            if (typeof saveGlobalCorrections !== 'function') {
                setCorrectionStatus('Penyimpanan koreksi global tidak tersedia.', true);
                return;
            }
            ui.correctionSave.disabled = true;
            try {
                const saved = await saveGlobalCorrections(normalizeCorrectionMap(globalCorrections));
                if (saved === false) throw new Error('Server menolak penyimpanan koreksi global.');
                globalCorrectionsDirty = false;
                setCorrectionStatus('Koreksi global disimpan untuk karakter ini.');
            } catch (error) {
                setCorrectionStatus(`Koreksi global gagal disimpan: ${error.message}`, true);
            } finally {
                syncRigCorrectionControls();
            }
        }

        function applyRotationFromInputs() {
            const degrees = ui.rotation.map(input =>
                input.value.trim() === '' ? NaN : Number(input.value)
            );
            if (!degrees.every(Number.isFinite)) {
                setStatus('Masukkan sudut X, Y, dan Z yang valid untuk rotasi live.', true);
                return;
            }
            if (!activeAnimation) createAnimation();
            const group = groupById.get(ui.group.value);
            if (!group) return;

            stop();
            takeControl();
            const time = snapTime(currentTime);
            const previousPose = findKeyframe(time);
            if (previousPose) applyPose(previousPose);
            currentTime = time;
            group.object.rotation.set(...degrees.map(THREE.MathUtils.degToRad));

            const transform = captureBaseTransform(group);
            const existingIndex = activeAnimation.keyframes.findIndex(keyframe =>
                Math.abs(keyframe.time - time) < 1e-6
            );
            const changed = !previousPose ||
                !transformsMatch(transform, previousPose[group.id]);
            if (changed) {
                if (existingIndex >= 0) {
                    activeAnimation.keyframes[existingIndex].pose[group.id] = transform;
                } else {
                    activeAnimation.keyframes.push({ time, pose: { [group.id]: transform } });
                    activeAnimation.keyframes.sort((first, second) => first.time - second.time);
                }
                activeAnimation.duration = Math.max(activeAnimation.duration, time);
                isDirty = true;
            }
            const hasGroupKeyframe = existingIndex >= 0 &&
                activeAnimation.keyframes[existingIndex].pose[group.id];
            selectedKeyframeTime = changed || hasGroupKeyframe ? time : null;
            selectedKeyframeGroupId = selectedKeyframeTime === null ? null : group.id;
            syncTimeControls();
            syncRotationInputs();
            drawLayerKeyframes();
            setStatus(changed
                ? `Rotasi ${group.label || group.id} dan keyframe ${time.toFixed(2)}s diperbarui live. Simpan JSON untuk menyimpan perubahan.`
                : `Rotasi ${group.label || group.id} sudah sesuai pose timeline.`);
        }

        function syncAnimationControls() {
            const selectedId = activeAnimation && activeAnimation.id;
            ui.animation.replaceChildren();
            store.animations.forEach(animation => {
                const option = document.createElement('option');
                option.value = animation.id;
                option.textContent = animation.name;
                ui.animation.appendChild(option);
            });
            if (activeAnimation && !store.animations.some(animation => animation.id === selectedId)) {
                const option = document.createElement('option');
                option.value = activeAnimation.id;
                option.textContent = activeAnimation.name;
                ui.animation.appendChild(option);
            }
            if (selectedId) ui.animation.value = selectedId;
            if (activeAnimation) {
                ui.name.value = activeAnimation.name;
                currentTime = THREE.MathUtils.clamp(currentTime, 0, duration());
                const pose = findKeyframe(currentTime);
                if (pose) applyPose(pose);
            }
            syncTimeControls();
            renderMarkers();
            syncRotationInputs();
            syncRigCorrectionControls();
        }

        function seek(time, shouldActivate = true, preserveSelection = false) {
            stop();
            if (!preserveSelection && selectedKeyframeTime !== null) {
                selectedKeyframeTime = null;
                selectedKeyframeGroupId = null;
                drawLayerKeyframes();
            }
            if (!activeAnimation) return;
            if (shouldActivate) takeControl();
            currentTime = THREE.MathUtils.clamp(time, 0, duration());
            const pose = findKeyframe(currentTime);
            if (pose) applyPose(pose);
            syncTimeControls();
            syncRotationInputs();
        }

        function stop() {
            if (animationFrame !== null) {
                cancelAnimationFrame(animationFrame);
                animationFrame = null;
            }
            ui.play.textContent = '▶ Putar';
        }

        function tick(timestamp) {
            if (!activeAnimation) {
                stop();
                return;
            }
            const totalDuration = duration();
            currentTime = (playStartedTime + (timestamp - playStartedAt) / 1000) % totalDuration;
            const pose = findKeyframe(currentTime);
            if (pose) applyPose(pose);
            syncTimeControls();
            syncRotationInputs();
            animationFrame = requestAnimationFrame(tick);
        }

        function play() {
            if (!activeAnimation) return;
            takeControl();
            stop();
            playStartedAt = performance.now();
            playStartedTime = currentTime;
            ui.play.textContent = '❚❚ Jeda';
            animationFrame = requestAnimationFrame(tick);
        }

        function snapTime(time) {
            const fps = activeAnimation ? activeAnimation.fps : 30;
            return Math.max(0, Math.round(time * fps) / fps);
        }

        function createAnimation(activate = true) {
            stop();
            if (activate) takeControl();
            const animation = {
                id: `anim-${global.crypto && global.crypto.randomUUID
                    ? global.crypto.randomUUID().replace(/-/g, '')
                    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`,
                name: `Animasi ${store.animations.length + 1}`,
                duration: 4,
                fps: 30,
                boneLengths: { ...targetBoneLengths },
                keyframes: [{ time: 0, pose: capturePose() }]
            };
            activeAnimation = animation;
            currentTime = 0;
            selectedKeyframeTime = null;
            selectedKeyframeGroupId = null;
            isDirty = true;
            syncAnimationControls();
            notifyAnimationChange();
            setStatus('Animasi baru dibuat. Ubah nama atau pose, lalu simpan ke JSON.');
        }

        function removeKeyframe() {
            if (!activeAnimation || activeAnimation.keyframes.length <= 1) {
                setStatus('Animasi harus memiliki setidaknya satu keyframe.', true);
                return;
            }
            stop();
            takeControl();
            const index = activeAnimation.keyframes.findIndex(item =>
                Math.abs(item.time - currentTime) < 1e-6
            );
            if (index < 0) {
                setStatus('Tidak ada keyframe pada waktu ini.', true);
                return;
            }
            activeAnimation.keyframes.splice(index, 1);
            selectedKeyframeTime = null;
            selectedKeyframeGroupId = null;
            activeAnimation.duration = Math.max(
                activeAnimation.keyframes[activeAnimation.keyframes.length - 1].time,
                1 / activeAnimation.fps
            );
            currentTime = Math.min(currentTime, activeAnimation.duration);
            isDirty = true;
            syncAnimationControls();
            setStatus('Keyframe dihapus sementara. Tekan "Simpan JSON" untuk menyimpan perubahan.');
        }

        function animationFilenameKey(name) {
            let baseName = String(name).trim().normalize('NFKC')
                .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
                .replace(/[. ]+$/g, '')
                .slice(0, 100);
            if (!baseName) return '';
            if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(baseName)) {
                baseName = `_${baseName}`;
            }
            return `${baseName}.json`.toLocaleLowerCase();
        }

        async function saveStore() {
            if (!activeAnimation) return false;
            const name = ui.name.value.trim();
            if (!name || name.length > 100) {
                setStatus('Nama animasi harus berisi 1–100 karakter.', true);
                return false;
            }
            const filenameKey = animationFilenameKey(name);
            if (!filenameKey) {
                setStatus('Nama animasi tidak dapat dijadikan nama file.', true);
                return false;
            }
            const existingIndex = store.animations.findIndex(
                animation => animation.id === activeAnimation.id
            );
            const filenameCollisionIndex = store.animations.findIndex(
                animation => animation.id !== activeAnimation.id &&
                    animationFilenameKey(animation.name) === filenameKey
            );
            if (existingIndex >= 0 && filenameCollisionIndex >= 0) {
                setStatus(
                    'Nama file ini sudah dipakai animasi lain. Pilih animasi tersebut dari daftar untuk mengganti isinya.',
                    true
                );
                return false;
            }
            const replacingExisting = existingIndex >= 0 || filenameCollisionIndex >= 0;
            activeAnimation.name = name;
            activeAnimation.duration = Math.max(
                activeAnimation.duration,
                activeAnimation.keyframes[activeAnimation.keyframes.length - 1].time
            );
            if (existingIndex < 0 && filenameCollisionIndex >= 0) {
                activeAnimation.id = store.animations[filenameCollisionIndex].id;
                store.animations[filenameCollisionIndex] = activeAnimation;
            } else if (existingIndex < 0) {
                store.animations.push(activeAnimation);
            } else {
                store.animations[existingIndex] = activeAnimation;
            }
            ui.save.disabled = true;
            try {
                const response = await fetch(STORE_URL, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(store)
                });
                const responseText = await response.text();
                let result;
                try {
                    result = responseText ? JSON.parse(responseText) : {};
                } catch (error) {
                    if (response.status === 405) {
                        throw new Error(
                            'Server yang berjalan belum mendukung penyimpanan animasi. Restart server.js lalu coba lagi.'
                        );
                    }
                    if (!response.ok) {
                        throw new Error(
                            `HTTP ${response.status}: ${responseText || response.statusText}`
                        );
                    }
                    throw new Error(`Respons server bukan JSON: ${error.message}`);
                }
                if (!response.ok) {
                    throw new Error(result.error || `HTTP ${response.status}`);
                }
                isDirty = false;
                syncAnimationControls();
                const fileName = result.files && result.files[activeAnimation.id];
                setStatus(
                    `Animasi "${name}" ${replacingExisting ? 'menggantikan file lama' : 'tersimpan'} di animations/${fileName || `${name}.json`}.`
                );
                return true;
            } catch (error) {
                isDirty = true;
                setStatus(`Animasi gagal disimpan: ${error.message}`, true);
                return false;
            } finally {
                ui.save.disabled = false;
            }
        }

        async function loadStore() {
            try {
                const response = await fetch(STORE_URL);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const result = await response.json();
                if (!result || result.version !== 1 || !Array.isArray(result.animations)) {
                    throw new Error('Format file animasi karakter tidak valid.');
                }
                result.animations.forEach(retargetAnimationToCharacter);
                store = result;
                activeAnimation = store.animations[0] || null;
                selectedKeyframeTime = null;
                selectedKeyframeGroupId = null;
                if (activeAnimation) {
                    currentTime = 0;
                    syncAnimationControls();
                    notifyAnimationChange();
                    setStatus(`Memuat "${activeAnimation.name}" dari JSON.`);
                } else {
                    createAnimation(false);
                    isDirty = false;
                    setStatus('Belum ada animasi tersimpan. Buat keyframe lalu simpan JSON.');
                }
            } catch (error) {
                setStatus(`Animasi gagal dimuat: ${error.message}`, true);
            }
        }

        async function importFrames(options = {}) {
            const sourceType = options.sourceType || 'BVH';
            const loadClip = options.loadClip ||
                (typeof importBvhFrames === 'function' ? importBvhFrames : null);
            if (typeof loadClip !== 'function') {
                setStatus('Fungsi impor BVH tidak tersedia.', true);
                return false;
            }
            ui.importBvh.disabled = true;
            ui.importFbx.disabled = true;
            const previousTime = currentTime;
            const shouldResume = Boolean(options.preserveTime && animationFrame !== null);
            stop();
            try {
                await storeReady;
                const clip = await loadClip();
                if (!clip || !Array.isArray(clip.frames) || !clip.frames.length) {
                    throw new Error(`Tidak ada frame ${sourceType} untuk diimpor.`);
                }
                const fps = Math.max(1, Math.min(120, Math.round(clip.fps || 30)));
                let previousPose = null;
                const keyframes = [];
                clip.frames.forEach((pose, index) => {
                    const sparse = sparsePose(pose, previousPose);
                    previousPose = pose;
                    if (Object.keys(sparse).length) {
                        keyframes.push({ time: index / fps, pose: sparse });
                    }
                });
                const source = String(clip.source || clip.name || sourceType).slice(0, 200);
                const existing = (activeAnimation && activeAnimation.source === source
                    ? activeAnimation
                    : null) || store.animations.find(animation => animation.source === source);
                const baseName = `${clip.name || sourceType} · keyframe`.slice(0, 100);
                let name = baseName;
                let suffix = 2;
                while (!existing && store.animations.some(animation =>
                    animation.name.toLocaleLowerCase() === name.toLocaleLowerCase()
                )) {
                    const ending = ` ${suffix++}`;
                    name = `${baseName.slice(0, 100 - ending.length)}${ending}`;
                }
                const animation = {
                    id: existing ? existing.id : `anim-${global.crypto && global.crypto.randomUUID
                        ? global.crypto.randomUUID().replace(/-/g, '')
                        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`}`,
                    name: existing ? existing.name : name,
                    duration: Math.max((clip.frames.length - 1) / fps, 1 / fps),
                    fps,
                    source,
                    boneLengths: { ...targetBoneLengths },
                    ...(existing && existing.calibrationScales
                        ? { calibrationScales: { ...existing.calibrationScales } }
                        : {}),
                    ...(existing && existing.rigCorrections
                        ? { rigCorrections: normalizeCorrectionMap(existing.rigCorrections) }
                        : {}),
                    keyframes
                };
                activeAnimation = animation;
                currentTime = options.preserveTime
                    ? Math.min(previousTime, duration())
                    : 0;
                selectedKeyframeTime = null;
                selectedKeyframeGroupId = null;
                isDirty = true;
                takeControl();
                syncAnimationControls();
                notifyAnimationChange();
                ui.save.disabled = false;
                setStatus(`${keyframes.length} keyframe dari ${sourceType} ${animation.source} masuk ke layer rig. Simpan JSON untuk menyimpan perubahan.`);
                if (options.save) await saveStore();
                if (options.autoplay || shouldResume) play();
                return true;
            } catch (error) {
                setStatus(`Impor ${sourceType} ke keyframe gagal: ${error.message}`, true);
                return false;
            } finally {
                ui.importBvh.disabled = false;
                ui.importFbx.disabled = false;
            }
        }

        async function chooseFbxFile() {
            if (typeof options.importFbxFrames !== 'function') {
                setStatus('Fungsi impor FBX tidak tersedia.', true);
                return;
            }
            ui.importFbxFile.value = '';
            ui.importFbxFile.click();
        }

        async function importSelectedFbx() {
            const file = ui.importFbxFile.files && ui.importFbxFile.files[0];
            if (!file) return;
            await importFrames({
                sourceType: 'FBX',
                loadClip: () => options.importFbxFrames(file),
                autoplay: true
            });
        }

        groups.forEach(group => {
            const option = document.createElement('option');
            option.value = group.id;
            option.textContent = group.label || group.id;
            ui.group.appendChild(option);
        });
        ui.animation.addEventListener('change', () => {
            stop();
            activeAnimation = store.animations.find(item => item.id === ui.animation.value) || null;
            currentTime = 0;
            selectedKeyframeTime = null;
            selectedKeyframeGroupId = null;
            if (activeAnimation) takeControl();
            syncAnimationControls();
            notifyAnimationChange();
        });
        ui.correctionModeGlobal.addEventListener('click', () => {
            correctionMode = 'global';
            syncRigCorrectionControls();
        });
        ui.correctionModeAnimation.addEventListener('click', () => {
            if (!activeAnimation) return;
            correctionMode = 'animation';
            syncRigCorrectionControls();
        });
        global.addEventListener('keydown', event => {
            if (event.key === 'Shift') shiftHeld = true;
        });
        global.addEventListener('keyup', event => {
            if (event.key === 'Shift') shiftHeld = false;
        });
        global.addEventListener('blur', () => {
            shiftHeld = false;
        });
        ui.correctionRotation.forEach(input => {
            input.addEventListener('pointerdown', event => {
                shiftHeld = event.shiftKey;
            });
            input.addEventListener('pointermove', event => {
                shiftHeld = event.shiftKey;
            });
            input.addEventListener('input', updateRigRotationFromSlider);
        });
        ui.correctionPosition.forEach(input => {
            input.addEventListener('input', updateRigCorrection);
        });
        ui.correctionLength.addEventListener('input', updateRigCorrection);
        ui.correctionReset.addEventListener('click', resetRigCorrection);
        ui.correctionSave.addEventListener('click', saveRigCorrection);
        ui.timelineToggle.addEventListener('click', () => {
            const expanded = ui.timelineToggle.getAttribute('aria-expanded') === 'true';
            ui.timelineToggle.setAttribute('aria-expanded', String(!expanded));
            ui.timelineContent.hidden = expanded;
            ui.timelineToggle.textContent = expanded
                ? 'Tampilkan timeline'
                : 'Sembunyikan timeline';
        });
        ui.layers.addEventListener('pointerdown', event => {
            const lane = event.target.closest('.animation-layer-lane');
            if (!lane) return;
            const keyframe = findLaneKeyframe(lane, event.clientX);
            if (keyframe) selectKeyframe(keyframe, lane.dataset.groupId);
            else {
                selectGroup(lane.dataset.groupId);
                startLayerScrub(event, lane);
            }
        });
        ui.time.addEventListener('input', () => {
            seek(Number(ui.time.value) / (activeAnimation ? activeAnimation.fps : 30));
        });
        ui.play.addEventListener('click', () => {
            if (animationFrame !== null) stop();
            else play();
        });
        ui.previous.addEventListener('click', () => {
            if (!activeAnimation) return;
            const previous = activeAnimation.keyframes
                .slice()
                .reverse()
                .find(keyframe => keyframe.time < currentTime - 1e-6);
            seek(previous ? previous.time : 0);
        });
        ui.next.addEventListener('click', () => {
            if (!activeAnimation) return;
            const next = activeAnimation.keyframes.find(keyframe => keyframe.time > currentTime + 1e-6);
            seek(next ? next.time : duration());
        });
        ui.rotation.forEach(input => {
            input.addEventListener('input', applyRotationFromInputs);
        });
        ui.deleteKeyframe.addEventListener('click', removeKeyframe);
        ui.newAnimation.addEventListener('click', createAnimation);
        ui.importBvh.addEventListener('click', importFrames);
        ui.importFbx.addEventListener('click', chooseFbxFile);
        ui.importFbxFile.addEventListener('change', importSelectedFbx);
        ui.save.addEventListener('click', saveStore);

        ui.importBvh.disabled = true;
        ui.importFbx.disabled = typeof options.importFbxFrames !== 'function';
        syncRigCorrectionControls();
        storeReady = loadStore();
        global.addEventListener('resize', () => {
            drawLayerKeyframes();
            updatePlayhead();
        });
        return {
            pause: stop,
            importFrames,
            ready: () => storeReady,
            getActiveAnimation() {
                if (!activeAnimation) return null;
                return {
                    id: activeAnimation.id,
                    source: activeAnimation.source || '',
                    calibrationScales: activeAnimation.calibrationScales
                        ? { ...activeAnimation.calibrationScales }
                        : null
                };
            },
            getAnimationBySource(source) {
                const animation = activeAnimation && activeAnimation.source === source
                    ? activeAnimation
                    : store.animations.find(item => item.source === source);
                return animation
                    ? {
                        id: animation.id,
                        source: animation.source || '',
                        calibrationScales: animation.calibrationScales
                            ? { ...animation.calibrationScales }
                            : null
                    }
                    : null;
            },
            setGlobalCorrections(corrections) {
                globalCorrections = normalizeCorrectionMap(corrections);
                globalCorrectionsReady = true;
                globalCorrectionsDirty = false;
                reapplyCurrentPose();
                syncRigCorrectionControls();
            },
            getGlobalCorrections() {
                return normalizeCorrectionMap(globalCorrections);
            },
            applyCorrectionsForSource(source) {
                const animation = activeAnimation && activeAnimation.source === source
                    ? activeAnimation
                    : store.animations.find(item => item.source === source);
                applyRigCorrections(animation || null);
            },
            setActiveCalibrationScales(scales) {
                if (!activeAnimation || !scales || typeof scales !== 'object') return false;
                activeAnimation.calibrationScales = { ...scales };
                isDirty = true;
                ui.save.disabled = false;
                return true;
            },
            isPlaying: () => animationFrame !== null,
            setBvhAvailable(available) {
                ui.importBvh.disabled = !available;
            },
            isDirty: () => isDirty
        };
    }

    global.CharacterAnimationTimeline = Object.freeze({ create });
})(window);
