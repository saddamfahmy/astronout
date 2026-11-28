(function (global) {
  function parseNumbers(text) {
    return text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(Number);
  }

  function parseBvhContent(text) {
    const lines = text.replace(/\r/g, '').split('\n').map(line => line.trim()).filter(Boolean);
    const hierarchyIndex = lines.findIndex(line => line === 'HIERARCHY');
    const motionIndex = lines.findIndex(line => line === 'MOTION');

    if (hierarchyIndex === -1 || motionIndex === -1 || motionIndex < hierarchyIndex) {
      throw new Error('File BVH tidak valid: struktur HIERARCHY/MOTION tidak ditemukan.');
    }

    let root = { name: '', offset: [0, 0, 0], channels: [], children: [], parent: null, isEndSite: false };
    const stack = [root];
    let current = root;

    for (let i = hierarchyIndex + 1; i < motionIndex; i += 1) {
      const line = lines[i];

      if (line === '{') continue;
      if (line === '}') {
        stack.pop();
        current = stack[stack.length - 1] || root;
        continue;
      }
      if (line.startsWith('ROOT ')) {
        current = {
          name: line.replace(/^ROOT\s+/, ''),
          offset: [0, 0, 0],
          channels: [],
          children: [],
          parent: null,
          isEndSite: false,
        };
        root = current;
        stack[0] = root;
        current = root;
        continue;
      }
      if (line.startsWith('JOINT ')) {
        const joint = {
          name: line.replace(/^JOINT\s+/, ''),
          offset: [0, 0, 0],
          channels: [],
          children: [],
          parent: current,
          isEndSite: false,
        };
        current.children.push(joint);
        stack.push(joint);
        current = joint;
        continue;
      }
      if (line === 'End Site') {
        const endSite = {
          name: `${current.name}EndSite`,
          offset: [0, 0, 0],
          channels: [],
          children: [],
          parent: current,
          isEndSite: true,
        };
        current.children.push(endSite);
        stack.push(endSite);
        current = endSite;
        continue;
      }
      if (line.startsWith('OFFSET ')) {
        current.offset = parseNumbers(line.replace(/^OFFSET\s+/, ''));
        continue;
      }
      if (line.startsWith('CHANNELS ')) {
        const parts = line.split(/\s+/);
        const count = Number(parts[1]);
        current.channels = parts.slice(2, 2 + count);
      }
    }

    let framesCount = 0;
    let frameTime = 0.033333;
    const motionNumbers = [];

    for (let i = motionIndex + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.startsWith('Frames:')) {
        framesCount = Number(line.replace(/^Frames:\s*/, ''));
      } else if (line.startsWith('Frame Time:')) {
        frameTime = Number(line.replace(/^Frame Time:\s*/, ''));
      } else if (line.split(/\s+/).every(value => value !== '' && Number.isFinite(Number(value)))) {
        motionNumbers.push(...parseNumbers(line));
      }
    }

    if (!Number.isInteger(framesCount) || framesCount <= 0 || !Number.isFinite(frameTime) || frameTime <= 0) {
      throw new Error('File BVH tidak valid: jumlah frame atau frame time tidak valid.');
    }

    const orderedNodes = [];
    function walk(node) {
      orderedNodes.push(node);
      node.children.forEach(walk);
    }
    walk(root);

    const totalChannels = orderedNodes.reduce((sum, node) => sum + node.channels.length, 0);
    if (totalChannels === 0 || motionNumbers.length !== framesCount * totalChannels) {
      throw new Error('Jumlah nilai motion tidak sesuai dengan frame dan channel BVH.');
    }

    const frames = [];
    for (let frameIndex = 0; frameIndex < framesCount; frameIndex += 1) {
      const start = frameIndex * totalChannels;
      const values = motionNumbers.slice(start, start + totalChannels);
      const frameData = {};
      let index = 0;

      orderedNodes.forEach(node => {
        const chunk = values.slice(index, index + node.channels.length);
        index += node.channels.length;
        frameData[node.name] = chunk;
      });

      frames.push(frameData);
    }

    return { root, frames, frameTime, orderedNodes };
  }

  function getChannelValueMap(channels, values) {
    const map = {};
    channels.forEach((name, index) => {
      map[name] = values[index] || 0;
    });
    return map;
  }

  function addVec(a, b) {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  }

  function multiplyQuaternions(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  }

  function rotationForNode(node, values) {
    let rotation = [0, 0, 0, 1];
    node.channels.forEach((channel, index) => {
      const axis = channel[0].toLowerCase();
      if (!channel.endsWith('rotation') || !'xyz'.includes(axis)) return;

      const halfAngle = (values[index] || 0) * (Math.PI / 360);
      const sine = Math.sin(halfAngle);
      const axisRotation = [0, 0, 0, Math.cos(halfAngle)];
      axisRotation['xyz'.indexOf(axis)] = sine;
      rotation = multiplyQuaternions(rotation, axisRotation);
    });
    return rotation;
  }

  function rotateVectorByQuaternion(rotation, vector) {
    const vectorQuaternion = [vector[0], vector[1], vector[2], 0];
    const inverse = [-rotation[0], -rotation[1], -rotation[2], rotation[3]];
    const rotated = multiplyQuaternions(multiplyQuaternions(rotation, vectorQuaternion), inverse);
    return rotated.slice(0, 3);
  }

  function buildPoseForFrame(rootNode, frameData) {
    const pose = {};

    function applyNode(node, parentName) {
      const values = frameData[node.name] || [];
      const channels = getChannelValueMap(node.channels, values);
      const parent = parentName ? pose[parentName] : null;
      const localRotation = rotationForNode(node, values);
      const worldRotation = parent
        ? multiplyQuaternions(parent.rot, localRotation)
        : localRotation;
      const localOffset = (node.offset || [0, 0, 0]).map((value, index) => {
        const axis = 'XYZ'[index];
        return value + (channels[`${axis}position`] || 0);
      });

      let pos = [0, 0, 0];
      if (!parent) {
        pos = localOffset;
      } else {
        const rotatedOffset = rotateVectorByQuaternion(parent.rot, localOffset);
        pos = addVec(parent.pos, rotatedOffset);
      }

      pose[node.name] = { pos, rot: worldRotation };
      node.children.forEach(child => applyNode(child, node.name));
    }

    applyNode(rootNode, null);
    return pose;
  }

  function getMappedDirections(nodesByName, pose, assignments) {
    const directions = new Map();
    Object.entries(assignments || {}).forEach(([jointName, boneId]) => {
      const node = nodesByName.get(jointName);
      const jointPose = pose[jointName];
      const parentPose = node && node.parent && pose[node.parent.name];
      if (!jointPose || !parentPose) return;

      const direction = jointPose.pos.map((value, index) => value - parentPose.pos[index]);
      const length = Math.hypot(...direction);
      if (!Number.isFinite(length) || length < 1e-8) return;

      if (!directions.has(boneId)) directions.set(boneId, [0, 0, 0]);
      const sum = directions.get(boneId);
      direction.forEach((value, index) => { sum[index] += value; });
    });

    directions.forEach((direction, boneId) => {
      const length = Math.hypot(...direction);
      if (length > 1e-8) {
        directions.set(boneId, direction.map(value => value / length));
      } else {
        directions.delete(boneId);
      }
    });
    return directions;
  }

  function collectSegments(node, pose, parentName, segments) {
    if (parentName) {
      segments.push({
        fromName: parentName,
        toName: node.name,
        from: pose[parentName].pos,
        to: pose[node.name].pos,
      });
    }
    node.children.forEach(child => collectSegments(child, pose, node.name, segments));
  }

  function subtractVectors(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  }

  function dotVectors(a, b) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }

  function crossVectors(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  }

  function normalizeVector(vector) {
    const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
    return vector.map(value => value / length);
  }

  function calculateSceneBounds(data) {
    const mins = [Infinity, Infinity, Infinity];
    const maxs = [-Infinity, -Infinity, -Infinity];
    const firstMins = [Infinity, Infinity, Infinity];
    const firstMaxs = [-Infinity, -Infinity, -Infinity];

    data.frames.forEach(frame => {
      const pose = buildPoseForFrame(data.root, frame);
      const rootPosition = pose[data.root.name].pos;
      Object.values(pose).forEach(state => {
        const relativePosition = subtractVectors(state.pos, rootPosition);
        relativePosition.forEach((value, axis) => {
          mins[axis] = Math.min(mins[axis], value);
          maxs[axis] = Math.max(maxs[axis], value);
        });
        if (frame === data.frames[0]) {
          relativePosition.forEach((value, axis) => {
            firstMins[axis] = Math.min(firstMins[axis], value);
            firstMaxs[axis] = Math.max(firstMaxs[axis], value);
          });
        }
      });
    });

    const ranges = mins.map((min, axis) => maxs[axis] - min);
    const firstRanges = firstMins.map((min, axis) => firstMaxs[axis] - min);
    const verticalAxis = firstRanges.indexOf(Math.max(...firstRanges));
    const horizontalAxes = [0, 1, 2].filter(axis => axis !== verticalAxis);
    const center = mins.map((min, axis) => (min + maxs[axis]) / 2);
    const radius = Math.max(
      Math.hypot(ranges[0], ranges[1], ranges[2]) / 2,
      0.001
    );

    return { mins, maxs, ranges, center, radius, verticalAxis, horizontalAxes };
  }

  function createCamera(bounds) {
    return {
      targetOffset: bounds.center.slice(),
      baseDistance: Math.max(bounds.radius * 4.2, 0.1),
      zoom: 1,
      azimuth: 0,
      elevation: 0.18,
      verticalAxis: bounds.verticalAxis,
      horizontalAxes: bounds.horizontalAxes,
    };
  }

  function getCameraState(camera, target) {
    const [horizontalAxis, depthAxis] = camera.horizontalAxes;
    const cosElevation = Math.cos(camera.elevation);
    const directionFromTarget = [0, 0, 0];
    directionFromTarget[horizontalAxis] = cosElevation * Math.sin(camera.azimuth);
    directionFromTarget[depthAxis] = cosElevation * Math.cos(camera.azimuth);
    directionFromTarget[camera.verticalAxis] = Math.sin(camera.elevation);

    const distance = camera.baseDistance / camera.zoom;
    const position = target.map(
      (value, axis) => value + directionFromTarget[axis] * distance
    );

    return {
      target,
      position,
      direction: directionFromTarget.map(value => -value),
    };
  }

  function getCameraBasis(camera) {
    const [horizontalAxis, depthAxis] = camera.horizontalAxes;
    const cosElevation = Math.cos(camera.elevation);
    const directionFromTarget = [0, 0, 0];
    directionFromTarget[horizontalAxis] = cosElevation * Math.sin(camera.azimuth);
    directionFromTarget[depthAxis] = cosElevation * Math.cos(camera.azimuth);
    directionFromTarget[camera.verticalAxis] = Math.sin(camera.elevation);
    const forward = directionFromTarget.map(value => -value);
    const worldUp = [0, 0, 0];
    worldUp[camera.verticalAxis] = 1;
    const horizontalForward = [0, 0, 0];
    horizontalForward[horizontalAxis] = -Math.sin(camera.azimuth);
    horizontalForward[depthAxis] = -Math.cos(camera.azimuth);
    const right = normalizeVector(crossVectors(horizontalForward, worldUp));
    const viewUp = normalizeVector(crossVectors(right, forward));
    return { right, viewUp, forward };
  }

  function renderSkeleton(ctx, data, frameIndex, width, height, camera, projectionMode) {
    if (!data.bounds) data.bounds = calculateSceneBounds(data);
    if (!camera) camera = createCamera(data.bounds);

    const normalizedFrame = ((frameIndex % data.frames.length) + data.frames.length) % data.frames.length;
    const frameData = data.frames[normalizedFrame];
    const pose = buildPoseForFrame(data.root, frameData);
    const segments = [];
    collectSegments(data.root, pose, null, segments);
    const rootPosition = pose[data.root.name].pos;
    const cameraTarget = addVec(rootPosition, camera.targetOffset);
    const cameraState = getCameraState(camera, cameraTarget);
    const { right, viewUp, forward } = getCameraBasis(camera);
    const focalLength = Math.min(width, height) / (2 * Math.tan(Math.PI / 6));
    const orthographicScale = Math.min(width, height) * 0.45 / data.bounds.radius * camera.zoom;

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#020817';
    ctx.fillRect(0, 0, width, height);

    const project = (point) => {
      const relative = subtractVectors(point, cameraTarget);
      let x;
      let y;

      if (projectionMode === 'orthographic') {
        x = width / 2 + dotVectors(relative, right) * orthographicScale;
        y = height / 2 - dotVectors(relative, viewUp) * orthographicScale;
      } else {
        const cameraRelative = subtractVectors(point, cameraState.position);
        const depth = dotVectors(cameraRelative, forward);
        if (depth <= 0) return null;
        x = width / 2 + dotVectors(cameraRelative, right) * focalLength / depth;
        y = height / 2 - dotVectors(cameraRelative, viewUp) * focalLength / depth;
      }

      return { x, y };
    };

    const measurements = [];
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    segments.forEach(segment => {
      const from = project(segment.from);
      const to = project(segment.to);
      if (!from || !to) return;

      const dx = to.x - from.x;
      const dy = from.y - to.y;
      measurements.push({
        fromName: segment.fromName,
        toName: segment.toName,
        from,
        to,
        length: Math.hypot(dx, dy),
        angle: Math.atan2(dy, dx) * (180 / Math.PI),
      });

      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    });

    const headNode = data.orderedNodes.find(node => /head/i.test(node.name));
    if (headNode && pose[headNode.name]) {
      const headPoint = project(pose[headNode.name].pos);
      if (headPoint) {
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(headPoint.x, headPoint.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return { cameraState, measurements };
  }

  function initializeViewer() {
    const canvas3d = document.getElementById('skeletonCanvas3d');
    const canvas2d = document.getElementById('skeletonCanvas2d');
    if (!canvas3d || !canvas2d) return;
    const ctx3d = canvas3d.getContext('2d');
    const ctx2d = canvas2d.getContext('2d');
    const fileInput = document.getElementById('bvhFile');
    const bvhLibrary = document.getElementById('bvhLibrary');
    const refreshBvhLibrary = document.getElementById('refreshBvhLibrary');
    const statusText = document.getElementById('statusText');
    const timeline = document.getElementById('timeline');
    const timelineInfo = document.getElementById('timelineInfo');
    const playToggle = document.getElementById('playToggle');
    const frameChannelValues = document.getElementById('frameChannelValues');
    const cameraValues = document.getElementById('cameraValues');
    const cameraZoom = document.getElementById('cameraZoom');
    const resetCamera = document.getElementById('resetCamera');
    const projectedBoneValues = document.getElementById('projectedBoneValues');

    let currentData = null;
    let currentCamera = null;
    let currentFrame = 0;
    let intervalId = null;
    let isPlaying = false;
    let dragPosition = null;

    function stopPlayback() {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
      isPlaying = false;
      playToggle.textContent = 'Putar';
      playToggle.setAttribute('aria-label', 'Putar animasi');
    }

    function formatTime(seconds) {
      const wholeSeconds = Math.floor(seconds);
      const tenths = Math.floor((seconds - wholeSeconds) * 10);
      return `${String(Math.floor(wholeSeconds / 60)).padStart(2, '0')}:${String(wholeSeconds % 60).padStart(2, '0')}.${tenths}`;
    }

    function updateTimeline() {
      if (!currentData) return;
      const lastFrame = currentData.frames.length - 1;
      timeline.max = String(lastFrame);
      timeline.value = String(currentFrame);
      timeline.disabled = false;
      timelineInfo.textContent =
        `Frame ${currentFrame + 1} / ${currentData.frames.length} · ${formatTime(currentFrame * currentData.frameTime)} / ${formatTime(lastFrame * currentData.frameTime)}`;
    }

    function updateFrameValues() {
      if (!currentData) return;
      const frameData = currentData.frames[currentFrame];
      frameChannelValues.textContent = currentData.orderedNodes
        .filter(node => node.channels.length > 0)
        .map(node => {
          const values = frameData[node.name] || [];
          const channels = node.channels.map((channel, index) => {
            const value = Number(values[index]).toFixed(3);
            const unit = channel.toLowerCase().endsWith('rotation') ? '°' : '';
            return `${channel}: ${value}${unit}`;
          });
          return `${node.name}\n  ${channels.join('  ')}`;
        })
        .join('\n\n');
    }

    function updateCameraValues(cameraState) {
      if (!currentCamera) return;
      const degrees = value => `${(value * 180 / Math.PI).toFixed(1)}°`;
      const vector = values => `[${values.map(value => value.toFixed(3)).join(', ')}]`;
      cameraValues.textContent =
        `Zoom ${currentCamera.zoom.toFixed(2)}×  ·  Azimuth ${degrees(currentCamera.azimuth)}  ·  Elevation ${degrees(currentCamera.elevation)}\n` +
        `Posisi ${vector(cameraState.position)}  ·  Fokus ${vector(cameraState.target)}  ·  Arah pandang ${vector(cameraState.direction)}`;
    }

    function updateProjectedBoneValues(measurements) {
      const point = value => `(${value.x.toFixed(1)}, ${value.y.toFixed(1)})`;
      projectedBoneValues.textContent = measurements
        .map(bone =>
          `${bone.fromName} → ${bone.toName}  |  ${point(bone.from)} → ${point(bone.to)}  |  L ${bone.length.toFixed(1)} px  |  θ ${bone.angle.toFixed(1)}°`
        )
        .join('\n');
    }

    function renderCurrentFrame() {
      if (!currentData) return;
      const render3d = renderSkeleton(
        ctx3d,
        currentData,
        currentFrame,
        canvas3d.width,
        canvas3d.height,
        currentCamera,
        'perspective'
      );
      const render2d = renderSkeleton(
        ctx2d,
        currentData,
        currentFrame,
        canvas2d.width,
        canvas2d.height,
        currentCamera,
        'orthographic'
      );
      updateTimeline();
      updateFrameValues();
      updateCameraValues(render3d.cameraState);
      updateProjectedBoneValues(render2d.measurements);
    }

    function startPlayback() {
      stopPlayback();
      if (!currentData) return;
      isPlaying = true;
      playToggle.textContent = 'Jeda';
      playToggle.setAttribute('aria-label', 'Jeda animasi');
      intervalId = setInterval(() => {
        if (!currentData) return;
        currentFrame = (currentFrame + 1) % currentData.frames.length;
        renderCurrentFrame();
      }, currentData.frameTime * 1000);
    }

    async function loadText(text, label) {
      try {
        const parsed = parseBvhContent(text);
        parsed.bounds = calculateSceneBounds(parsed);
        currentData = parsed;
        currentCamera = createCamera(parsed.bounds);
        currentFrame = 0;
        playToggle.disabled = false;
        cameraZoom.disabled = false;
        resetCamera.disabled = false;
        cameraZoom.value = '1';
        statusText.textContent = `Memuat: ${label} (${parsed.frames.length} frame)`;
        renderCurrentFrame();
        startPlayback();
      } catch (error) {
        statusText.textContent = `Error: ${error.message}`;
      }
    }

    function syncLibrarySelection(name) {
      let option = Array.from(bvhLibrary.options).find(item => item.value === name);
      if (!option) {
        option = document.createElement('option');
        option.value = name;
        option.textContent = `${name} (file lokal)`;
        bvhLibrary.appendChild(option);
      }
      bvhLibrary.value = name;
      bvhLibrary.disabled = false;
    }

    async function loadLibraryFile(name) {
      statusText.textContent = `Memuat ${name}...`;
      try {
        const response = await fetch(`/api/bvh/${encodeURIComponent(name)}`);
        if (!response.ok) throw new Error(`HTTP ${response.status} saat memuat ${name}`);
        await loadText(await response.text(), name);
        syncLibrarySelection(name);
      } catch (error) {
        statusText.textContent = `Gagal memuat ${name}: ${error.message}`;
      }
    }

    async function loadBvhLibrary(loadDefault) {
      try {
        const response = await fetch('/api/bvh');
        if (!response.ok) throw new Error(`HTTP ${response.status} saat membaca daftar BVH`);
        const result = await response.json();
        if (!result || !Array.isArray(result.files) ||
            result.files.some(name => typeof name !== 'string' || !name.toLowerCase().endsWith('.bvh'))) {
          throw new Error('Format daftar BVH dari server tidak valid.');
        }

        const currentName = bvhLibrary.value;
        bvhLibrary.replaceChildren();
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = result.files.length ? 'Pilih file BVH...' : 'Tidak ada file BVH di folder bvh';
        bvhLibrary.appendChild(placeholder);
        result.files.forEach(name => {
          const option = document.createElement('option');
          option.value = name;
          option.textContent = name;
          bvhLibrary.appendChild(option);
        });
        if (currentName && !result.files.includes(currentName)) syncLibrarySelection(currentName);
        else if (currentName) bvhLibrary.value = currentName;
        bvhLibrary.disabled = result.files.length === 0 && !currentName;

        if (loadDefault && !currentData) {
          const name = result.files.includes('sample-walk.bvh') ? 'sample-walk.bvh' : result.files[0];
          if (!name) {
            statusText.textContent = 'Tidak ada file BVH. Letakkan file .bvh di folder bvh.';
            return;
          }
          bvhLibrary.value = name;
          await loadLibraryFile(name);
        }
      } catch (error) {
        statusText.textContent = `Gagal memuat daftar BVH: ${error.message}`;
      }
    }

    timeline.addEventListener('input', () => {
      if (!currentData) return;
      currentFrame = Number(timeline.value);
      renderCurrentFrame();
    });

    playToggle.addEventListener('click', () => {
      if (isPlaying) {
        stopPlayback();
      } else {
        startPlayback();
      }
    });

    cameraZoom.addEventListener('input', () => {
      if (!currentCamera) return;
      currentCamera.zoom = Number(cameraZoom.value);
      renderCurrentFrame();
    });

    resetCamera.addEventListener('click', () => {
      if (!currentData) return;
      currentCamera = createCamera(currentData.bounds);
      cameraZoom.value = '1';
      renderCurrentFrame();
    });

    function attachCameraControls(canvas) {
      canvas.addEventListener('pointerdown', event => {
        if (!currentCamera) return;
        dragPosition = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
        canvas.setPointerCapture(event.pointerId);
      });

      canvas.addEventListener('pointermove', event => {
        if (!dragPosition || !currentCamera || dragPosition.pointerId !== event.pointerId) return;
        const deltaX = event.clientX - dragPosition.x;
        const deltaY = event.clientY - dragPosition.y;
        dragPosition = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
        currentCamera.azimuth += deltaX * 0.008;
        currentCamera.elevation = Math.max(
          -1.45,
          Math.min(1.45, currentCamera.elevation + deltaY * 0.008)
        );
        renderCurrentFrame();
      });

      function endCameraDrag(event) {
        if (dragPosition && dragPosition.pointerId === event.pointerId) {
          dragPosition = null;
        }
      }

      canvas.addEventListener('pointerup', endCameraDrag);
      canvas.addEventListener('pointercancel', endCameraDrag);
      canvas.addEventListener('wheel', event => {
        if (!currentCamera) return;
        event.preventDefault();
        currentCamera.zoom = Math.max(
          0.25,
          Math.min(4, currentCamera.zoom * Math.exp(-event.deltaY * 0.001))
        );
        cameraZoom.value = String(currentCamera.zoom);
        renderCurrentFrame();
      }, { passive: false });
    }

    attachCameraControls(canvas3d);
    attachCameraControls(canvas2d);

    fileInput.addEventListener('change', async event => {
      const file = event.target.files[0];
      if (!file) return;
      const text = await file.text();
      loadText(text, file.name);
      syncLibrarySelection(file.name);
    });

    bvhLibrary.addEventListener('change', () => {
      if (bvhLibrary.value) loadLibraryFile(bvhLibrary.value);
    });
    refreshBvhLibrary.addEventListener('click', () => loadBvhLibrary(false));
    loadBvhLibrary(true);
  }

  const api = {
    parseBvhContent,
    buildPoseForFrame,
    getMappedDirections,
    renderSkeleton,
    calculateSceneBounds,
    createCamera,
    getCameraBasis,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined') {
    window.BVHViewer = api;
    window.addEventListener('DOMContentLoaded', initializeViewer);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
