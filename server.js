'use strict';

const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const BVH_DIR = path.join(ROOT, 'bvh');
const MAPPINGS_DIR = path.join(ROOT, 'mappings');
const MAPPINGS_FILE = path.join(MAPPINGS_DIR, 'rigs.json');
const CHARACTER_PRESETS_FILE = path.join(MAPPINGS_DIR, 'characters.json');
const KEYFRAME_PRESETS_FILE = path.join(MAPPINGS_DIR, 'keyframes.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const MAX_MAPPING_BODY = 1024 * 1024;
const MAX_KEYFRAME_PRESET_BODY = 16 * 1024 * 1024;
const EMPTY_MAPPING_STORE = {
  version: 1,
  currentSourceName: '',
  currentAssignments: {},
  latestRig: null,
  profiles: [],
};
const EMPTY_CHARACTER_PRESET_STORE = { version: 1, profiles: [] };
const EMPTY_KEYFRAME_PRESET_STORE = { version: 1, profiles: [] };
const DEFAULT_ASTRONAUT_SETTINGS = {
  version: 1,
  actorRotationScale: 1,
  headRotationScale: 0.75,
  headPitchOffsetDegrees: 12,
  footRotationScale: 0.15,
  legLowering: 0.05,
  headDepthOffsetMeters: 0,
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bvh': 'text/plain; charset=utf-8',
};

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    'Content-Type': MIME_TYPES['.json'],
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data));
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
  console.log(`Editor Tulang berjalan di http://${HOST}:${PORT}`);
  console.log(`Folder BVH: ${BVH_DIR}`);
});
