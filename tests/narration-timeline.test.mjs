import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, copyFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function unusedPort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

test('narration timeline stores placements and refreshes source metadata', async t => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'narration-timeline-test-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await Promise.all(['server.js', 'narration-timing.js', 'narration-translation.js'].map(file =>
    copyFile(path.join(root, file), path.join(workspace, file))
  ));
  const port = await unusedPort();
  const child = spawn(process.execPath, [path.join(workspace, 'server.js')], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const response = await fetch(`${base}/api/narasi/list`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(ready, 'server did not start');

  const forbidden = await fetch(`${base}/api/narasi/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://example.invalid' },
    body: JSON.stringify({ text: 'Halo.', tags: ['softly'] }),
  });
  assert.equal(forbidden.status, 403);
  const invalid = await fetch(`${base}/api/narasi/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ text: '', tags: ['softly'] }),
  });
  assert.equal(invalid.status, 400);

  const request = async (endpoint, method, body) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    return { response, data };
  };
  const title = 'Test timeline';
  const hash = createHash('sha256').update(title).digest('hex').slice(0, 8);
  const folder = `test-timeline-${hash}`;
  const file = 'kalimat-001-sentence-a.mp3';
  const project = {
    title,
    narrative: 'Hello world.',
    voiceId: 'voice',
    modelId: 'eleven_v3',
    maxCharacters: 5000,
    sentences: [{
      id: 'sentence-a',
      text: 'Hello world.',
      indonesianText: 'Halo dunia.',
      description: 'Wave.',
      emotion: 'automatic',
      result: {
        audioFile: `narasi/${folder}/${file}`,
        generatedText: 'Hello world.',
        durationSeconds: 2,
        frameRate: 30,
        wordTimings: [{ word: 'Hello', startSeconds: 0, endSeconds: 0.6, startFrame: 0, endFrame: 18 }],
      },
    }],
  };
  assert.equal((await request('/api/narasi/save', 'POST', project)).response.status, 200);
  const reloaded = await fetch(`${base}/api/narasi?title=${encodeURIComponent(title)}`);
  assert.equal((await reloaded.json()).sentences[0].indonesianText, 'Halo dunia.');
  await mkdir(path.join(workspace, 'narasi', folder), { recursive: true });
  await writeFile(path.join(workspace, 'narasi', folder, file), Buffer.from('fake mp3'));

  const library = await request('/api/narasi/list', 'GET');
  assert.equal(library.data.projects[0].sentences.length, 1);
  const placement = {
    version: 1,
    items: [{ id: 'narration-test', title, sentenceId: 'sentence-a', startFrame: 90 }],
  };
  const saved = await request('/api/narasi/timeline', 'PUT', placement);
  assert.equal(saved.response.status, 200);
  assert.equal(saved.data.items[0].durationFrames, 60);
  assert.equal(saved.data.items[0].wordTimings[0].endFrame, 18);
  let stored = JSON.parse(await readFile(path.join(workspace, 'mappings', 'narration-timeline.json')));
  assert.equal(stored.items[0].description, 'Wave.');
  assert.equal(stored.items[0].startFrame, 90);

  project.sentences[0].description = 'Jump.';
  project.sentences[0].result.durationSeconds = 3;
  assert.equal((await request('/api/narasi/save', 'POST', project)).response.status, 200);
  const refreshed = await request('/api/narasi/timeline?refresh=1', 'GET');
  assert.equal(refreshed.response.status, 200);
  assert.equal(refreshed.data.items[0].startFrame, 90);
  assert.equal(refreshed.data.items[0].durationFrames, 90);
  assert.equal(refreshed.data.items[0].description, 'Jump.');
  stored = JSON.parse(await readFile(path.join(workspace, 'mappings', 'narration-timeline.json')));
  assert.equal(stored.items[0].description, 'Jump.');

  await rm(path.join(workspace, 'narasi', folder, file));
  const missing = await request('/api/narasi/timeline?refresh=1', 'GET');
  assert.equal(missing.response.status, 409);
  stored = JSON.parse(await readFile(path.join(workspace, 'mappings', 'narration-timeline.json')));
  assert.equal(stored.items.length, 1);
  assert.equal(stored.items[0].startFrame, 90);
});
