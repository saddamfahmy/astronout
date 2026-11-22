import * as THREE from "./node_modules/three/build/three.module.js";

const $ = id => document.getElementById(id);
const ui = {
  library: $("library"),
  refresh: $("refreshLibrary"),
  file: $("fileInput"),
  status: $("status"),
  canvas: $("scene"),
  play: $("play"),
  stop: $("stop"),
  frame: $("frame"),
  frameLabel: $("frameLabel"),
  time: $("time"),
  focus: $("focus"),
  resetCamera: $("resetCamera"),
  azimuth: $("azimuth"),
  elevation: $("elevation"),
  zoom: $("zoom"),
  panX: $("panX"),
  panY: $("panY"),
  suggest: $("suggest"),
  pairs: $("pairs"),
  jointList: $("jointList"),
  boneList: $("boneList"),
  mappingStatus: $("mappingStatus"),
  profileName: $("profileName"),
  saveProfile: $("saveProfile"),
  profiles: $("profiles"),
  profileStatus: $("profileStatus"),
  rigStatus: $("rigStatus"),
  characterProfile: $("characterProfile"),
  applyCharacter: $("applyCharacter"),
  showSkeletonHelper: $("showSkeletonHelper"),
  bendArm: $("bendArm"),
  bendLeg: $("bendLeg"),
  bendTorso: $("bendTorso"),
};

const bones = [
  { id: "abdomen", name: "Perut", parent: null, rest: -90, length: 60, side: "c" },
  { id: "chest", name: "Dada", parent: "abdomen", rest: -90, length: 60, side: "c" },
  { id: "neck", name: "Leher", parent: "chest", rest: -90, length: 14, side: "c" },
  { id: "clavL", name: "Selangka kiri", parent: "chest", rest: 180, length: 16, side: "l" },
  { id: "uaL", name: "Lengan atas kiri", parent: "clavL", rest: 180, length: 50, side: "l" },
  { id: "laL", name: "Lengan bawah kiri", parent: "uaL", rest: 180, length: 50, side: "l" },
  { id: "haL", name: "Telapak tangan kiri", parent: "laL", rest: 180, length: 40, side: "l" },
  { id: "clavR", name: "Selangka kanan", parent: "chest", rest: 0, length: 16, side: "r" },
  { id: "uaR", name: "Lengan atas kanan", parent: "clavR", rest: 0, length: 50, side: "r" },
  { id: "laR", name: "Lengan bawah kanan", parent: "uaR", rest: 0, length: 50, side: "r" },
  { id: "haR", name: "Telapak tangan kanan", parent: "laR", rest: 0, length: 40, side: "r" },
  { id: "hipL", name: "Panggul kiri", parent: "abdomen", parentAnchor: "root", rest: 180, length: 12, side: "l" },
  { id: "thL", name: "Paha kiri", parent: "hipL", rest: 97, length: 50, side: "l" },
  { id: "shL", name: "Betis kiri", parent: "thL", rest: 97, length: 50, side: "l" },
  { id: "ftL", name: "Telapak kaki kiri", parent: "shL", rest: 180, length: 30, side: "l" },
  { id: "hipR", name: "Panggul kanan", parent: "abdomen", parentAnchor: "root", rest: 0, length: 12, side: "r" },
  { id: "thR", name: "Paha kanan", parent: "hipR", rest: 83, length: 50, side: "r" },
  { id: "shR", name: "Betis kanan", parent: "thR", rest: 83, length: 50, side: "r" },
  { id: "ftR", name: "Telapak kaki kanan", parent: "shR", rest: 0, length: 30, side: "r" },
  { id: "head", name: "Kepala", parent: "neck", rest: -90, length: 22, side: "c", isHead: true },
];
const boneById = new Map(bones.map(bone => [bone.id, bone]));
const bendPairs = [
  { upper: "uaL", lower: "laL", group: "arm" },
  { upper: "uaR", lower: "laR", group: "arm" },
  { upper: "thL", lower: "shL", group: "leg" },
  { upper: "thR", lower: "shR", group: "leg" },
  { upper: "abdomen", lower: "chest", group: "torso" },
];
const bendValueElements = {
  arm: $("bendArmValue"),
  leg: $("bendLegValue"),
  torso: $("bendTorsoValue"),
};
const BEND_SEGMENTS = 12;
const BEND_CURVE_STEPS = 8;
const PAGE_SETTINGS_KEY = "bone-editor-bvh-three-settings-v1";
const UPLOAD_DB_NAME = "bone-editor-bvh-three-uploads";
const UPLOAD_STORE_NAME = "files";
const colors = { c: 0xc3cfdd, l: 0x4997ff, r: 0xff6871 };
const equalLengths = Object.fromEntries(bones.map(bone => [bone.id, bone.isHead ? 22 : 40]));
const fullRigSuggestion = {
  Hips: "abdomen",
  Chest: "abdomen", Chest2: "abdomen", Chest3: "chest", Chest4: "chest",
  Neck: "neck", Head: "head",
  RightCollar: "clavL", RightShoulder: "uaL", RightElbow: "laL", RightWrist: "haL",
  LeftCollar: "clavR", LeftShoulder: "uaR", LeftElbow: "laR", LeftWrist: "haR",
  RightHip: "hipL", RightKnee: "thL", RightAnkle: "shL", RightToe: "ftL",
  LeftHip: "hipR", LeftKnee: "thR", LeftAnkle: "shR", LeftToe: "ftR",
};

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x080f1c);
scene.fog = new THREE.Fog(0x080f1c, 500, 3000);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000);
const renderer = new THREE.WebGLRenderer({ canvas: ui.canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

scene.add(new THREE.HemisphereLight(0xc9e6ff, 0x263244, 2.1));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
keyLight.position.set(-180, 260, 260);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x8bc9ff, 0.8);
fillLight.position.set(200, 80, -160);
scene.add(fillLight);
const floor = new THREE.GridHelper(600, 30, 0x476078, 0x29394d);
floor.position.y = -0.02;
scene.add(floor);
const axes = new THREE.AxesHelper(55);
scene.add(axes);

const rigRoot = new THREE.Group();
rigRoot.name = "Rig tulang karakter 2D";
scene.add(rigRoot);
const boneObjects = new Map();
const visualMeshes = new Map();
const baseMaterials = new Map();
const selectedMaterial = new THREE.MeshStandardMaterial({
  color: 0xf59e0b, roughness: 0.55, metalness: 0.05,
});
const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false);
const headGeometry = new THREE.SphereGeometry(1, 18, 12);
const jointMarker = new THREE.Mesh(
  new THREE.SphereGeometry(5, 14, 10),
  new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x512d00 }),
);
jointMarker.visible = false;
scene.add(jointMarker);

bones.forEach(definition => {
  const bone = new THREE.Bone();
  bone.name = definition.id;
  boneObjects.set(definition.id, bone);
  if (definition.parent) boneObjects.get(definition.parent).add(bone);
  else rigRoot.add(bone);

  const material = new THREE.MeshStandardMaterial({
    color: colors[definition.side], roughness: 0.58, metalness: 0.02,
  });
  baseMaterials.set(definition.id, material);
  const meshes = definition.isHead
    ? [new THREE.Mesh(headGeometry, material)]
    : Array.from({ length: BEND_SEGMENTS }, () => new THREE.Mesh(unitCylinder, material));
  meshes.forEach(mesh => {
    mesh.name = definition.name;
    mesh.userData.boneId = definition.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  });
  visualMeshes.set(definition.id, meshes);
});
const skeletonHelper = new THREE.SkeletonHelper(rigRoot);
skeletonHelper.setColors(new THREE.Color(0xf59e0b), new THREE.Color(0xffdf8a));
skeletonHelper.material.opacity = 0.72;
skeletonHelper.visible = false;
scene.add(skeletonHelper);

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
let activeSkeleton = null;
const state = {
  data: null,
  sourceName: "",
  sourceKind: "library",
  nodes: [],
  nodesByName: new Map(),
  assignments: {},
  currentSourceName: "",
  latestRig: null,
  profiles: [],
  characterProfiles: [],
  selectedJoint: null,
  focusedJoint: null,
  selectedBone: null,
  selectedPair: null,
  frame: 0,
  timer: null,
  camera: { azimuth: 0, elevation: 10, zoom: 1, panX: 0, panY: 0, baseDistance: 420 },
  targetLengths: { ...equalLengths },
  bends: { arm: 30, leg: 30, torso: 30 },
  headRadius: 22,
  drag: null,
  showSkeletonHelper: false,
  savedPageSettings: { sourceName: "", sourceKind: "library", characterProfileId: "equal" },
  savedCameraSourceName: "",
  savedFocusedJoint: null,
};
let storeWriteQueue = Promise.resolve();

function setStatus(message) {
  ui.status.textContent = message;
}

function setMappingStatus(message) {
  ui.mappingStatus.textContent = message;
}

function setProfileStatus(message) {
  ui.profileStatus.textContent = message;
}

function syncBendControls() {
  ["arm", "leg", "torso"].forEach(group => {
    const value = state.bends[group];
    ui[`bend${group[0].toUpperCase()}${group.slice(1)}`].value = String(value);
    const display = Number.isInteger(value) ? value : value.toFixed(1);
    bendValueElements[group].textContent = `${display}%`;
  });
}

function persistBends() {
  try {
    localStorage.setItem("bone-editor-bvh-three-bends-v1", JSON.stringify(state.bends));
  } catch (error) {
    setMappingStatus(`Nilai lengkungan berubah, tetapi tidak dapat disimpan: ${error.message}`);
  }
}

function loadBends() {
  try {
    const saved = JSON.parse(localStorage.getItem("bone-editor-bvh-three-bends-v1") || "null");
    if (saved && typeof saved === "object") {
      ["arm", "leg", "torso"].forEach(group => {
        if (Number.isFinite(saved[group])) {
          state.bends[group] = Math.max(0, Math.min(100, saved[group]));
        }
      });
    }
  } catch (error) {
    setMappingStatus(`Pengaturan lengkungan tersimpan tidak dapat dibaca: ${error.message}`);
  }
  syncBendControls();
}

function persistPageSettings() {
  const settings = {
    version: 1,
    sourceName: state.sourceName || state.savedPageSettings.sourceName,
    sourceKind: state.sourceName ? state.sourceKind : state.savedPageSettings.sourceKind,
    characterProfileId: ui.characterProfile.value || "equal",
  };
  try {
    localStorage.setItem(PAGE_SETTINGS_KEY, JSON.stringify(settings));
    state.savedPageSettings = settings;
  } catch (error) {
    setMappingStatus(`Pengaturan halaman berubah, tetapi tidak dapat disimpan: ${error.message}`);
  }
}

function loadPageSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(PAGE_SETTINGS_KEY) || "null");
    if (!saved || typeof saved !== "object" || saved.version !== 1) return;
    state.savedPageSettings = {
      sourceName: typeof saved.sourceName === "string" ? saved.sourceName : "",
      sourceKind: saved.sourceKind === "upload" ? "upload" : "library",
      characterProfileId: typeof saved.characterProfileId === "string"
        ? saved.characterProfileId : "equal",
    };
  } catch (error) {
    setMappingStatus(`Pengaturan halaman tersimpan tidak dapat dibaca: ${error.message}`);
  }
}

function openUploadDatabase() {
  if (!window.indexedDB) throw new Error("Penyimpanan IndexedDB tidak tersedia di browser ini.");
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(UPLOAD_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(UPLOAD_STORE_NAME)) {
        request.result.createObjectStore(UPLOAD_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Database BVH tidak dapat dibuka."));
    request.onblocked = () => reject(new Error("Database BVH sedang diblokir oleh tab lain."));
  });
}

async function storeUploadedBvh(name, contents) {
  const database = await openUploadDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(UPLOAD_STORE_NAME, "readwrite");
      transaction.objectStore(UPLOAD_STORE_NAME).put(contents, name);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("File BVH gagal disimpan."));
      transaction.onabort = () => reject(transaction.error || new Error("Penyimpanan file BVH dibatalkan."));
    });
  } finally {
    database.close();
  }
}

async function readUploadedBvh(name) {
  const database = await openUploadDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(UPLOAD_STORE_NAME, "readonly");
      const request = transaction.objectStore(UPLOAD_STORE_NAME).get(name);
      request.onsuccess = () => resolve(typeof request.result === "string" ? request.result : null);
      request.onerror = () => reject(request.error || new Error("File BVH tersimpan gagal dibaca."));
      transaction.onabort = () => reject(transaction.error || new Error("Pembacaan file BVH dibatalkan."));
    });
  } finally {
    database.close();
  }
}

function requestJson(url, options) {
  return fetch(url, options).then(async response => {
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error(`Respons ${url} bukan JSON yang valid.`);
    }
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status} dari ${url}`);
    return result;
  });
}

function restDirection(definition) {
  const angle = definition.rest * Math.PI / 180;
  return new THREE.Vector3(Math.cos(angle), -Math.sin(angle), 0).normalize();
}

function samplePolyline(points, segmentCount) {
  const lengths = [];
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const length = points[index - 1].distanceTo(points[index]);
    lengths.push(length);
    total += length;
  }
  if (total < 1e-8) return Array.from({ length: segmentCount + 1 }, () => points[0].clone());

  return Array.from({ length: segmentCount + 1 }, (_, sampleIndex) => {
    let remaining = total * sampleIndex / segmentCount;
    for (let segmentIndex = 0; segmentIndex < lengths.length; segmentIndex += 1) {
      const length = lengths[segmentIndex];
      if (remaining <= length || segmentIndex === lengths.length - 1) {
        const ratio = length > 1e-8 ? remaining / length : 0;
        return points[segmentIndex].clone().lerp(points[segmentIndex + 1], ratio);
      }
      remaining -= length;
    }
    return points[points.length - 1].clone();
  });
}

function bonePathPoints(boneState, rootBend, tipBend) {
  const points = [rootBend
    ? boneState.start.clone().addScaledVector(boneState.direction, rootBend.length)
    : boneState.start.clone()];

  if (!tipBend) {
    points.push(boneState.end.clone());
    return samplePolyline(points, BEND_SEGMENTS);
  }

  const curveStart = boneState.end.clone().addScaledVector(boneState.direction, -tipBend.length);
  const curveEnd = tipBend.joint.clone().addScaledVector(tipBend.nextDirection, tipBend.length);
  if (points[0].distanceToSquared(curveStart) > 1e-8) points.push(curveStart);
  for (let step = 1; step <= BEND_CURVE_STEPS; step += 1) {
    const t = step / BEND_CURVE_STEPS;
    const inverse = 1 - t;
    points.push(
      curveStart.clone().multiplyScalar(inverse * inverse)
        .addScaledVector(tipBend.joint, 2 * inverse * t)
        .addScaledVector(curveEnd, t * t),
    );
  }
  return samplePolyline(points, BEND_SEGMENTS);
}

function placeCylinder(mesh, start, end) {
  const direction = end.clone().sub(start);
  const length = direction.length();
  mesh.visible = length > 1e-8;
  if (!mesh.visible) return;
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  mesh.scale.set(3.2, length, 3.2);
}

function syncCameraControls() {
  ui.azimuth.value = String(Math.round(state.camera.azimuth));
  ui.elevation.value = String(Math.round(state.camera.elevation));
  ui.zoom.value = String(state.camera.zoom);
  ui.panX.value = String(state.camera.panX);
  ui.panY.value = String(state.camera.panY);
}

function getFramePose() {
  if (!state.data) return null;
  return window.BVHViewer.buildPoseForFrame(
    state.data.root,
    state.data.frames[state.frame],
  );
}

function getMappedDirections(pose) {
  const vectors = new Map();
  Object.entries(state.assignments).forEach(([sourceName, boneId]) => {
    const node = state.nodesByName.get(sourceName);
    if (!node || !pose[node.name]) return;

    if (!node.parent || !pose[node.parent.name]) return;
    const sourceVector = new THREE.Vector3(...pose[node.name].pos)
      .sub(new THREE.Vector3(...pose[node.parent.name].pos));
    if (!sourceVector || sourceVector.lengthSq() < 1e-8) return;
    if (!vectors.has(boneId)) vectors.set(boneId, new THREE.Vector3());
    vectors.get(boneId).add(sourceVector);
  });
  vectors.forEach(vector => {
    if (vector.lengthSq() > 1e-8) vector.normalize();
  });
  return vectors;
}

function updateRig() {
  if (!state.data) return;
  const pose = getFramePose();
  const directions = getMappedDirections(pose);
  const rootPosition = new THREE.Vector3(...pose[state.data.root.name].pos);
  const states = new Map();
  const mappedBoneIds = new Set(Object.values(state.assignments));
  const rootBone = boneObjects.get("abdomen");
  rootBone.position.copy(rootPosition);
  rootBone.quaternion.identity();

  bones.forEach(definition => {
    const parentState = definition.parent ? states.get(definition.parent) : null;
    const start = parentState
      ? (definition.parentAnchor === "root" ? parentState.start : parentState.end).clone()
      : rootPosition.clone();
    let direction = directions.get(definition.id);
    if (!direction || direction.lengthSq() < 1e-8) direction = restDirection(definition);
    else direction = direction.clone().normalize();
    const length = definition.isHead ? state.headRadius : state.targetLengths[definition.id];
    const end = start.clone().addScaledVector(direction, length);
    const boneObject = boneObjects.get(definition.id);
    const parentDefinition = definition.parent ? boneById.get(definition.parent) : null;
    if (parentDefinition) {
      const parentStart = states.get(parentDefinition.id).start;
      boneObject.position.copy(start).sub(parentStart);
    } else if (definition.id !== "abdomen") {
      boneObject.position.copy(start);
    }
    boneObject.quaternion.identity();
    states.set(definition.id, { start, end, direction, center: definition.isHead ? end.clone() : null });
  });

  const rootBends = new Map();
  const tipBends = new Map();
  bendPairs.forEach(pair => {
    const bendPct = state.bends[pair.group];
    if (bendPct < 1 || !mappedBoneIds.has(pair.upper) || !mappedBoneIds.has(pair.lower)) return;
    const upper = states.get(pair.upper);
    const lower = states.get(pair.lower);
    if (!upper || !lower) return;
    const bendLength = (bendPct / 100) *
      Math.min(state.targetLengths[pair.upper], state.targetLengths[pair.lower]) * 0.55;
    if (bendLength < 1) return;
    tipBends.set(pair.upper, {
      length: bendLength,
      joint: upper.end,
      nextDirection: lower.direction,
    });
    rootBends.set(pair.lower, { length: bendLength });
  });

  bones.forEach(definition => {
    const boneState = states.get(definition.id);
    const meshes = visualMeshes.get(definition.id);
    const mapped = mappedBoneIds.has(definition.id);
    meshes.forEach(mesh => { mesh.visible = mapped; });
    if (!mapped) return;
    meshes.forEach(mesh => {
      mesh.material = definition.id === state.selectedBone
        ? selectedMaterial
        : baseMaterials.get(definition.id);
    });
    if (definition.isHead) {
      meshes[0].position.copy(boneState.end);
      meshes[0].scale.set(state.headRadius, state.headRadius, state.headRadius);
    } else {
      const points = bonePathPoints(
        boneState,
        rootBends.get(definition.id),
        tipBends.get(definition.id),
      );
      meshes.forEach((mesh, index) => placeCylinder(mesh, points[index], points[index + 1]));
    }
  });
  if (state.selectedJoint && pose[state.selectedJoint]) {
    jointMarker.position.set(...pose[state.selectedJoint].pos);
    jointMarker.visible = true;
  } else {
    jointMarker.visible = false;
  }
  rigRoot.updateMatrixWorld(true);
  if (!activeSkeleton) {
    activeSkeleton = new THREE.Skeleton(bones.map(definition => boneObjects.get(definition.id)));
  }
  activeSkeleton.update();
  skeletonHelper.bones = [...boneObjects.values()].filter(bone =>
    bone.parent && bone.parent.isBone &&
    mappedBoneIds.has(bone.parent.name) &&
    boneById.get(bone.name)?.parentAnchor !== "root" &&
    !boneById.get(bone.name)?.isHead,
  );
  skeletonHelper.geometry.setDrawRange(0, skeletonHelper.bones.length * 2);
  skeletonHelper.visible = state.showSkeletonHelper;
  if (state.showSkeletonHelper) skeletonHelper.updateMatrixWorld(true);
  updateCamera(pose);
  renderer.render(scene, camera);
}

function getCameraTarget(pose) {
  let target = pose[state.data.root.name].pos.map(Number);
  if (state.focusedJoint && pose[state.focusedJoint]) {
    target = pose[state.focusedJoint].pos;
  }
  const azimuth = state.camera.azimuth * Math.PI / 180;
  const elevation = state.camera.elevation * Math.PI / 180;
  const right = new THREE.Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
  const up = new THREE.Vector3(0, 1, 0);
  return new THREE.Vector3(...target)
    .addScaledVector(right, state.camera.panX)
    .addScaledVector(up, state.camera.panY);
}

function updateCamera(pose) {
  if (!state.data) return;
  const target = getCameraTarget(pose);
  const azimuth = state.camera.azimuth * Math.PI / 180;
  const elevation = state.camera.elevation * Math.PI / 180;
  const distance = state.camera.baseDistance / state.camera.zoom;
  const horizontal = Math.cos(elevation) * distance;
  camera.position.set(
    target.x + Math.sin(azimuth) * horizontal,
    target.y + Math.sin(elevation) * distance,
    target.z + Math.cos(azimuth) * horizontal,
  );
  camera.up.set(0, 1, 0);
  camera.lookAt(target);
}

function resizeRenderer() {
  const rect = ui.canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  renderer.setSize(rect.width, rect.height, false);
  camera.aspect = rect.width / rect.height;
  camera.updateProjectionMatrix();
  if (state.data) updateRig();
  else renderer.render(scene, camera);
}

function frameTimeLabel() {
  if (!state.data) return;
  const last = state.data.frames.length - 1;
  ui.frame.max = String(last);
  ui.frame.value = String(state.frame);
  ui.frameLabel.textContent = `Frame ${state.frame + 1} / ${state.data.frames.length}`;
  ui.time.textContent = `Waktu ${(state.frame * state.data.frameTime).toFixed(2)} dtk · ${state.data.frameTime.toFixed(3)} dtk/frame`;
}

function renderFrame() {
  if (!state.data) return;
  frameTimeLabel();
  updateRig();
  ui.rigStatus.textContent =
    `${Object.keys(state.assignments).length} joint BVH dipetakan · ` +
    `${new Set(Object.values(state.assignments)).size} tulang karakter aktif · ` +
    `${state.sourceName} · Three.js Skeleton (${activeSkeleton.bones.length} tulang)`;
}

function stopPlayback() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  ui.play.textContent = "▶ Putar BVH";
}

function startPlayback() {
  stopPlayback();
  if (!state.data) return;
  ui.play.textContent = "❚❚ Jeda BVH";
  state.timer = setInterval(() => {
    state.frame = (state.frame + 1) % state.data.frames.length;
    renderFrame();
  }, Math.max(10, state.data.frameTime * 1000));
}

function validAssignments(value) {
  const jointNames = new Set(state.nodes.map(node => node.name));
  const boneIds = new Set(bones.map(bone => bone.id));
  return Object.fromEntries(Object.entries(value || {}).filter(([name, boneId]) =>
    jointNames.has(name) && boneIds.has(boneId),
  ));
}

function renderJointList() {
  ui.jointList.replaceChildren();
  state.nodes.filter(node => !node.isEndSite && node.channels.length > 0).forEach(node => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "row";
    button.dataset.jointName = node.name;
    button.setAttribute("aria-pressed", String(node.name === state.selectedJoint));
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = node.name;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = state.assignments[node.name]
      ? `→ ${boneById.get(state.assignments[node.name]).name}`
      : node.parent ? `↳ ${node.parent.name}` : "ROOT";
    button.append(name, meta);
    button.title = "Pilih joint sumber BVH";
    button.addEventListener("click", () => selectJoint(node.name));
    ui.jointList.appendChild(button);
  });
}

function renderBoneList() {
  ui.boneList.replaceChildren();
  bones.forEach(bone => {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:4px;align-items:center";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "row";
    button.draggable = true;
    button.dataset.boneId = bone.id;
    button.setAttribute("aria-pressed", String(bone.id === state.selectedBone));
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = bone.name;
    const mappedCount = Object.values(state.assignments).filter(id => id === bone.id).length;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = mappedCount ? `${mappedCount} joint` : "belum";
    button.append(name, meta);
    button.addEventListener("click", () => selectBone(bone.id));
    button.addEventListener("dragstart", event => {
      event.dataTransfer.setData("text/plain", bone.id);
      event.dataTransfer.effectAllowed = "copy";
      selectBone(bone.id);
    });
    const add = document.createElement("button");
    add.type = "button";
    add.textContent = "+";
    add.setAttribute("aria-label", `Petakan ${bone.name} ke joint terpilih`);
    add.title = "Petakan ke joint BVH terpilih";
    add.addEventListener("click", () => assign(state.selectedJoint, bone.id));
    row.append(button, add);
    ui.boneList.appendChild(row);
  });
}

function selectJoint(name) {
  state.selectedJoint = name;
  state.selectedPair = null;
  const boneId = state.assignments[name];
  if (boneId) state.selectedBone = boneId;
  renderLists();
  const node = state.nodesByName.get(name);
  setStatus(node
    ? `Dipilih: ${name}${node.parent ? ` · parent ${node.parent.name}` : " · root"}`
    : "Joint tidak ditemukan.");
  ui.focus.disabled = !node;
  renderFrame();
}

function selectBone(id) {
  state.selectedBone = id;
  renderLists();
  renderFrame();
}

function renderPairs() {
  ui.pairs.replaceChildren();
  const entries = Object.entries(state.assignments);
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Belum ada pemetaan. Pilih joint lalu tambahkan tulang.";
    ui.pairs.appendChild(empty);
    return;
  }
  entries.forEach(([jointName, boneId]) => {
    const row = document.createElement("div");
    row.className = `pair${state.selectedPair === jointName ? " selected" : ""}`;
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.title = "Pilih mapping atau seret tulang ke sini untuk mengganti target";
    const source = document.createElement("span");
    source.className = "source";
    source.textContent = jointName;
    const arrow = document.createElement("span");
    arrow.className = "meta";
    arrow.textContent = "→";
    const target = document.createElement("span");
    target.textContent = boneById.get(boneId).name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Hapus mapping ${jointName}`);
    remove.addEventListener("click", event => {
      event.stopPropagation();
      delete state.assignments[jointName];
      state.selectedPair = null;
      renderLists();
      renderFrame();
      persistMapping("Mapping dihapus dan disimpan.");
    });
    const selectPair = () => {
      state.selectedPair = jointName;
      state.selectedJoint = jointName;
      state.selectedBone = boneId;
      renderLists();
      renderFrame();
    };
    row.addEventListener("click", selectPair);
    row.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectPair();
      }
    });
    row.addEventListener("dragover", event => event.preventDefault());
    row.addEventListener("drop", event => {
      event.preventDefault();
      assign(jointName, event.dataTransfer.getData("text/plain"));
    });
    row.append(source, arrow, target, remove);
    ui.pairs.appendChild(row);
  });
}

function renderLists() {
  renderJointList();
  renderBoneList();
  renderPairs();
}

async function persistMapping(message, updateLatestRig = true) {
  if (!state.sourceName) return;
  state.currentSourceName = state.sourceName;
  if (updateLatestRig) {
    state.latestRig = { sourceName: state.sourceName, assignments: { ...state.assignments } };
  }
  try {
    await persistStore();
    if (message) setMappingStatus(message);
  } catch (error) {
    setMappingStatus(`Mapping belum tersimpan: ${error.message}`);
  }
}

function assign(jointName, boneId) {
  if (!jointName || !state.nodesByName.has(jointName)) {
    setMappingStatus("Pilih joint BVH terlebih dahulu.");
    return;
  }
  if (!boneById.has(boneId)) {
    setMappingStatus("Tulang karakter yang dipilih tidak valid.");
    return;
  }
  state.assignments[jointName] = boneId;
  state.selectedJoint = jointName;
  state.selectedBone = boneId;
  state.selectedPair = jointName;
  renderLists();
  renderFrame();
  persistMapping("Mapping tersimpan ke mappings/rigs.json.");
}

function applySuggestion() {
  const missing = Object.keys(fullRigSuggestion)
    .filter(name => !state.nodesByName.has(name));
  if (missing.length) {
    setMappingStatus(`Saran rig tidak cocok dengan BVH ini. Joint tidak ditemukan: ${missing.join(", ")}.`);
    return;
  }
  state.assignments = { ...fullRigSuggestion };
  state.selectedJoint = "Hips";
  state.selectedBone = "abdomen";
  state.selectedPair = "Hips";
  renderLists();
  renderFrame();
  persistMapping("Saran seluruh rig diterapkan dan disimpan.");
}

function renderProfiles() {
  ui.profiles.replaceChildren();
  if (!state.latestRig && !state.profiles.length) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.textContent = "Belum ada preset rig tersimpan.";
    ui.profiles.appendChild(empty);
    return;
  }
  if (state.latestRig) {
    addProfileRow("Rig terakhir", state.latestRig.sourceName, () => {
      applyProfile(state.latestRig.assignments, state.latestRig.sourceName);
    });
  }
  state.profiles.forEach(profile => {
    addProfileRow(profile.name, profile.sourceName, () => {
      applyProfile(profile.assignments, profile.sourceName);
    }, () => deleteProfile(profile.id));
  });
}

function addProfileRow(name, sourceName, apply, remove) {
  const row = document.createElement("div");
  row.className = "profile";
  const label = document.createElement("span");
  label.className = "profile-name";
  label.textContent = name;
  label.title = `${name} · ${sourceName || "semua BVH"}`;
  const applyButton = document.createElement("button");
  applyButton.type = "button";
  applyButton.textContent = "Terapkan";
  applyButton.addEventListener("click", apply);
  row.append(label, applyButton);
  if (remove) {
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "danger";
    deleteButton.textContent = "Hapus";
    deleteButton.addEventListener("click", remove);
    row.appendChild(deleteButton);
  }
  ui.profiles.appendChild(row);
}

function applyProfile(assignments, sourceName) {
  const valid = validAssignments(assignments);
  const skipped = Object.keys(assignments || {}).length - Object.keys(valid).length;
  state.assignments = valid;
  state.selectedJoint = Object.keys(valid)[0] || null;
  state.selectedBone = state.selectedJoint ? valid[state.selectedJoint] : null;
  state.selectedPair = state.selectedJoint;
  renderLists();
  renderFrame();
  const suffix = skipped ? ` ${skipped} joint tidak ditemukan pada BVH aktif.` : "";
  setMappingStatus(`Rig "${sourceName || "tersimpan"}" diterapkan.${suffix}`);
  persistMapping();
}

async function saveProfile() {
  const name = ui.profileName.value.trim();
  if (!name) {
    setProfileStatus("Masukkan nama preset terlebih dahulu.");
    return;
  }
  if (!Object.keys(state.assignments).length) {
    setProfileStatus("Belum ada pemetaan untuk disimpan.");
    return;
  }
  if (state.profiles.some(profile => profile.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    setProfileStatus("Nama preset sudah digunakan. Pilih nama lain.");
    return;
  }
  const profile = {
    id: `map-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    sourceName: state.sourceName,
    assignments: { ...state.assignments },
  };
  state.profiles.push(profile);
  renderProfiles();
  try {
    await persistStore();
    ui.profileName.value = "";
    setProfileStatus(`Preset "${name}" disimpan.`);
  } catch (error) {
    state.profiles = state.profiles.filter(item => item.id !== profile.id);
    renderProfiles();
    setProfileStatus(`Preset tidak tersimpan: ${error.message}`);
  }
}

async function deleteProfile(id) {
  const previous = state.profiles;
  state.profiles = previous.filter(profile => profile.id !== id);
  renderProfiles();
  try {
    await persistStore();
    setProfileStatus("Preset dihapus.");
  } catch (error) {
    state.profiles = previous;
    renderProfiles();
    setProfileStatus(`Preset tidak dapat dihapus: ${error.message}`);
  }
}

function persistStore() {
  const pending = storeWriteQueue.then(() => requestJson("/api/mappings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1,
      currentSourceName: state.currentSourceName,
      currentAssignments: state.assignments,
      latestRig: state.latestRig,
      profiles: state.profiles,
    }),
  }));
  storeWriteQueue = pending.catch(() => {});
  return pending;
}

async function loadStore() {
  const store = await requestJson("/api/mappings");
  if (!store || store.version !== 1 || !Array.isArray(store.profiles)) {
    throw new Error("Format mappings/rigs.json tidak valid.");
  }
  state.currentSourceName = typeof store.currentSourceName === "string" ? store.currentSourceName : "";
  state.assignments = store.currentAssignments && typeof store.currentAssignments === "object"
    ? { ...store.currentAssignments } : {};
  state.latestRig = store.latestRig || null;
  state.profiles = store.profiles;
  renderProfiles();
}

async function loadCharacterProfiles() {
  const result = await requestJson("/api/character-presets");
  if (!result || !Array.isArray(result.profiles)) {
    throw new Error("Format preset karakter tidak valid.");
  }
  state.characterProfiles = result.profiles;
  ui.characterProfile.replaceChildren();
  const defaultOption = document.createElement("option");
  defaultOption.value = "equal";
  defaultOption.textContent = "Default · tulang sama panjang";
  ui.characterProfile.appendChild(defaultOption);
  result.profiles.forEach(profile => {
    const option = document.createElement("option");
    option.value = profile.id;
    option.textContent = profile.name;
    ui.characterProfile.appendChild(option);
  });
  ui.characterProfile.value = state.characterProfiles.some(
    profile => profile.id === state.savedPageSettings.characterProfileId,
  ) ? state.savedPageSettings.characterProfileId : "equal";
}

function applyCharacterProfile(applyDefaultBends = true) {
  const selected = ui.characterProfile.value;
  const profile = state.characterProfiles.find(item => item.id === selected);
  state.targetLengths = profile
    ? { ...equalLengths, ...profile.lengths }
    : { ...equalLengths };
  state.headRadius = profile && Number.isFinite(profile.headRadius) ? profile.headRadius : 22;
  if (applyDefaultBends) {
    const defaults = profile && profile.defaultBends ? profile.defaultBends : {};
    state.bends = {
      arm: Number.isFinite(defaults.arm) ? Math.max(0, Math.min(100, defaults.arm)) : 30,
      leg: Number.isFinite(defaults.leg) ? Math.max(0, Math.min(100, defaults.leg)) : 30,
      torso: Number.isFinite(defaults.torso) ? Math.max(0, Math.min(100, defaults.torso)) : 30,
    };
    syncBendControls();
    persistBends();
  }
  renderFrame();
  setMappingStatus(profile
    ? `Bentuk karakter "${profile.name}" diterapkan pada rig Three.js.`
    : "Bentuk default dengan panjang tulang setara diterapkan.");
  if (applyDefaultBends) persistPageSettings();
}

function setCameraEnabled(enabled) {
  [ui.azimuth, ui.elevation, ui.zoom, ui.panX, ui.panY].forEach(input => { input.disabled = !enabled; });
  document.querySelectorAll("[data-azimuth]").forEach(button => { button.disabled = !enabled; });
  ui.resetCamera.disabled = !enabled;
}

function resetCamera() {
  if (!state.data) return;
  state.focusedJoint = null;
  state.camera = {
    azimuth: 0,
    elevation: 10,
    zoom: 1,
    panX: 0,
    panY: 0,
    baseDistance: Math.max(state.data.bounds.radius * 4, 460),
  };
  state.selectedJoint = null;
  syncCameraControls();
  renderFrame();
  persistCamera();
}

function persistCamera() {
  try {
    localStorage.setItem("bone-editor-bvh-three-camera-v1", JSON.stringify({
      ...state.camera,
      sourceName: state.sourceName,
      focusedJoint: state.focusedJoint,
    }));
  } catch (error) {
    setMappingStatus(`Kamera berubah, tetapi tidak dapat disimpan: ${error.message}`);
  }
}

function loadCamera() {
  try {
    const saved = JSON.parse(localStorage.getItem("bone-editor-bvh-three-camera-v1") || "null");
    if (!saved || typeof saved !== "object") return false;
    ["azimuth", "elevation", "zoom", "panX", "panY"].forEach(key => {
      if (Number.isFinite(saved[key])) state.camera[key] = saved[key];
    });
    state.savedCameraSourceName = typeof saved.sourceName === "string" ? saved.sourceName : "";
    state.savedFocusedJoint = typeof saved.focusedJoint === "string" ? saved.focusedJoint : null;
    return true;
  } catch (error) {
    setMappingStatus(`Pengaturan kamera tersimpan tidak dapat dibaca: ${error.message}`);
    return false;
  }
}

function displayBvh(text, sourceName, sourceKind = "library") {
  const data = window.BVHViewer.parseBvhContent(text);
  data.bounds = window.BVHViewer.calculateSceneBounds(data);
  stopPlayback();
  state.data = data;
  state.sourceName = sourceName;
  state.sourceKind = sourceKind;
  state.nodes = data.orderedNodes.filter(node => !node.isEndSite && node.channels.length > 0);
  state.nodesByName = new Map(data.orderedNodes.map(node => [node.name, node]));
  const sameSource = state.currentSourceName === sourceName;
  const candidate = sameSource
    ? state.assignments
    : state.latestRig ? state.latestRig.assignments : {};
  state.assignments = validAssignments(candidate);
  state.currentSourceName = sourceName;
  state.frame = 0;
  const canRestoreFocus = state.savedCameraSourceName === sourceName &&
    state.savedFocusedJoint &&
    state.nodesByName.has(state.savedFocusedJoint);
  state.focusedJoint = canRestoreFocus ? state.savedFocusedJoint : null;
  state.selectedJoint = state.focusedJoint;
  state.selectedBone = null;
  state.selectedPair = null;
  state.camera.baseDistance = Math.max(data.bounds.radius * 4, 460);
  ui.library.value = sourceName;
  ui.frame.disabled = false;
  ui.play.disabled = false;
  ui.stop.disabled = false;
  ui.suggest.disabled = false;
  ui.focus.disabled = !state.selectedJoint;
  setCameraEnabled(true);
  renderLists();
  renderFrame();
  setStatus(`${sourceName} siap · ${state.nodes.length} joint BVH`);
  if (state.latestRig && !sameSource) {
    setMappingStatus("Rig terakhir diterapkan otomatis. Joint yang tidak cocok dengan sumber ini diabaikan.");
  } else if (sameSource) {
    setMappingStatus(`Mapping untuk ${sourceName} diterapkan.`);
  }
  persistPageSettings();
  persistCamera();
  persistMapping(undefined, Object.keys(state.assignments).length > 0);
  startPlayback();
}

async function loadLibraryFile(name) {
  setStatus(`Memuat ${name}…`);
  const response = await fetch(`/api/bvh/${encodeURIComponent(name)}`);
  if (!response.ok) throw new Error(`HTTP ${response.status} saat memuat ${name}`);
  displayBvh(await response.text(), name, "library");
}

async function refreshLibrary(loadDefault) {
  const result = await requestJson("/api/bvh");
  if (!result || !Array.isArray(result.files) ||
      result.files.some(name => typeof name !== "string" || !name.toLowerCase().endsWith(".bvh"))) {
    throw new Error("Format daftar BVH dari server tidak valid.");
  }
  const current = state.data ? state.sourceName : "";
  ui.library.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = result.files.length ? "Pilih file BVH…" : "Folder bvh kosong";
  ui.library.appendChild(placeholder);
  result.files.forEach(name => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    ui.library.appendChild(option);
  });
  if (current && !result.files.includes(current)) {
    const option = document.createElement("option");
    option.value = current;
    option.textContent = `${current} (unggahan lokal)`;
    ui.library.appendChild(option);
  }
  ui.library.disabled = result.files.length === 0 && !current;
  if (current) ui.library.value = current;

  if (loadDefault && !state.data) {
    let restoreWarning = "";
    const savedSource = state.savedPageSettings;
    if (savedSource.sourceName && savedSource.sourceKind === "upload") {
      try {
        const contents = await readUploadedBvh(savedSource.sourceName);
        if (contents !== null) {
          if (![...ui.library.options].some(option => option.value === savedSource.sourceName)) {
            const option = document.createElement("option");
            option.value = savedSource.sourceName;
            option.textContent = `${savedSource.sourceName} (unggahan lokal tersimpan)`;
            ui.library.appendChild(option);
          }
          ui.library.disabled = false;
          ui.library.value = savedSource.sourceName;
          displayBvh(contents, savedSource.sourceName, "upload");
          return;
        }
        restoreWarning = `Unggahan BVH "${savedSource.sourceName}" tidak ditemukan di penyimpanan browser.`;
      } catch (error) {
        restoreWarning = `Unggahan BVH tersimpan gagal dibaca: ${error.message}`;
      }
    }

    const savedLibraryName = savedSource.sourceKind === "library" &&
      result.files.includes(savedSource.sourceName)
      ? savedSource.sourceName : "";
    if (savedSource.sourceName && !savedLibraryName && !restoreWarning) {
      restoreWarning = `BVH "${savedSource.sourceName}" tidak tersedia; memuat BVH default.`;
    }
    const defaultName = savedLibraryName ||
      (result.files.includes("sample-walk.bvh") ? "sample-walk.bvh" : result.files[0]);
    if (!defaultName) {
      setStatus("Tidak ada file BVH. Letakkan file .bvh di folder bvh.");
      if (restoreWarning) setMappingStatus(restoreWarning);
      return;
    }
    ui.library.value = defaultName;
    await loadLibraryFile(defaultName);
    if (restoreWarning) setMappingStatus(restoreWarning);
  }
}

function selectPresetCamera(button) {
  state.camera.azimuth = Number(button.dataset.azimuth);
  state.camera.elevation = 10;
  state.camera.panX = 0;
  state.camera.panY = 0;
  syncCameraControls();
  renderFrame();
  persistCamera();
}

function pointerPosition(event) {
  const rect = ui.canvas.getBoundingClientRect();
  pointerNdc.set(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  );
}

function onPointerDown(event) {
  if (!state.data) return;
  ui.canvas.setPointerCapture(event.pointerId);
  state.drag = {
    pointerId: event.pointerId,
    button: event.button,
    x: event.clientX,
    y: event.clientY,
    pan: event.shiftKey || event.button === 2,
    moved: false,
  };
}

function onPointerMove(event) {
  if (!state.drag || state.drag.pointerId !== event.pointerId) return;
  const dx = event.clientX - state.drag.x;
  const dy = event.clientY - state.drag.y;
  state.drag.x = event.clientX;
  state.drag.y = event.clientY;
  if (Math.abs(dx) + Math.abs(dy) > 2) state.drag.moved = true;
  if (state.drag.pan) {
    const units = state.camera.baseDistance / state.camera.zoom /
      Math.max(1, ui.canvas.clientHeight);
    state.camera.panX -= dx * units;
    state.camera.panY += dy * units;
    state.camera.panX = Math.max(-100, Math.min(100, state.camera.panX));
    state.camera.panY = Math.max(-100, Math.min(100, state.camera.panY));
    syncCameraControls();
  } else {
    state.camera.azimuth = ((state.camera.azimuth + dx * 0.45 + 180) % 360 + 360) % 360 - 180;
    state.camera.elevation = ((state.camera.elevation + dy * 0.45 + 180) % 360 + 360) % 360 - 180;
    syncCameraControls();
  }
  renderFrame();
}

function onPointerUp(event) {
  if (!state.drag || state.drag.pointerId !== event.pointerId) return;
  const moved = state.drag.moved;
  const button = state.drag.button;
  state.drag = null;
  if (moved) {
    persistCamera();
    return;
  }
  if (button !== 0) return;
  pointerPosition(event);
  raycaster.setFromCamera(pointerNdc, camera);
  const hitTargets = [...visualMeshes.values()].flat().filter(mesh => mesh.visible);
  const hits = raycaster.intersectObjects(hitTargets, false);
  if (hits.length) {
    const boneId = hits[0].object.userData.boneId;
    const jointName = Object.keys(state.assignments).find(name => state.assignments[name] === boneId);
    state.selectedBone = boneId;
    if (jointName) state.selectedJoint = jointName;
    renderLists();
    renderFrame();
  }
}

function attachEvents() {
  ui.library.addEventListener("change", async () => {
    if (!ui.library.value) return;
    try {
      await loadLibraryFile(ui.library.value);
    } catch (error) {
      setStatus(`Gagal memuat ${ui.library.value}: ${error.message}`);
    }
  });
  ui.refresh.addEventListener("click", async () => {
    try {
      await refreshLibrary(false);
      setStatus("Daftar BVH diperbarui.");
    } catch (error) {
      setStatus(`Gagal memperbarui daftar BVH: ${error.message}`);
    }
  });
  ui.file.addEventListener("change", async () => {
    const file = ui.file.files && ui.file.files[0];
    if (!file) return;
    try {
      const contents = await file.text();
      displayBvh(contents, file.name, "upload");
      let option = [...ui.library.options].find(item => item.value === file.name);
      if (!option) {
        option = document.createElement("option");
        option.value = file.name;
        option.textContent = `${file.name} (unggahan lokal tersimpan)`;
        ui.library.appendChild(option);
      }
      ui.library.value = file.name;
      try {
        await storeUploadedBvh(file.name, contents);
      } catch (error) {
        setMappingStatus(`BVH dimuat, tetapi tidak dapat dipulihkan setelah page load: ${error.message}`);
      }
    } catch (error) {
      setStatus(`Gagal membaca ${file.name}: ${error.message}`);
    } finally {
      ui.file.value = "";
    }
  });
  ui.play.addEventListener("click", () => state.timer ? stopPlayback() : startPlayback());
  ui.stop.addEventListener("click", () => {
    stopPlayback();
    state.frame = 0;
    renderFrame();
  });
  ui.frame.addEventListener("input", () => {
    state.frame = Number(ui.frame.value);
    renderFrame();
  });
  ui.resetCamera.addEventListener("click", resetCamera);
  ui.focus.addEventListener("click", () => {
    if (!state.selectedJoint) return;
    state.focusedJoint = state.selectedJoint;
    state.camera.panX = 0;
    state.camera.panY = 0;
    renderFrame();
    persistCamera();
  });
  [ui.azimuth, ui.elevation, ui.zoom, ui.panX, ui.panY].forEach(input => {
    input.addEventListener("input", () => {
      state.camera.azimuth = Number(ui.azimuth.value);
      state.camera.elevation = Number(ui.elevation.value);
      state.camera.zoom = Number(ui.zoom.value);
      state.camera.panX = Number(ui.panX.value);
      state.camera.panY = Number(ui.panY.value);
      renderFrame();
      persistCamera();
    });
  });
  document.querySelectorAll("[data-azimuth]").forEach(button =>
    button.addEventListener("click", () => selectPresetCamera(button)),
  );
  ui.suggest.addEventListener("click", applySuggestion);
  ui.saveProfile.addEventListener("click", saveProfile);
  ui.characterProfile.addEventListener("change", () => { ui.applyCharacter.disabled = false; });
  ui.applyCharacter.addEventListener("click", () => {
    applyCharacterProfile();
    ui.applyCharacter.disabled = true;
  });
  ui.showSkeletonHelper.addEventListener("change", () => {
    state.showSkeletonHelper = ui.showSkeletonHelper.checked;
    renderFrame();
  });
  [
    ["arm", ui.bendArm],
    ["leg", ui.bendLeg],
    ["torso", ui.bendTorso],
  ].forEach(([group, input]) => {
    input.addEventListener("input", () => {
      state.bends[group] = Number(input.value);
      syncBendControls();
      renderFrame();
      persistBends();
    });
  });
  ui.canvas.addEventListener("pointerdown", onPointerDown);
  ui.canvas.addEventListener("pointermove", onPointerMove);
  ui.canvas.addEventListener("pointerup", onPointerUp);
  ui.canvas.addEventListener("pointercancel", () => { state.drag = null; });
  ui.canvas.addEventListener("contextmenu", event => event.preventDefault());
  ui.canvas.addEventListener("wheel", event => {
    if (!state.data) return;
    event.preventDefault();
    state.camera.zoom = Math.max(0.25, Math.min(4, state.camera.zoom * Math.exp(-event.deltaY * 0.001)));
    syncCameraControls();
    renderFrame();
    persistCamera();
  }, { passive: false });
  window.addEventListener("resize", resizeRenderer);
  if ("ResizeObserver" in window) new ResizeObserver(resizeRenderer).observe(ui.canvas.parentElement);
}

function initialize() {
  attachEvents();
  loadPageSettings();
  loadCamera();
  loadBends();
  syncCameraControls();
  resizeRenderer();
  Promise.allSettled([loadStore(), loadCharacterProfiles()]).then(async results => {
    if (results[0].status === "rejected") {
      setMappingStatus(`Mapping tersimpan gagal dimuat: ${results[0].reason.message}`);
    }
    if (results[1].status === "rejected") {
      ui.characterProfile.disabled = true;
      ui.applyCharacter.disabled = true;
      setMappingStatus(`Preset karakter gagal dimuat: ${results[1].reason.message}`);
    }
    applyCharacterProfile(false);
    try {
      await refreshLibrary(true);
    } catch (error) {
      setStatus(`Gagal memuat daftar BVH: ${error.message}`);
    }
  });
}

window.addEventListener("DOMContentLoaded", initialize, { once: true });
