'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createPrompt, parseTranslation } = require('./narration-translation.js');
const {
  FRAME_RATE: NARRATION_FRAME_RATE,
  buildWordTimings,
  getAlignmentDurationSeconds,
  validateCharacterAlignment,
} = require('./narration-timing.js');

const ROOT = __dirname;
const BVH_DIR = path.join(ROOT, 'bvh');
const MAPPINGS_DIR = path.join(ROOT, 'mappings');
const CHARACTER_ANIMATIONS_DIR = path.join(ROOT, 'animations');
const NON_CHARACTER_ANIMATION_JSON_FILES = new Set([
  'rocket-exit.json',
  'sound-cues.json',
]);
const MAPPINGS_FILE = path.join(MAPPINGS_DIR, 'rigs.json');
const CHARACTER_PRESETS_FILE = path.join(MAPPINGS_DIR, 'characters.json');
const KEYFRAME_PRESETS_FILE = path.join(MAPPINGS_DIR, 'keyframes.json');
const CHARACTER_ANIMATIONS_FILE = path.join(MAPPINGS_DIR, 'character-animations.json');
const THEATRE_STATE_FILE = path.join(ROOT, 'theatre-state.json');
const ASTRONAUT_ANIMATION_TIMELINE_FILE = path.join(
  MAPPINGS_DIR,
  'astronaut-animation-timeline.json'
);
const NARRATION_TIMELINE_FILE = path.join(MAPPINGS_DIR, 'narration-timeline.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_MAPPING_BODY = 1024 * 1024;
const MAX_KEYFRAME_PRESET_BODY = 16 * 1024 * 1024;
const MAX_CHARACTER_ANIMATION_BODY = 16 * 1024 * 1024;
const MAX_THEATRE_STATE_BODY = 16 * 1024 * 1024;
const MAX_TIMELINE_SYNC_BODY = 1024 * 1024;
const MAX_NARRATION_BODY = 4 * 1024 * 1024;
const MAX_NARRATION_TEXT_LENGTH = 5000;
const MAX_NARRATION_AUDIO_SIZE = 50 * 1024 * 1024;
const MAX_NARRATION_RESPONSE_SIZE = 70 * 1024 * 1024;
const ASTRONAUT_TIMELINE_FRAME_RATE = 30;
const TIMELINE_ACCESS_TOKEN = crypto.randomBytes(32).toString('base64url');
const timelineClients = new Map();
let translationInProgress = false;
let latestTimelineSnapshot = null;
const EMPTY_MAPPING_STORE = {
  version: 1,
  currentSourceName: '',
  currentAssignments: {},
  latestRig: null,
  profiles: [],
};
const EMPTY_CHARACTER_PRESET_STORE = { version: 1, profiles: [] };
const EMPTY_KEYFRAME_PRESET_STORE = { version: 1, profiles: [] };
const EMPTY_ASTRONAUT_ANIMATION_TIMELINE = { version: 1, clips: [] };
const EMPTY_NARRATION_TIMELINE = { version: 1, items: [] };
const DEFAULT_ASTRONAUT_SETTINGS = {
  version: 1,
  actorRotationScale: 1,
  headRotationScale: 0.75,
  headPitchOffsetDegrees: 12,
  footRotationScale: 0.15,
  legLowering: 0.05,
  headDepthOffsetMeters: 0,
  rigCorrections: {},
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bvh': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
};

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    'Content-Type': MIME_TYPES['.json'],
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data));
}

function isLocalClientAddress(address = '') {
  if (address === '::1' || address.startsWith('127.') ||
      address.startsWith('::ffff:127.')) {
    return true;
  }
  const normalizedAddress = address.startsWith('::ffff:')
    ? address.slice('::ffff:'.length)
    : address;
  return getNetworkAddresses().includes(normalizedAddress);
}

function isValidTimelineToken(token) {
  return typeof token === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(token) &&
    crypto.timingSafeEqual(
      Buffer.from(token),
      Buffer.from(TIMELINE_ACCESS_TOKEN)
    );
}

function getNetworkAddresses() {
  return Object.values(os.networkInterfaces())
    .flatMap(interfaces => interfaces || [])
    .filter(address => address.family === 'IPv4' && !address.internal &&
      !address.address.startsWith('169.254.'))
    .map(address => address.address);
}

function sendTimelineEvent(client, eventName, payload) {
  if (client.response.destroyed) return false;
  try {
    client.response.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    return true;
  } catch (error) {
    console.error('Gagal mengirim event timeline:', error);
    return false;
  }
}

function broadcastTimelineEvent(eventName, payload, role, clientId) {
  timelineClients.forEach(client => {
    if ((role && client.role !== role) || (clientId && client.id !== clientId)) return;
    sendTimelineEvent(client, eventName, payload);
  });
}

function broadcastTimelinePresence() {
  const activeCount = [...timelineClients.values()]
    .filter(client => client.role === 'timeline').length;
  broadcastTimelineEvent('timeline-presence', { activeCount }, 'editor');
}

function isAllowedRemoteTimelineRequest(request, url) {
  if (request.method === 'GET' && url.pathname === '/timeline.html') {
    return isValidTimelineToken(url.searchParams.get('token'));
  }
  if (request.method === 'GET' &&
      [
        '/timeline.js',
        '/timeline.css',
        '/audio/chiptune-sfx.js',
        '/audio/timeline-layout.mjs',
        '/animations/sound-cues.json',
      ].includes(url.pathname)) {
    return true;
  }
  if (request.method === 'GET' && url.pathname === '/api/timeline-events') {
    return url.searchParams.get('role') === 'timeline' &&
      isValidTimelineToken(url.searchParams.get('token'));
  }
  if (request.method === 'POST' && url.pathname === '/api/timeline-sync') {
    return true;
  }
  return false;
}

function handleTimelineEvents(request, response, url) {
  const role = url.searchParams.get('role');
  if (!['editor', 'timeline'].includes(role)) {
    sendJson(response, 400, { error: 'Peran koneksi timeline tidak valid.' });
    return;
  }
  if (role === 'timeline' && !isValidTimelineToken(url.searchParams.get('token'))) {
    sendJson(response, 401, { error: 'Token akses timeline tidak valid.' });
    return;
  }
  if (role === 'editor' && !isLocalClientAddress(request.socket.remoteAddress)) {
    sendJson(response, 403, { error: 'Koneksi editor utama hanya tersedia secara lokal.' });
    return;
  }

  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.write('retry: 1500\n\n');
  const client = {
    id: crypto.randomUUID(),
    role,
    response,
    heartbeat: setInterval(() => {
      if (!response.destroyed) response.write(': keep-alive\n\n');
    }, 15000),
  };
  timelineClients.set(client.id, client);
  sendTimelineEvent(client, 'timeline-welcome', { clientId: client.id, role });
  if (role === 'timeline' && latestTimelineSnapshot) {
    sendTimelineEvent(client, 'timeline-state', latestTimelineSnapshot);
  }
  broadcastTimelinePresence();

  response.on('close', () => {
    clearInterval(client.heartbeat);
    if (!timelineClients.delete(client.id)) return;
    if (role === 'timeline') broadcastTimelinePresence();
  });
}

async function listBvhFiles() {
  const entries = await fs.readdir(BVH_DIR, { withFileTypes: true });
  return entries
    .filter(entry => entry.isFile() && /\.bvh$/i.test(entry.name))
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b, 'id', { sensitivity: 'base' }));
}

function validateAssignments(assignments, label) {
  if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) {
    throw new Error(`${label} harus berupa objek.`);
  }
  const entries = Object.entries(assignments);
  if (entries.length > 1000) throw new Error(`${label} berisi terlalu banyak joint.`);
  entries.forEach(([jointName, boneId]) => {
    if (!jointName.trim() || jointName.length > 200 ||
        typeof boneId !== 'string' || !boneId.trim() || boneId.length > 80) {
      throw new Error(`Isi ${label} tidak valid.`);
    }
  });
}

function validateMappingStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store) ||
      store.version !== 1 || typeof store.currentSourceName !== 'string' ||
      store.currentSourceName.length > 200 || !Array.isArray(store.profiles)) {
    throw new Error('Struktur file mapping tidak valid.');
  }
  validateAssignments(store.currentAssignments, 'currentAssignments');
  if (store.latestRig !== null) {
    if (!store.latestRig || typeof store.latestRig !== 'object' ||
        typeof store.latestRig.sourceName !== 'string' || store.latestRig.sourceName.length > 200) {
      throw new Error('latestRig tidak valid.');
    }
    validateAssignments(store.latestRig.assignments, 'latestRig.assignments');
  }
  if (store.profiles.length > 500) throw new Error('Jumlah preset mapping melebihi batas.');
  const ids = new Set();
  store.profiles.forEach(profile => {
    if (!profile || typeof profile !== 'object' ||
        typeof profile.id !== 'string' || !/^map-[a-z0-9-]{1,100}$/i.test(profile.id) ||
        typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 80 ||
        typeof profile.sourceName !== 'string' || profile.sourceName.length > 200) {
      throw new Error('Data preset mapping tidak valid.');
    }
    if (ids.has(profile.id)) throw new Error('ID preset mapping harus unik.');
    ids.add(profile.id);
    validateAssignments(profile.assignments, `profiles.${profile.id}.assignments`);
  });
}

function validateCharacterPresetStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store) ||
      store.version !== 1 || !Array.isArray(store.profiles) || store.profiles.length > 500) {
    throw new Error('Struktur file preset karakter tidak valid.');
  }
  const ids = new Set();
  const names = new Set();
  store.profiles.forEach(profile => {
    if (!profile || typeof profile !== 'object' ||
        typeof profile.id !== 'string' || !/^char-[a-z0-9-]{1,100}$/i.test(profile.id) ||
        typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 80) {
      throw new Error('Data preset karakter tidak valid.');
    }
    const normalizedName = profile.name.trim().toLocaleLowerCase();
    if (ids.has(profile.id) || names.has(normalizedName)) {
      throw new Error('ID dan nama preset karakter harus unik.');
    }
    ids.add(profile.id);
    names.add(normalizedName);
    if (!profile.lengths || typeof profile.lengths !== 'object' || Array.isArray(profile.lengths)) {
      throw new Error(`Panjang tulang preset ${profile.id} tidak valid.`);
    }
    const lengths = Object.entries(profile.lengths);
    if (!lengths.length || lengths.length > 100 || lengths.some(([boneId, value]) =>
      !boneId.trim() || boneId.length > 80 || typeof value !== 'number' ||
      !Number.isFinite(value) || value < 0 || value > 200)) {
      throw new Error(`Panjang tulang preset ${profile.id} tidak valid.`);
    }
    if (!profile.defaultBends || typeof profile.defaultBends !== 'object' ||
        Array.isArray(profile.defaultBends)) {
      throw new Error(`Lengkungan default preset ${profile.id} tidak valid.`);
    }
    ['arm', 'leg', 'torso'].forEach(group => {
      const value = profile.defaultBends[group];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
        throw new Error(`Lengkungan default preset ${profile.id} tidak valid.`);
      }
    });
    if (profile.headRadius !== undefined &&
        (typeof profile.headRadius !== 'number' || !Number.isFinite(profile.headRadius) ||
         profile.headRadius < 0 || profile.headRadius > 200)) {
      throw new Error(`Radius kepala preset ${profile.id} tidak valid.`);
    }
    if (profile.astronautSettings !== undefined) {
      validateAstronautSettings(profile.astronautSettings);
    }
  });
}

function validateAstronautSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      settings.version !== 1) {
    throw new Error('Struktur aturan astronot tidak valid.');
  }
  const ranges = {
    actorRotationScale: [0, 1.5],
    headRotationScale: [0, 1.5],
    headPitchOffsetDegrees: [0, 20],
    footRotationScale: [0, 1.5],
    legLowering: [0, 0.15],
    headDepthOffsetMeters: [-0.30, 0.30],
  };
  Object.entries(ranges).forEach(([key, [min, max]]) => {
    const value = settings[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new Error(`Nilai ${key} harus berada antara ${min} dan ${max}.`);
    }
  });
  if (settings.rigCorrections !== undefined) {
    validateRigCorrections(settings.rigCorrections, 'Koreksi rig karakter');
  }
}

function validateRigCorrections(corrections, label) {
  if (!corrections || typeof corrections !== 'object' || Array.isArray(corrections) ||
      Object.keys(corrections).length > 100) {
    throw new Error(`${label} tidak valid.`);
  }
  Object.entries(corrections).forEach(([groupId, correction]) => {
    if (!/^[a-z0-9_.-]{1,100}$/i.test(groupId) ||
        !correction || typeof correction !== 'object' || Array.isArray(correction) ||
        Object.keys(correction).length !== 3 ||
        !Array.isArray(correction.rotation) || correction.rotation.length !== 3 ||
        !Array.isArray(correction.position) || correction.position.length !== 3 ||
        correction.rotation.some(value =>
          typeof value !== 'number' || !Number.isFinite(value) || value < -3600 || value > 3600
        ) ||
        correction.position.some(value =>
          typeof value !== 'number' || !Number.isFinite(value) || value < -1000 || value > 1000
        ) ||
        typeof correction.lengthScale !== 'number' ||
        !Number.isFinite(correction.lengthScale) ||
        correction.lengthScale < 10 || correction.lengthScale > 300) {
      throw new Error(`${label} untuk bagian rig "${groupId}" tidak valid.`);
    }
  });
}

function validateKeyframePresetStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store) ||
      store.version !== 1 || !Array.isArray(store.profiles) || store.profiles.length > 500) {
    throw new Error('Struktur file preset keyframe tidak valid.');
  }
  const ids = new Set();
  const names = new Set();
  store.profiles.forEach(profile => {
    if (!profile || typeof profile !== 'object' ||
        typeof profile.id !== 'string' || !/^kf-[a-z0-9-]{1,100}$/i.test(profile.id) ||
        typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 80) {
      throw new Error('Data preset keyframe tidak valid.');
    }
    const normalizedName = profile.name.trim().toLocaleLowerCase();
    if (ids.has(profile.id) || names.has(normalizedName)) {
      throw new Error('ID dan nama preset keyframe harus unik.');
    }
    ids.add(profile.id);
    names.add(normalizedName);

    const data = profile.data;
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        data.format !== 'bone-editor-keyframes' || data.version !== 1 ||
        !Array.isArray(data.keyframes) || data.keyframes.length < 1 ||
        data.keyframes.length > 200000) {
      throw new Error(`Isi JSON preset ${profile.id} tidak valid.`);
    }
    if (data.startFrame !== undefined &&
        (!Number.isSafeInteger(data.startFrame) || data.startFrame < 1)) {
      throw new Error(`Frame awal preset ${profile.id} tidak valid.`);
    }
    if (data.fps !== undefined &&
        (!Number.isInteger(data.fps) || data.fps < 1 || data.fps > 60)) {
      throw new Error(`FPS preset ${profile.id} tidak valid.`);
    }
    if (data.frameCount !== undefined &&
        (!Number.isSafeInteger(data.frameCount) || data.frameCount < 1)) {
      throw new Error(`Jumlah frame preset ${profile.id} tidak valid.`);
    }

    const keyframes = new Set();
    data.keyframes.forEach(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          typeof item.property !== 'string' || !/^[a-z0-9_.-]{1,100}$/i.test(item.property) ||
          !Number.isSafeInteger(item.offset) || item.offset < 0 ||
          typeof item.value !== 'number' || !Number.isFinite(item.value)) {
        throw new Error(`Keyframe pada preset ${profile.id} tidak valid.`);
      }
      const key = `${item.property}:${item.offset}`;
      if (keyframes.has(key)) {
        throw new Error(`Keyframe duplikat pada preset ${profile.id}.`);
      }
      keyframes.add(key);
    });
  });
}

function validateCharacterAnimationStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store) ||
      store.version !== 1 || !Array.isArray(store.animations) || store.animations.length > 200) {
    throw new Error('Struktur file animasi karakter tidak valid.');
  }
  const ids = new Set();
  const names = new Set();
  let totalKeyframes = 0;
  store.animations.forEach(animation => {
    if (!animation || typeof animation !== 'object' || Array.isArray(animation) ||
        typeof animation.id !== 'string' || !/^anim-[a-z0-9-]{1,100}$/i.test(animation.id) ||
        typeof animation.name !== 'string' || !animation.name.trim() ||
        animation.name.length > 100 ||
        typeof animation.duration !== 'number' || !Number.isFinite(animation.duration) ||
        animation.duration < 0 || animation.duration > 3600 ||
        !Number.isInteger(animation.fps) || animation.fps < 1 || animation.fps > 120 ||
        !Array.isArray(animation.keyframes) || animation.keyframes.length < 1 ||
        animation.keyframes.length > 50000) {
      throw new Error('Data animasi karakter tidak valid.');
    }
    const normalizedName = animation.name.trim().toLocaleLowerCase();
    if (ids.has(animation.id) || names.has(normalizedName)) {
      throw new Error('ID dan nama animasi karakter harus unik.');
    }
    ids.add(animation.id);
    names.add(normalizedName);
    if (animation.source !== undefined &&
        (typeof animation.source !== 'string' || animation.source.length > 200)) {
      throw new Error(`Sumber animasi ${animation.id} tidak valid.`);
    }
    if (animation.calibrationScales !== undefined) {
      const scaleKeys = [
        'armBend',
        'legBend',
        'torsoBend',
        'actorRotationScale',
        'headRotationScale',
        'headPitchOffset',
        'footRotationScale',
        'legLowering',
        'headDepthOffset',
      ];
      const scales = animation.calibrationScales;
      if (!scales || typeof scales !== 'object' || Array.isArray(scales) ||
          Object.keys(scales).length !== scaleKeys.length ||
          scaleKeys.some(key => !Number.isFinite(scales[key]) || scales[key] < 0 || scales[key] > 2)) {
        throw new Error(`Skala pengaturan animasi ${animation.id} tidak valid.`);
      }
    }
    if (animation.rigCorrections !== undefined) {
      validateRigCorrections(
        animation.rigCorrections,
        `Koreksi rig animasi ${animation.id}`
      );
    }
    if (animation.boneLengths !== undefined) {
      const lengths = animation.boneLengths;
      if (!lengths || typeof lengths !== 'object' || Array.isArray(lengths) ||
          !Number.isFinite(lengths.height) || lengths.height <= 0 ||
          Object.keys(lengths).length < 2 ||
          Object.entries(lengths).some(([boneId, length]) =>
            !/^(height|[a-z0-9_.-]{1,100})$/i.test(boneId) ||
            !Number.isFinite(length) || length <= 0 || length > 100
          )) {
        throw new Error(`Data panjang tulang animasi ${animation.id} tidak valid.`);
      }
    }

    let previousTime = -1;
    animation.keyframes.forEach(keyframe => {
      if (!keyframe || typeof keyframe !== 'object' || Array.isArray(keyframe) ||
          typeof keyframe.time !== 'number' || !Number.isFinite(keyframe.time) ||
          keyframe.time < 0 || keyframe.time > animation.duration ||
          keyframe.time <= previousTime ||
          !keyframe.pose || typeof keyframe.pose !== 'object' || Array.isArray(keyframe.pose)) {
        throw new Error(`Keyframe animasi ${animation.id} tidak valid.`);
      }
      previousTime = keyframe.time;
      const entries = Object.entries(keyframe.pose);
      if (!entries.length || entries.length > 100) {
        throw new Error(`Pose keyframe ${animation.id} tidak valid.`);
      }
      entries.forEach(([groupId, transform]) => {
        if (!/^[a-z0-9_.-]{1,100}$/i.test(groupId) ||
            !transform || typeof transform !== 'object' || Array.isArray(transform)) {
          throw new Error(`Transform visual ${groupId} pada animasi ${animation.id} tidak valid.`);
        }
        for (const [property, length] of [['position', 3], ['quaternion', 4]]) {
          if (transform[property] !== undefined &&
              (!Array.isArray(transform[property]) || transform[property].length !== length ||
               !transform[property].every(value =>
                 typeof value === 'number' && Number.isFinite(value)))) {
            throw new Error(`${property} visual ${groupId} pada animasi ${animation.id} tidak valid.`);
          }
        }
        if (transform.position === undefined && transform.quaternion === undefined) {
          throw new Error(`Transform visual ${groupId} pada animasi ${animation.id} kosong.`);
        }
      });
    });
    totalKeyframes += animation.keyframes.length;
    if (totalKeyframes > 100000) {
      throw new Error('Jumlah total keyframe animasi karakter melebihi batas.');
    }
  });
}

function validateAstronautAnimationTimeline(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store) ||
      store.version !== 1 || !Array.isArray(store.clips) || store.clips.length > 1000) {
    throw new Error('Struktur timeline animasi astronot tidak valid.');
  }
  const ids = new Set();
  store.clips.forEach(clip => {
    if (!clip || typeof clip !== 'object' || Array.isArray(clip) ||
        typeof clip.id !== 'string' || !/^clip-[a-z0-9-]{1,100}$/i.test(clip.id) ||
        typeof clip.animationId !== 'string' ||
        !/^anim-[a-z0-9-]{1,100}$/i.test(clip.animationId) ||
        !Number.isSafeInteger(clip.startFrame) || clip.startFrame < 0 ||
        (clip.durationFrames !== undefined &&
          (!Number.isSafeInteger(clip.durationFrames) || clip.durationFrames < 1)) ||
        ids.has(clip.id)) {
      throw new Error('Penempatan klip animasi astronot tidak valid.');
    }
    ids.add(clip.id);
  });
}

async function readMappingStore() {
  try {
    const raw = await fs.readFile(MAPPINGS_FILE, 'utf8');
    const store = JSON.parse(raw);
    validateMappingStore(store);
    return store;
  } catch (error) {
    if (error.code === 'ENOENT') return EMPTY_MAPPING_STORE;
    throw error;
  }
}

async function readCharacterPresetStore() {
  try {
    const raw = await fs.readFile(CHARACTER_PRESETS_FILE, 'utf8');
    const store = JSON.parse(raw);
    validateCharacterPresetStore(store);
    return store;
  } catch (error) {
    if (error.code === 'ENOENT') return EMPTY_CHARACTER_PRESET_STORE;
    throw error;
  }
}

async function readAstronautSettings() {
  const store = await readCharacterPresetStore();
  const astronaut = store.profiles.find(profile => profile.id === 'char-astronaut');
  if (!astronaut || !astronaut.astronautSettings) return DEFAULT_ASTRONAUT_SETTINGS;
  return {
    ...DEFAULT_ASTRONAUT_SETTINGS,
    ...astronaut.astronautSettings,
  };
}

async function readKeyframePresetStore() {
  try {
    const raw = await fs.readFile(KEYFRAME_PRESETS_FILE, 'utf8');
    const store = JSON.parse(raw);
    validateKeyframePresetStore(store);
    return store;
  } catch (error) {
    if (error.code === 'ENOENT') return EMPTY_KEYFRAME_PRESET_STORE;
    throw error;
  }
}

async function readAstronautAnimationTimeline() {
  try {
    const raw = await fs.readFile(ASTRONAUT_ANIMATION_TIMELINE_FILE, 'utf8');
    const store = JSON.parse(raw);
    validateAstronautAnimationTimeline(store);
    return store;
  } catch (error) {
    if (error.code === 'ENOENT') return EMPTY_ASTRONAUT_ANIMATION_TIMELINE;
    throw error;
  }
}

function validateTheatreState(state) {
  const sequence = state && state.sheetsById &&
    state.sheetsById.Scene && state.sheetsById.Scene.sequence;
  if (!sequence || sequence.type !== 'PositionalSequence' ||
      !Number.isFinite(sequence.length) || sequence.length < 0 ||
      !Number.isFinite(sequence.subUnitsPerUnit) || sequence.subUnitsPerUnit <= 0 ||
      !sequence.tracksByObject || typeof sequence.tracksByObject !== 'object' ||
      Array.isArray(sequence.tracksByObject)) {
    throw new Error('Data timeline Theatre.js tidak valid.');
  }
  const objectTracks = Object.values(sequence.tracksByObject);
  if (objectTracks.length > 100) {
    throw new Error('Jumlah track Theatre.js terlalu besar.');
  }
  let totalKeyframes = 0;
  objectTracks.forEach(objectTrack => {
    if (!objectTrack || !objectTrack.trackData ||
        typeof objectTrack.trackData !== 'object' || Array.isArray(objectTrack.trackData)) {
      throw new Error('Data track Theatre.js tidak valid.');
    }
    Object.values(objectTrack.trackData).forEach(track => {
      if (!track || track.type !== 'BasicKeyframedTrack' ||
          !Array.isArray(track.keyframes)) {
        throw new Error('Data keyframe Theatre.js tidak valid.');
      }
      totalKeyframes += track.keyframes.length;
      track.keyframes.forEach(keyframe => {
        if (!keyframe || typeof keyframe.id !== 'string' ||
            !Number.isFinite(keyframe.position) || keyframe.position < 0 ||
            !Array.isArray(keyframe.handles) || keyframe.handles.length !== 4 ||
            keyframe.handles.some(value => !Number.isFinite(value))) {
          throw new Error('Nilai keyframe Theatre.js tidak valid.');
        }
      });
    });
  });
  if (totalKeyframes > 100000) {
    throw new Error('Jumlah keyframe Theatre.js terlalu besar.');
  }
}

async function readTheatreState() {
  const state = JSON.parse(await fs.readFile(THEATRE_STATE_FILE, 'utf8'));
  validateTheatreState(state);
  return state;
}

function characterAnimationFilename(name) {
  let baseName = String(name).trim().normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/g, '')
    .slice(0, 100);
  if (!baseName) throw new Error('Nama animasi tidak dapat dijadikan nama file.');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(baseName)) {
    baseName = `_${baseName}`;
  }
  return `${baseName}.json`;
}

function validateCharacterAnimationFilenames(store) {
  const fileNames = new Set();
  store.animations.forEach(animation => {
    const fileName = characterAnimationFilename(animation.name).toLocaleLowerCase();
    if (fileNames.has(fileName)) {
      throw new Error(`Nama animasi menghasilkan nama file duplikat: ${fileName}`);
    }
    fileNames.add(fileName);
  });
}

async function readCharacterAnimationFiles() {
  let entries;
  try {
    entries = await fs.readdir(CHARACTER_ANIMATIONS_DIR, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    const fileName = entry.name.toLocaleLowerCase();
    if (!entry.isFile() || !fileName.endsWith('.json') ||
        NON_CHARACTER_ANIMATION_JSON_FILES.has(fileName)) continue;
    const filePath = path.join(CHARACTER_ANIMATIONS_DIR, entry.name);
    try {
      const animation = JSON.parse(await fs.readFile(filePath, 'utf8'));
      validateCharacterAnimationStore({ version: 1, animations: [animation] });
      files.push({ animation, fileName: entry.name });
    } catch (error) {
      throw new Error(`File animasi "${entry.name}" tidak valid: ${error.message}`);
    }
  }
  return files;
}

async function readCharacterAnimationStore() {
  const files = await readCharacterAnimationFiles();
  if (files.length) {
    const store = {
      version: 1,
      animations: files
        .sort((first, second) => first.animation.name.localeCompare(second.animation.name))
        .map(file => file.animation),
    };
    validateCharacterAnimationStore(store);
    return store;
  }
  try {
    const raw = await fs.readFile(CHARACTER_ANIMATIONS_FILE, 'utf8');
    const store = JSON.parse(raw);
    validateCharacterAnimationStore(store);
    return store;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, animations: [] };
    throw error;
  }
}

async function readJsonBody(request, maxBytes = MAX_MAPPING_BODY) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxBytes) {
      const error = new Error('Data JSON terlalu besar.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('JSON mapping tidak valid.');
    error.statusCode = 400;
    throw error;
  }
}

async function writeJsonStore(filePath, prefix, store) {
  const temporaryFile = path.join(MAPPINGS_DIR, `${prefix}-${crypto.randomUUID()}.tmp`);
  await fs.mkdir(MAPPINGS_DIR, { recursive: true });
  try {
    await fs.writeFile(temporaryFile, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryFile, filePath);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
}

function getNarrationDirectory(title) {
  const normalizedTitle = title.trim().normalize('NFC');
  const slug = normalizedTitle
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'narasi';
  const titleHash = crypto.createHash('sha256').update(normalizedTitle).digest('hex').slice(0, 8);
  return path.join(ROOT, 'narasi', `${slug}-${titleHash}`);
}

function validateNarrationProject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project) ||
      typeof project.title !== 'string' || !project.title.trim() ||
      project.title.length > 200 || typeof project.narrative !== 'string' ||
      project.narrative.length > 100000 || !Array.isArray(project.sentences) ||
      project.sentences.length > 500) {
    throw new Error('Data narasi tidak valid.');
  }
  project.sentences.forEach(sentence => {
    if (!sentence || typeof sentence !== 'object' ||
        typeof sentence.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(sentence.id) ||
        typeof sentence.text !== 'string' || sentence.text.length > 20000 ||
        (sentence.indonesianText !== undefined &&
          (typeof sentence.indonesianText !== 'string' || sentence.indonesianText.length > 20000)) ||
        typeof sentence.description !== 'string' || sentence.description.length > 5000 ||
        typeof sentence.emotion !== 'string' || sentence.emotion.length > 40) {
      throw new Error('Data kalimat narasi tidak valid.');
    }
  });
}

function translateWithCopilot(prompt, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn('copilot', [
      '--silent', '--no-custom-instructions', '--disable-builtin-mcps',
      '--available-tools=none', '--no-ask-user', '--no-auto-update', '--no-color',
      '--sync-session=off',
    ], { cwd: os.tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(value);
    };
    const stop = message => {
      child.kill();
      finish(new Error(message));
    };
    const abort = () => stop('Permintaan terjemahan dibatalkan.');
    const timer = setTimeout(() => stop('Copilot tidak menjawab dalam 120 detik.'), 120000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    child.on('error', error => finish(new Error(error.code === 'ENOENT'
      ? 'Copilot CLI tidak ditemukan. Pasang dan login ke Copilot CLI.'
      : 'Copilot CLI gagal dijalankan.')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.length > 100000) stop('Respons Copilot terlalu panjang.');
    });
    child.stderr.resume();
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') stop('Gagal mengirim naskah ke Copilot CLI.');
    });
    child.on('close', code => {
      if (code !== 0) {
        finish(new Error(`Copilot CLI gagal (kode ${code}); periksa login dan koneksi Copilot.`));
      } else {
        finish(null, output);
      }
    });
    child.stdin.end(prompt);
  });
}

async function readNarrationProject(title) {
  const directory = getNarrationDirectory(title);
  try {
    const raw = await fs.readFile(path.join(directory, 'narasi.json'), 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function attachAvailableNarrationAudio(project) {
  const directory = getNarrationDirectory(project.title);
  const folderName = path.basename(directory);
  const sentences = await Promise.all(project.sentences.map(async (sentence, index) => {
    const storedPath = typeof sentence.result?.audioFile === 'string'
      ? sentence.result.audioFile.replace(/\\/g, '/').split('/')
      : [];
    const storedFileName = storedPath.length === 3 &&
      storedPath[0] === 'narasi' && storedPath[1] === folderName &&
      /^[A-Za-z0-9._-]{1,200}\.mp3$/i.test(storedPath[2])
      ? storedPath[2]
      : '';
    const expectedFileName =
      `kalimat-${String(index + 1).padStart(3, '0')}-${sentence.id.slice(0, 12)}.mp3`;
    const candidates = [...new Set([storedFileName, expectedFileName].filter(Boolean))];

    for (const fileName of candidates) {
      try {
        const info = await fs.lstat(path.join(directory, fileName));
        if (!info.isFile() || info.isSymbolicLink()) continue;
        if (sentence.result && storedFileName === fileName) return sentence;
        return {
          ...sentence,
          result: {
            audioFile: `narasi/${folderName}/${fileName}`,
            generatedText: sentence.text,
            generatedAt: '',
            response: {
              requestId: '',
              responseContentType: '',
              audioContentType: 'audio/mpeg',
              characterCost: '',
            },
          },
        };
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }

    return sentence.result ? { ...sentence, result: null } : sentence;
  }));
  return { ...project, sentences };
}

async function writeNarrationProject(project) {
  validateNarrationProject(project);
  const directory = getNarrationDirectory(project.title);
  await fs.mkdir(directory, { recursive: true });

  const previous = await readNarrationProject(project.title);
  const previousResults = new Map(
    (previous && Array.isArray(previous.sentences) ? previous.sentences : [])
      .filter(sentence => sentence && sentence.result)
      .map(sentence => [sentence.id, sentence.result])
  );
  const storedProject = {
    version: 1,
    title: project.title.trim(),
    narrative: project.narrative,
    voiceId: typeof project.voiceId === 'string' ? project.voiceId.slice(0, 200) : '',
    modelId: typeof project.modelId === 'string' ? project.modelId.slice(0, 80) : 'eleven_v3',
    maxCharacters: Number.isInteger(project.maxCharacters)
      ? Math.min(MAX_NARRATION_TEXT_LENGTH, Math.max(1, project.maxCharacters))
      : MAX_NARRATION_TEXT_LENGTH,
    updatedAt: new Date().toISOString(),
    sentences: project.sentences.map(sentence => ({
      id: sentence.id,
      text: sentence.text,
      indonesianText: sentence.indonesianText || '',
      description: sentence.description,
      emotion: sentence.emotion,
      result: sentence.result || previousResults.get(sentence.id) || null,
    })),
  };
  const temporaryFile = path.join(directory, `narasi-${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporaryFile, `${JSON.stringify(storedProject, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryFile, path.join(directory, 'narasi.json'));
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
  return { directory, project: storedProject };
}

function validateNarrationTimeline(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store) ||
      store.version !== 1 || !Array.isArray(store.items) || store.items.length > 2000) {
    throw new Error('Struktur timeline narasi tidak valid.');
  }
  const ids = new Set();
  store.items.forEach(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.id !== 'string' || !/^narration-[A-Za-z0-9_-]{1,100}$/.test(item.id) ||
        ids.has(item.id) || typeof item.title !== 'string' ||
        !item.title.trim() || item.title.length > 200 ||
        typeof item.sentenceId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(item.sentenceId) ||
        !Number.isSafeInteger(item.startFrame) || item.startFrame < 0 ||
        item.startFrame > 10000000) {
      throw new Error('Data bar narasi timeline tidak valid.');
    }
    ids.add(item.id);
  });
}

async function readNarrationTimeline() {
  try {
    const raw = await fs.readFile(NARRATION_TIMELINE_FILE, 'utf8');
    const store = JSON.parse(raw);
    validateNarrationTimeline(store);
    return store;
  } catch (error) {
    if (error.code === 'ENOENT') return EMPTY_NARRATION_TIMELINE;
    throw error;
  }
}

async function listNarrationProjects() {
  const root = path.join(ROOT, 'narasi');
  let entries;
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const projects = await Promise.all(entries
    .filter(entry => entry.isDirectory() && /^[a-z0-9-]+-[a-f0-9]{8}$/i.test(entry.name))
    .map(async entry => {
      const projectPath = path.join(root, entry.name, 'narasi.json');
      try {
        const info = await fs.lstat(projectPath);
        if (!info.isFile() || info.isSymbolicLink()) return null;
        const project = JSON.parse(await fs.readFile(projectPath, 'utf8'));
        if (!project || typeof project.title !== 'string' ||
            !Array.isArray(project.sentences)) return null;
        const projectWithAudio = await attachAvailableNarrationAudio(project);
        const availableSentences = projectWithAudio.sentences
          .filter(sentence => sentence && sentence.result &&
            typeof sentence.result.audioFile === 'string' &&
            Number.isFinite(sentence.result.durationSeconds) &&
            sentence.result.durationSeconds > 0)
          .map(sentence => ({
            id: sentence.id,
            text: sentence.text,
            description: sentence.description,
            emotion: sentence.emotion,
            audioFile: sentence.result.audioFile,
            durationSeconds: sentence.result.durationSeconds,
            speechDurationSeconds: sentence.result.speechDurationSeconds || null,
            generatedText: sentence.result.generatedText || '',
            frameRate: sentence.result.frameRate || ASTRONAUT_TIMELINE_FRAME_RATE,
            wordTimings: Array.isArray(sentence.result.wordTimings)
              ? sentence.result.wordTimings
              : [],
          }));
        return {
          title: project.title,
          updatedAt: project.updatedAt || '',
          sentences: availableSentences,
        };
      } catch (error) {
        if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
        throw error;
      }
    }));
  return projects.filter(Boolean).sort((a, b) =>
    a.title.localeCompare(b.title, 'id', { sensitivity: 'base' })
  );
}

async function hydrateNarrationTimeline(store) {
  validateNarrationTimeline(store);
  const projects = await listNarrationProjects();
  const projectsByTitle = new Map(projects.map(project => [project.title, project]));
  const missingItems = [];
  const items = [];
  store.items.forEach(item => {
    const project = projectsByTitle.get(item.title);
    const sentence = project?.sentences.find(entry => entry.id === item.sentenceId);
    if (!sentence) {
      missingItems.push(item.id);
      return;
    }
    const durationFrames = Math.max(
      1,
      Math.ceil(sentence.durationSeconds * ASTRONAUT_TIMELINE_FRAME_RATE)
    );
    items.push({
      ...item,
      label: sentence.text,
      text: sentence.text,
      description: sentence.description || '',
      emotion: sentence.emotion || 'automatic',
      audioFile: sentence.audioFile,
      durationSeconds: sentence.durationSeconds,
      speechDurationSeconds: sentence.speechDurationSeconds,
      frameRate: sentence.frameRate,
      durationFrames,
      wordTimings: sentence.wordTimings,
      generatedText: sentence.generatedText,
    });
  });
  return { version: 1, items, missingItems };
}

async function writeNarrationTimeline(store) {
  validateNarrationTimeline(store);
  const projects = await listNarrationProjects();
  const projectsByTitle = new Map(projects.map(project => [project.title, project]));
  const missingItem = store.items.find(item => {
    const project = projectsByTitle.get(item.title);
    return !project?.sentences.some(sentence => sentence.id === item.sentenceId);
  });
  if (missingItem) {
    throw new Error(`Kalimat narasi ${missingItem.sentenceId} tidak ditemukan pada judul "${missingItem.title}".`);
  }
  const hydrated = await hydrateNarrationTimeline(store);
  const storedTimeline = {
    version: 1,
    items: hydrated.items.map(item => ({
      id: item.id,
      title: item.title,
      sentenceId: item.sentenceId,
      startFrame: item.startFrame,
      durationFrames: item.durationFrames,
      durationSeconds: item.durationSeconds,
      text: item.text,
      description: item.description,
      emotion: item.emotion,
      generatedText: item.generatedText,
      audioFile: item.audioFile,
      wordTimings: item.wordTimings,
    })),
  };
  await writeJsonStore(NARRATION_TIMELINE_FILE, 'narration-timeline', storedTimeline);
  return hydrated;
}

async function writeTheatreState(state) {
  const temporaryFile = path.join(ROOT, `theatre-state-${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporaryFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryFile, THEATRE_STATE_FILE);
  } catch (error) {
    await fs.rm(temporaryFile, { force: true });
    throw error;
  }
}

async function writeMappingStore(store) {
  return writeJsonStore(MAPPINGS_FILE, 'rigs', store);
}

async function writeCharacterPresetStore(store) {
  return writeJsonStore(CHARACTER_PRESETS_FILE, 'characters', store);
}

async function writeAstronautSettings(settings) {
  const store = await readCharacterPresetStore();
  const astronaut = store.profiles.find(profile => profile.id === 'char-astronaut');
  if (!astronaut) throw new Error('Preset karakter Astronot tidak ditemukan.');
  astronaut.astronautSettings = { ...settings };
  await writeCharacterPresetStore(store);
}

async function writeKeyframePresetStore(store) {
  return writeJsonStore(KEYFRAME_PRESETS_FILE, 'keyframes', store);
}

async function writeAstronautAnimationTimeline(store) {
  return writeJsonStore(ASTRONAUT_ANIMATION_TIMELINE_FILE, 'astronaut-animation-timeline', store);
}

async function writeCharacterAnimationStore(store) {
  validateCharacterAnimationFilenames(store);
  const targetFiles = new Map();
  const normalizedNames = new Set();
  store.animations.forEach(animation => {
    const fileName = characterAnimationFilename(animation.name);
    const normalizedName = fileName.toLocaleLowerCase();
    if (normalizedNames.has(normalizedName)) {
      throw new Error(`Nama file animasi "${fileName}" digunakan lebih dari sekali.`);
    }
    normalizedNames.add(normalizedName);
    targetFiles.set(animation.id, fileName);
  });

  const previousFiles = await readCharacterAnimationFiles();
  await fs.mkdir(CHARACTER_ANIMATIONS_DIR, { recursive: true });
  const stagedFiles = [];
  try {
    for (const animation of store.animations) {
      const fileName = targetFiles.get(animation.id);
      const temporaryPath = path.join(
        CHARACTER_ANIMATIONS_DIR,
        `.animation-${crypto.randomUUID()}.tmp`
      );
      await fs.writeFile(temporaryPath, `${JSON.stringify(animation, null, 2)}\n`, 'utf8');
      stagedFiles.push({ temporaryPath, fileName });
    }
    for (const { temporaryPath, fileName } of stagedFiles) {
      await fs.rename(temporaryPath, path.join(CHARACTER_ANIMATIONS_DIR, fileName));
    }

    const targetNames = [...targetFiles.values()];
    for (const previous of previousFiles) {
      const stillTargeted = targetNames.some(fileName =>
        process.platform === 'win32'
          ? fileName.toLocaleLowerCase() === previous.fileName.toLocaleLowerCase()
          : fileName === previous.fileName
      );
      if (!stillTargeted) {
        await fs.rm(path.join(CHARACTER_ANIMATIONS_DIR, previous.fileName), { force: true });
      }
    }
  } catch (error) {
    await Promise.all(stagedFiles.map(file =>
      fs.rm(file.temporaryPath, { force: true })
    ));
    throw error;
  }
  return Object.fromEntries(targetFiles);
}

async function serveBvhFile(requestedName, response) {
  let name;
  try {
    name = decodeURIComponent(requestedName);
  } catch {
    sendJson(response, 400, { error: 'Nama file BVH tidak valid.' });
    return;
  }

  if (!name || path.basename(name) !== name || !/\.bvh$/i.test(name)) {
    sendJson(response, 400, { error: 'Nama file BVH tidak valid.' });
    return;
  }

  const filePath = path.join(BVH_DIR, name);
  try {
    const info = await fs.lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink()) {
      sendJson(response, 404, { error: 'File BVH tidak ditemukan.' });
      return;
    }
    const content = await fs.readFile(filePath);
    response.writeHead(200, {
      'Content-Type': MIME_TYPES['.bvh'],
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
    });
    response.end(content);
  } catch (error) {
    if (error.code === 'ENOENT') {
      sendJson(response, 404, { error: 'File BVH tidak ditemukan.' });
      return;
    }
    throw error;
  }
}

async function serveStaticFile(requestedPath, response) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(requestedPath);
  } catch {
    response.writeHead(400);
    response.end('Bad request');
    return;
  }

  const filePath = path.resolve(ROOT, `.${decodedPath}`);
  const relativePath = path.relative(ROOT, filePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
    });
    response.end(content);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    throw error;
  }
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  const isRemoteClient = !isLocalClientAddress(request.socket.remoteAddress);
  if (isRemoteClient && !isAllowedRemoteTimelineRequest(request, url)) {
    sendJson(response, 403, {
      error: 'Akses jaringan dibatasi hanya untuk halaman timeline bersama.',
    });
    return;
  }

  if (url.pathname === '/api/timeline-access') {
    if (request.method !== 'GET' || isRemoteClient) {
      response.writeHead(isRemoteClient ? 403 : 405, { Allow: 'GET' });
      response.end('Local access only');
      return;
    }
    const host = request.headers.host || `127.0.0.1:${PORT}`;
    const localUrl =
      `http://${host}/timeline.html?token=${TIMELINE_ACCESS_TOKEN}`;
    const networkUrls = getNetworkAddresses().map(address =>
      `http://${address}:${PORT}/timeline.html?token=${TIMELINE_ACCESS_TOKEN}`
    );
    sendJson(response, 200, { localUrl, networkUrls });
    return;
  }

  if (url.pathname === '/api/timeline-events') {
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' });
      response.end('Method not allowed');
      return;
    }
    handleTimelineEvents(request, response, url);
    return;
  }

  if (url.pathname === '/api/timeline-sync') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' });
      response.end('Method not allowed');
      return;
    }
    let message;
    try {
      message = await readJsonBody(request, MAX_TIMELINE_SYNC_BODY);
    } catch (error) {
      sendJson(response, error.statusCode || 400, { error: error.message });
      return;
    }
    if (!message || typeof message !== 'object' || Array.isArray(message) ||
        !message.payload || typeof message.payload !== 'object' ||
        Array.isArray(message.payload)) {
      sendJson(response, 400, { error: 'Pesan sinkronisasi timeline tidak valid.' });
      return;
    }

    if (message.kind === 'state') {
      if (isRemoteClient || !Number.isFinite(message.payload.totalFrames) ||
          !Number.isFinite(message.payload.positionFrame) ||
          !Array.isArray(message.payload.tracks)) {
        sendJson(response, 400, { error: 'Snapshot timeline editor tidak valid.' });
        return;
      }
      latestTimelineSnapshot = message.payload;
      broadcastTimelineEvent('timeline-state', latestTimelineSnapshot, 'timeline');
      sendJson(response, 200, { published: true });
      return;
    }

    if (message.kind === 'command') {
      const allowedCommands = new Set([
        'seek', 'set-playing', 'select-keyframe', 'move-keyframe',
        'delete-keyframe', 'set-loop', 'set-range-start', 'set-range-end',
        'auto-range', 'select-object', 'select-clip', 'move-clip',
        'delete-clip', 'add-clip', 'previous-keyframe', 'next-keyframe',
        'rewind', 'end', 'select-narration', 'move-narrations',
        'delete-narrations', 'open-narration-picker',
        'refresh-narration-timeline', 'duplicate-narrations',
        'request-narration-library', 'add-narration-title',
      ]);
      if (!isValidTimelineToken(message.token) ||
          !allowedCommands.has(message.payload.type) ||
          typeof message.clientId !== 'string') {
        sendJson(response, 401, { error: 'Perintah timeline tidak diizinkan.' });
        return;
      }
      if (message.payload.type === 'select-narration' &&
          (typeof message.payload.itemId !== 'string' ||
           !/^narration-[A-Za-z0-9_-]{1,100}$/.test(message.payload.itemId) ||
           typeof message.payload.additive !== 'boolean')) {
        sendJson(response, 400, { error: 'Pilihan bar narasi tidak valid.' });
        return;
      }
      if (message.payload.type === 'add-narration-title' &&
          (typeof message.payload.title !== 'string' ||
           !message.payload.title.trim() || message.payload.title.length > 200 ||
           !Number.isSafeInteger(message.payload.startFrame) ||
           message.payload.startFrame < 0 || message.payload.startFrame > 10000000)) {
        sendJson(response, 400, { error: 'Judul atau posisi narasi tidak valid.' });
        return;
      }
      if (['move-narrations', 'delete-narrations'].includes(message.payload.type)) {
        const items = message.payload.items;
        if (!Array.isArray(items) || items.length < 1 || items.length > 2000 ||
            items.some(item => !item || typeof item.id !== 'string' ||
              !/^narration-[A-Za-z0-9_-]{1,100}$/.test(item.id) ||
              (message.payload.type === 'move-narrations' &&
                (!Number.isSafeInteger(item.startFrame) || item.startFrame < 0 ||
                 item.startFrame > 10000000)))) {
          sendJson(response, 400, { error: 'Perubahan bar narasi tidak valid.' });
          return;
        }
      }
      if (message.payload.type === 'duplicate-narrations' &&
          (!Array.isArray(message.payload.items) ||
           message.payload.items.length < 1 || message.payload.items.length > 2000 ||
           message.payload.items.some(item =>
             !item || typeof item.title !== 'string' || item.title.length > 200 ||
             typeof item.sentenceId !== 'string' ||
             !/^[A-Za-z0-9_-]{1,80}$/.test(item.sentenceId) ||
             !Number.isSafeInteger(item.startFrame) || item.startFrame < 0 ||
             item.startFrame > 10000000))) {
        sendJson(response, 400, { error: 'Data bar narasi salinan tidak valid.' });
        return;
      }
      const editorCount = [...timelineClients.values()]
        .filter(client => client.role === 'editor').length;
      if (editorCount === 0) {
        sendJson(response, 409, { error: 'Editor utama tidak terhubung.' });
        return;
      }
      broadcastTimelineEvent(
        'timeline-command',
        { clientId: message.clientId, command: message.payload },
        'editor'
      );
      sendJson(response, 202, { queued: true });
      return;
    }

    if (message.kind === 'result') {
      if (isRemoteClient || typeof message.clientId !== 'string') {
        sendJson(response, 403, { error: 'Hasil perintah hanya boleh dikirim editor.' });
        return;
      }
      broadcastTimelineEvent('timeline-result', message.payload, 'timeline', message.clientId);
      sendJson(response, 200, { delivered: true });
      return;
    }

    sendJson(response, 400, { error: 'Jenis pesan sinkronisasi tidak dikenal.' });
    return;
  }

  if (url.pathname === '/api/narasi') {
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' });
      response.end('Method not allowed');
      return;
    }
    const title = url.searchParams.get('title') || '';
    if (!title.trim() || title.length > 200) {
      sendJson(response, 400, { error: 'Judul narasi tidak valid.' });
      return;
    }
    try {
      const savedProject = await readNarrationProject(title);
      if (!savedProject) {
        sendJson(response, 404, { error: 'Narasi tersimpan tidak ditemukan.' });
        return;
      }
      sendJson(response, 200, await attachAvailableNarrationAudio(savedProject));
    } catch (error) {
      console.error('Gagal membaca narasi:', error);
      sendJson(response, 500, { error: 'File narasi tidak dapat dibaca.' });
    }
    return;
  }

  if (url.pathname === '/api/narasi/list') {
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' });
      response.end('Method not allowed');
      return;
    }
    try {
      sendJson(response, 200, { projects: await listNarrationProjects() });
    } catch (error) {
      console.error('Gagal membaca pustaka narasi:', error);
      sendJson(response, 500, { error: 'Pustaka narasi tidak dapat dibaca.' });
    }
    return;
  }

  if (url.pathname === '/api/narasi/timeline') {
    if (request.method === 'GET') {
      try {
        const hydrated = await hydrateNarrationTimeline(await readNarrationTimeline());
        if (hydrated.missingItems.length) {
          sendJson(response, 409, {
            error: `${hydrated.missingItems.length} bar narasi kehilangan sumber MP3 atau durasi. Data timeline tetap disimpan; pulihkan sumbernya sebelum memuat ulang.`,
          });
          return;
        }
        if (url.searchParams.get('refresh') === '1') {
          const refreshed = await writeNarrationTimeline({
            version: 1,
            items: hydrated.items.map(({ id, title, sentenceId, startFrame }) => ({
              id, title, sentenceId, startFrame,
            })),
          });
          sendJson(response, 200, { version: 1, items: refreshed.items });
          return;
        }
        sendJson(response, 200, { version: 1, items: hydrated.items });
      } catch (error) {
        console.error('Gagal membaca timeline narasi:', error);
        sendJson(response, 500, { error: 'Timeline narasi tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let store;
      try {
        store = await readJsonBody(request, MAX_NARRATION_BODY);
        validateNarrationTimeline(store);
        const hydrated = await writeNarrationTimeline({
          version: 1,
          items: store.items.map(({ id, title, sentenceId, startFrame }) => ({
            id, title, sentenceId, startFrame,
          })),
        });
        sendJson(response, 200, { saved: true, items: hydrated.items });
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
      }
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }

  if (url.pathname === '/api/narasi/save') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' });
      response.end('Method not allowed');
      return;
    }
    try {
      const project = await readJsonBody(request, MAX_NARRATION_BODY);
      const saved = await writeNarrationProject(project);
      sendJson(response, 200, {
        saved: true,
        path: `narasi/${path.basename(saved.directory)}/narasi.json`,
      });
    } catch (error) {
      sendJson(response, error.statusCode || 400, { error: error.message });
    }
    return;
  }

  if (url.pathname === '/api/narasi/translate') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' });
      response.end('Method not allowed');
      return;
    }
    const address = request.socket.remoteAddress || '';
    const loopback = address === '::1' || address.startsWith('127.') ||
      address.startsWith('::ffff:127.');
    if (!loopback || request.headers.host !== `127.0.0.1:${PORT}` ||
        request.headers.origin !== `http://127.0.0.1:${PORT}` ||
        !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
      sendJson(response, 403, { error: 'Terjemahan hanya tersedia dari halaman narasi lokal utama.' });
      return;
    }
    let payload;
    try {
      payload = await readJsonBody(request, 64 * 1024);
      if (!payload || typeof payload.text !== 'string' || !payload.text.trim() ||
          payload.text.length > 5000 || !Array.isArray(payload.tags) ||
          payload.tags.length < 1 || payload.tags.length > 100 ||
          payload.tags.some(tag => typeof tag !== 'string' ||
            !/^[\p{L}\p{N}_ '-]{1,40}$/u.test(tag))) {
        throw new Error('Naskah atau daftar tag terjemahan tidak valid.');
      }
    } catch (error) {
      sendJson(response, error.statusCode || 400, { error: error.message });
      return;
    }
    if (translationInProgress) {
      sendJson(response, 429, { error: 'Terjemahan lain masih berlangsung. Coba lagi setelah selesai.' });
      return;
    }
    translationInProgress = true;
    const controller = new AbortController();
    response.on('close', () => {
      if (!response.writableEnded) controller.abort();
    });
    try {
      const output = await translateWithCopilot(createPrompt(payload.text, payload.tags), controller.signal);
      const translated = parseTranslation(output, payload.tags);
      if (!response.destroyed) sendJson(response, 200, translated);
    } catch (error) {
      if (!response.destroyed) sendJson(response, 502, { error: error.message });
    } finally {
      translationInProgress = false;
    }
    return;
  }

  if (url.pathname === '/api/narasi/process') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' });
      response.end('Method not allowed');
      return;
    }
    let payload;
    try {
      payload = await readJsonBody(request, MAX_NARRATION_BODY);
      validateNarrationProject(payload.project);
    } catch (error) {
      sendJson(response, error.statusCode || 400, { error: error.message });
      return;
    }

    const { project, sentenceId, textToSpeak, apiKey, voiceId, modelId } = payload;
    const sentence = project.sentences.find(item => item.id === sentenceId);
    if (!sentence || typeof apiKey !== 'string' || apiKey.length < 10 ||
        apiKey.length > 500 || typeof voiceId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(voiceId) ||
        typeof modelId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(modelId) ||
        typeof textToSpeak !== 'string' || !textToSpeak.trim() ||
        textToSpeak.length > MAX_NARRATION_TEXT_LENGTH) {
      sendJson(response, 400, { error: 'Pengaturan atau teks TTS tidak valid.' });
      return;
    }

    try {
      await writeNarrationProject(project);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 120000);
      let elevenLabsResponse;
      try {
        elevenLabsResponse = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'xi-api-key': apiKey,
            },
            body: JSON.stringify({ text: textToSpeak, model_id: modelId }),
            signal: controller.signal,
          }
        );
      } finally {
        clearTimeout(timeout);
      }

      if (!elevenLabsResponse.ok) {
        const upstreamMessage = (await elevenLabsResponse.text()).slice(0, 1200);
        sendJson(response, elevenLabsResponse.status >= 400 && elevenLabsResponse.status < 500
          ? elevenLabsResponse.status
          : 502, {
          error: `ElevenLabs (${elevenLabsResponse.status}): ${upstreamMessage || 'Permintaan TTS gagal.'}`,
        });
        return;
      }

      const contentLength = Number(elevenLabsResponse.headers.get('content-length')) || 0;
      if (contentLength > MAX_NARRATION_RESPONSE_SIZE) {
        sendJson(response, 502, { error: 'Ukuran respons ElevenLabs melebihi batas.' });
        return;
      }

      let ttsData;
      try {
        ttsData = await elevenLabsResponse.json();
      } catch {
        sendJson(response, 502, { error: 'Respons bertimestamp dari ElevenLabs bukan JSON yang valid.' });
        return;
      }
      if (!ttsData || typeof ttsData.audio_base64 !== 'string' ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(ttsData.audio_base64)) {
        sendJson(response, 502, { error: 'ElevenLabs tidak mengembalikan data MP3 base64 yang valid.' });
        return;
      }

      let alignment = null;
      let normalizedAlignment = null;
      let wordTimings;
      let speechDurationSeconds;
      try {
        if (ttsData.alignment) {
          alignment = validateCharacterAlignment(ttsData.alignment, 'alignment');
        }
        if (ttsData.normalized_alignment) {
          normalizedAlignment = validateCharacterAlignment(
            ttsData.normalized_alignment,
            'normalized_alignment'
          );
        }
        const wordAlignment = normalizedAlignment || alignment;
        if (!wordAlignment) {
          throw new Error('ElevenLabs tidak memberikan data alignment.');
        }
        wordTimings = buildWordTimings(wordAlignment, NARRATION_FRAME_RATE);
        speechDurationSeconds = getAlignmentDurationSeconds(wordAlignment);
      } catch (error) {
        sendJson(response, 502, {
          error: `Data timing dari ElevenLabs tidak dapat digunakan: ${error.message}`,
        });
        return;
      }

      const audio = Buffer.from(ttsData.audio_base64, 'base64');
      if (!audio.length || audio.length > MAX_NARRATION_AUDIO_SIZE) {
        sendJson(response, 502, { error: 'Data MP3 dari ElevenLabs kosong atau terlalu besar.' });
        return;
      }

      const directory = getNarrationDirectory(project.title);
      await fs.mkdir(directory, { recursive: true });
      const sentenceIndex = project.sentences.findIndex(item => item.id === sentenceId) + 1;
      const fileName = `kalimat-${String(sentenceIndex).padStart(3, '0')}-${sentenceId.slice(0, 12)}.mp3`;
      const audioPath = path.join(directory, fileName);
      await fs.writeFile(audioPath, audio);
      const result = {
        audioFile: `narasi/${path.basename(directory)}/${fileName}`,
        generatedText: textToSpeak,
        generatedAt: new Date().toISOString(),
        durationSeconds: speechDurationSeconds,
        durationSource: 'alignment',
        speechDurationSeconds,
        frameRate: NARRATION_FRAME_RATE,
        wordTimings,
        alignment,
        normalizedAlignment,
        response: {
          requestId: elevenLabsResponse.headers.get('request-id') ||
            elevenLabsResponse.headers.get('x-request-id') || '',
          responseContentType: elevenLabsResponse.headers.get('content-type') || 'application/json',
          audioContentType: 'audio/mpeg',
          characterCost: elevenLabsResponse.headers.get('character-cost') || '',
        },
      };
      const updatedProject = {
        ...project,
        sentences: project.sentences.map(item =>
          item.id === sentenceId ? { ...item, result } : item
        ),
      };
      try {
        await writeNarrationProject(updatedProject);
      } catch (error) {
        await fs.rm(audioPath, { force: true });
        throw error;
      }
      sendJson(response, 200, { success: true, result });
    } catch (error) {
      console.error('Gagal memproses TTS narasi:', error);
      sendJson(response, error.name === 'AbortError' ? 504 : 502, {
        error: error.name === 'AbortError'
          ? 'Permintaan ElevenLabs melewati batas waktu 120 detik.'
          : 'TTS gagal diproses atau hasilnya tidak dapat disimpan.',
      });
    }
    return;
  }

  if (url.pathname === '/api/character-presets') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readCharacterPresetStore());
      } catch (error) {
        console.error('Gagal membaca preset karakter:', error);
        sendJson(response, 500, { error: 'File preset karakter tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let store;
      try {
        store = await readJsonBody(request);
        validateCharacterPresetStore(store);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }
      await writeCharacterPresetStore(store);
      sendJson(response, 200, { saved: true });
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }
  if (url.pathname === '/api/astronaut-settings') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readAstronautSettings());
      } catch (error) {
        console.error('Gagal membaca aturan astronot:', error);
        sendJson(response, 500, { error: 'Aturan astronot tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let requestSettings;
      try {
        requestSettings = await readJsonBody(request);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }
      if (!requestSettings || typeof requestSettings !== 'object' ||
          Array.isArray(requestSettings) || requestSettings.version !== 1 ||
          !['actorRotationScale', 'headRotationScale', 'legLowering', 'headDepthOffsetMeters']
            .every(key => Object.prototype.hasOwnProperty.call(requestSettings, key))) {
        sendJson(response, 400, { error: 'Struktur aturan astronot tidak valid.' });
        return;
      }
      let existingSettings;
      try {
        existingSettings = await readAstronautSettings();
      } catch (error) {
        console.error('Gagal membaca aturan astronot sebelum disimpan:', error);
        sendJson(response, 500, { error: 'Aturan astronot tidak dapat dibaca.' });
        return;
      }
      const settings = { ...existingSettings, ...requestSettings };
      try {
        validateAstronautSettings(settings);
      } catch (error) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      try {
        await writeAstronautSettings(settings);
        sendJson(response, 200, { saved: true });
      } catch (error) {
        console.error('Gagal menyimpan aturan astronot:', error);
        sendJson(response, 500, { error: 'Aturan astronot tidak dapat disimpan.' });
      }
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }
  if (url.pathname === '/api/keyframe-presets') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readKeyframePresetStore());
      } catch (error) {
        console.error('Gagal membaca preset keyframe:', error);
        sendJson(response, 500, { error: 'File preset keyframe tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let store;
      try {
        store = await readJsonBody(request, MAX_KEYFRAME_PRESET_BODY);
        validateKeyframePresetStore(store);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }
      await writeKeyframePresetStore(store);
      sendJson(response, 200, { saved: true });
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }
  if (url.pathname === '/api/character-animations') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readCharacterAnimationStore());
      } catch (error) {
        console.error('Gagal membaca animasi karakter:', error);
        sendJson(response, 500, { error: 'File animasi karakter tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let store;
      try {
        store = await readJsonBody(request, MAX_CHARACTER_ANIMATION_BODY);
        validateCharacterAnimationStore(store);
        validateCharacterAnimationFilenames(store);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }
      try {
        const files = await writeCharacterAnimationStore(store);
        sendJson(response, 200, { saved: true, files });
      } catch (error) {
        console.error('Gagal menyimpan animasi karakter:', error);
        sendJson(response, 500, { error: error.message || 'File animasi karakter tidak dapat disimpan.' });
        return;
      }
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }
  if (url.pathname === '/api/astronaut-animation-timeline') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readAstronautAnimationTimeline());
      } catch (error) {
        console.error('Gagal membaca timeline animasi astronot:', error);
        sendJson(response, 500, { error: 'Timeline animasi astronot tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let store;
      try {
        store = await readJsonBody(request, MAX_MAPPING_BODY);
        validateAstronautAnimationTimeline(store);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }

      let animationStore;
      try {
        animationStore = await readCharacterAnimationStore();
      } catch (error) {
        console.error('Gagal memeriksa klip timeline animasi astronot:', error);
        sendJson(response, 500, { error: 'Daftar animasi karakter tidak dapat dibaca.' });
        return;
      }
      const animationIds = new Set(animationStore.animations.map(animation => animation.id));
      const missingClip = store.clips.find(clip => !animationIds.has(clip.animationId));
      if (missingClip) {
        sendJson(response, 400, {
          error: `Animasi ${missingClip.animationId} tidak ditemukan di pustaka animasi.`,
        });
        return;
      }
      const animationById = new Map(
        animationStore.animations.map(animation => [animation.id, animation])
      );
      const oversizedClip = store.clips.find(clip => {
        if (clip.durationFrames === undefined) return false;
        const animation = animationById.get(clip.animationId);
        const sourceFrameSpan = Math.max(
          1,
          Math.ceil(animation.duration * ASTRONAUT_TIMELINE_FRAME_RATE - 1e-8) + 1
        );
        return clip.durationFrames > sourceFrameSpan;
      });
      if (oversizedClip) {
        sendJson(response, 400, {
          error: `Durasi klip ${oversizedClip.id} melebihi panjang animasi sumber.`,
        });
        return;
      }

      try {
        await writeAstronautAnimationTimeline(store);
        sendJson(response, 200, { saved: true });
      } catch (error) {
        console.error('Gagal menyimpan timeline animasi astronot:', error);
        sendJson(response, 500, { error: 'Timeline animasi astronot tidak dapat disimpan.' });
      }
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }
  if (url.pathname === '/api/theatre-state') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readTheatreState());
      } catch (error) {
        console.error('Gagal membaca state Theatre.js:', error);
        sendJson(response, 500, { error: 'State Theatre.js tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let state;
      try {
        state = await readJsonBody(request, MAX_THEATRE_STATE_BODY);
        validateTheatreState(state);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }
      try {
        await writeTheatreState(state);
        sendJson(response, 200, { saved: true });
      } catch (error) {
        console.error('Gagal menyimpan state Theatre.js:', error);
        sendJson(response, 500, { error: 'State Theatre.js tidak dapat disimpan.' });
      }
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }
  if (url.pathname === '/api/mappings') {
    if (request.method === 'GET') {
      try {
        sendJson(response, 200, await readMappingStore());
      } catch (error) {
        console.error('Gagal membaca file mapping:', error);
        sendJson(response, 500, { error: 'File mapping tidak dapat dibaca.' });
      }
      return;
    }
    if (request.method === 'PUT') {
      let store;
      try {
        store = await readJsonBody(request);
        validateMappingStore(store);
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message });
        return;
      }
      await writeMappingStore(store);
      sendJson(response, 200, { saved: true });
      return;
    }
    response.writeHead(405, { Allow: 'GET, PUT' });
    response.end('Method not allowed');
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end('Method not allowed');
    return;
  }

  if (url.pathname === '/') {
    response.writeHead(302, { Location: '/Editor%20Tulang%20v7.html' });
    response.end();
    return;
  }

  if (url.pathname === '/api/bvh') {
    try {
      sendJson(response, 200, { files: await listBvhFiles() });
    } catch (error) {
      console.error('Gagal membaca folder BVH:', error);
      sendJson(response, 500, { error: 'Daftar BVH tidak dapat dibaca.' });
    }
    return;
  }

  if (url.pathname.startsWith('/api/bvh/')) {
    await serveBvhFile(url.pathname.slice('/api/bvh/'.length), response);
    return;
  }

  await serveStaticFile(url.pathname, response);
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch(error => {
    console.error('Request gagal:', error);
    if (!response.headersSent) response.writeHead(500);
    response.end('Internal server error');
  });
});

server.listen(PORT, HOST, () => {
  const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST === '::' ? '[::1]' :
    HOST.includes(':') ? `[${HOST}]` : HOST;
  console.log(`Editor Tulang berjalan di http://${displayHost}:${PORT}/editor.html`);
  console.log(`Bantu Narasi: http://${displayHost}:${PORT}/narasi.html`);
  console.log(`Folder BVH: ${BVH_DIR}`);
});
