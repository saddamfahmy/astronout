import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const script = await readFile(new URL('../narasi.js', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const NarrationTranslation = require('../narration-translation.js');
const keyName = 'narasi-helper-elevenlabs-key';

function openPage(storage, origin = 'http://127.0.0.1:3000', options = {}) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      const listeners = new Map();
      elements.set(id, {
        value: '', hidden: true, isConnected: true, children: [], dataset: {}, classList: { toggle() {} },
        addEventListener(type, handler) { listeners.set(type, handler); },
        dispatch(type, event = {}) { return listeners.get(type)?.(event); },
        dispatchEvent(event) { this.dispatch(event.type, event); },
        append(...children) { this.children.push(...children); },
        replaceChildren(...children) { this.children = children; },
        setAttribute() {},
        focus() {},
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
      });
    }
    return elements.get(id);
  }
  const windowListeners = new Map();
  const document = {
    getElementById: element,
    createElement: () => element(Symbol()),
    createTextNode: text => ({ textContent: text }),
    activeElement: null,
  };
  vm.runInNewContext(script, {
    document,
    window: { addEventListener(type, handler) { windowListeners.set(type, handler); } },
    location: new URL(origin),
    NarrationTranslation,
    navigator: { clipboard: { writeText: options.writeText || (async () => {}) } },
    fetch: options.fetch,
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    Event: class { constructor(type) { this.type = type; } },
    setTimeout() {}, clearTimeout() {},
  });
  return { element, document, windowListeners };
}

test('translation updates both languages and keeps them in the draft', async () => {
    const storage = new Map([['narasi-helper-draft-v1', JSON.stringify({
      sentences: [{ id: 'one', text: 'Old English.', description: '', emotion: 'automatic' }],
    })]]);
    let copied = '';
    let sent;
    const page = openPage(storage, undefined, {
      writeText: async value => { copied = value; },
      fetch: async (url, options) => {
        sent = { url, body: JSON.parse(options.body) };
        return { ok: true, text: async () => JSON.stringify({
          indonesian: '[softly] Halo dunia.',
          english: '[softly] Hello, world.',
        }) };
      },
    });
    const body = page.element('sentenceList').children[0].children[1];
    const english = body.children[0].children[1];
    const sourceWrap = body.children[2];
    const indonesian = sourceWrap.children[0].children[1];
    const button = sourceWrap.children[1].children[0];
    indonesian.value = 'Halo dunia.';
    indonesian.dispatch('input');
    await button.dispatch('click');
    assert.equal(sent.url, '/api/narasi/translate');
    assert.equal(sent.body.text, 'Halo dunia.');
    assert.match(copied, /Halo dunia/);
    assert.equal(indonesian.value, '[softly] Halo dunia.');
    assert.equal(english.value, '[softly] Hello, world.');
    assert.equal(page.element('narrativeInput').value, '[softly] Hello, world.');
    assert.equal(JSON.parse(storage.get('narasi-helper-draft-v1')).sentences[0].indonesianText,
      '[softly] Halo dunia.');
  });

test('translation does not overwrite text edited while waiting', async () => {
    const storage = new Map([['narasi-helper-draft-v1', JSON.stringify({
      sentences: [{ id: 'one', text: 'Original.', description: '', emotion: 'automatic' }],
    })]]);
    let finish;
    let markStarted;
    const started = new Promise(resolve => { markStarted = resolve; });
    const page = openPage(storage, undefined, {
      fetch: () => new Promise(resolve => { finish = resolve; markStarted(); }),
    });

    const body = page.element('sentenceList').children[0].children[1];
    const english = body.children[0].children[1];
    const source = body.children[2].children[0].children[1];
    source.value = 'Teks awal.';
    source.dispatch('input');
    const pending = body.children[2].children[1].children[0].dispatch('click');
    await started;
    english.value = 'User edit.';
    english.dispatch('input');
    finish({ ok: true, text: async () => JSON.stringify({
      indonesian: 'Teks awal.', english: 'First text.',
    }) });
    await pending;
    assert.equal(english.value, 'User edit.');
    assert.match(body.children[2].children[1].children[1].textContent, /tidak diterapkan/);
  });

test('translation does not overwrite the full narration edited while waiting', async () => {
  const storage = new Map([['narasi-helper-draft-v1', JSON.stringify({
    narrative: 'Original.', sentences: [{ id: 'one', text: 'Original.', description: '', emotion: 'automatic' }],
  })]]);
  let finish;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const page = openPage(storage, undefined, {
    fetch: () => new Promise(resolve => { finish = resolve; markStarted(); }),
  });
  const body = page.element('sentenceList').children[0].children[1];
  const source = body.children[2].children[0].children[1];
  source.value = 'Teks awal.';
  source.dispatch('input');
  const pending = body.children[2].children[1].children[0].dispatch('click');
  await started;
  page.element('narrativeInput').value = 'New unsplit draft.';
  finish({ ok: true, text: async () => JSON.stringify({
    indonesian: 'Teks awal.', english: 'First text.',
  }) });
  await pending;
  assert.equal(page.element('narrativeInput').value, 'New unsplit draft.');
  assert.equal(body.children[0].children[1].value, 'Original.');
});

test('draft edits in an older tab do not overwrite the saved API key', () => {
  const storage = new Map();
  const first = openPage(storage);
  const olderTab = openPage(storage);
  first.element('apiKeyInput').value = 'test-key';
  first.element('apiKeyInput').dispatch('input');
  olderTab.element('narrativeInput').value = 'Draft';
  olderTab.element('narrativeInput').dispatch('input');
  assert.equal(storage.get(keyName), 'test-key');
  assert.equal(openPage(storage).element('apiKeyInput').value, 'test-key');

  olderTab.windowListeners.get('storage')({ key: keyName, newValue: 'test-key' });
  assert.equal(olderTab.element('apiKeyInput').value, 'test-key');
  first.element('apiKeyInput').value = '';
  first.element('apiKeyInput').dispatch('input');
  assert.equal(storage.has(keyName), false);
});

test('alternate local addresses display a warning without redirecting', () => {
  assert.equal(openPage(new Map()).element('originWarning').hidden, true);
  assert.equal(openPage(new Map(), 'http://localhost:3000').element('originWarning').hidden, false);
  assert.equal(openPage(new Map(), 'http://127.0.0.1:38471').element('originWarning').hidden, false);
});

test('Indonesian tag buttons insert English tags at the cursor and retain manual tags', () => {
  const storage = new Map([['narasi-helper-draft-v1', JSON.stringify({
    sentences: [{ id: 'one', text: 'Halo dunia', description: '', emotion: 'automatic' }],
    customTags: ['my custom tag'],
  })]]);
  const page = openPage(storage);
  const card = page.element('sentenceList').children[0];
  const body = card.children[1];
  const textArea = body.children[0].children[1];
  const tags = card.children[2].children[1];
  const buttons = tags.children.filter(child => child.type === 'button');
  const requiredTags = {
    'Lemah': 'weak', 'Marah': 'angry', 'Bosan': 'bored', 'Mengancam': 'menacing',
    'Ceria': 'playful', 'Lelah': 'tired', 'Bersemangat': 'excited',
    'Berdeham': 'clears throat', 'Batuk': 'coughing', 'Tertawa kecil': 'chuckling',
    'Menghela napas': 'sighing', 'Terisak': 'sniffling', 'Menguap': 'yawning',
    'Tertawa': 'laughing', 'Mengembuskan napas tajam': 'sharp exhale',
    'Mendengus': 'scoffing', 'Bersenandung': 'humming', 'Terengah-engah': 'panting',
    'Menarik napas tersentak': 'gasping', 'Berbisik': 'whispering', 'Bernyanyi': 'singing',
    'Perlahan': 'slowly', 'Lembut': 'softly', 'Jeda': 'pause', 'Suara bergetar': 'voice breaking',
    'Suara mengantuk': 'sleepy drowsy voice', 'Suara penyihir': 'witch voice',
    'Suara mabuk': 'drunken voice', 'Mengetik di papan ketik': 'keyboard typing',
    'Bergema': 'echoing', 'Mengetuk pintu': 'knocking on door', 'Lonceng berbunyi': 'bell ringing',
    'Telepon berdering': 'phone ringing', 'Anjing menggonggong': 'dog barking',
    'Sorakan kerumunan': 'crowd cheering', 'Tepuk tangan': 'applause', 'Hujan turun': 'rain falling',
    'Tabuhan drum': 'drum roll', 'Detak jantung': 'heartbeat', 'Mesin menyala': 'engine starting',
  };
  for (const [label, tag] of Object.entries(requiredTags)) {
    const button = buttons.find(item => item.textContent === label);
    assert.ok(button, label);
    textArea.value = 'Halo dunia';
    textArea.setSelectionRange(5, 10);
    button.dispatch('click');
    assert.equal(textArea.value, `Halo [${tag}] `);
    assert.equal(textArea.selectionStart, textArea.value.length);
  }
  textArea.value = 'Halo dunia';
  textArea.setSelectionRange(5, 10);
  buttons.find(button => button.textContent === 'Mengetuk pintu').dispatch('click');
  assert.equal(textArea.value, 'Halo [knocking on door] ');
  assert.equal(textArea.selectionStart, textArea.value.length);
  buttons.find(button => button.textContent === 'my custom tag').dispatch('click');
  assert.equal(textArea.value, 'Halo [knocking on door] [my custom tag] ');
});
