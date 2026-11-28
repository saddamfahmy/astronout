(function () {
  'use strict';

  const DRAFT_KEY = 'narasi-helper-draft-v1';
  const API_KEY_STORAGE = 'narasi-helper-elevenlabs-key';
  const localHosts = ['localhost', '127.0.0.1', '[::1]'];
  if (localHosts.includes(location.hostname) && location.origin !== 'http://127.0.0.1:3000') {
    document.getElementById('originWarning').hidden = false;
  }
  const DEFAULT_TAGS = [
    ['Emosi', [
      ['weak', 'Lemah'], ['angry', 'Marah'], ['bored', 'Bosan'],
      ['menacing', 'Mengancam'], ['playful', 'Ceria'], ['tired', 'Lelah'],
      ['excited', 'Bersemangat'],
    ]],
    ['Vokalisasi', [
      ['clears throat', 'Berdeham'], ['coughing', 'Batuk'],
      ['chuckling', 'Tertawa kecil'], ['sighing', 'Menghela napas'],
      ['sniffling', 'Terisak'], ['yawning', 'Menguap'], ['laughing', 'Tertawa'],
      ['sharp exhale', 'Mengembuskan napas tajam'], ['scoffing', 'Mendengus'],
      ['humming', 'Bersenandung'], ['panting', 'Terengah-engah'], ['gasping', 'Menarik napas tersentak'],
    ]],
    ['Cara berbicara', [
      ['whispering', 'Berbisik'], ['singing', 'Bernyanyi'], ['slowly', 'Perlahan'],
      ['softly', 'Lembut'], ['pause', 'Jeda'], ['voice breaking', 'Suara bergetar'],
    ]],
    ['Karakter', [
      ['sleepy drowsy voice', 'Suara mengantuk'], ['witch voice', 'Suara penyihir'],
      ['drunken voice', 'Suara mabuk'],
    ]],
    ['Efek suara', [
      ['keyboard typing', 'Mengetik di papan ketik'], ['echoing', 'Bergema'],
      ['knocking on door', 'Mengetuk pintu'], ['bell ringing', 'Lonceng berbunyi'],
      ['phone ringing', 'Telepon berdering'], ['dog barking', 'Anjing menggonggong'],
      ['crowd cheering', 'Sorakan kerumunan'], ['applause', 'Tepuk tangan'],
      ['rain falling', 'Hujan turun'], ['drum roll', 'Tabuhan drum'],
      ['heartbeat', 'Detak jantung'], ['engine starting', 'Mesin menyala'],
    ]],
    ['Tag lainnya', [
      ['sad', 'Sedih'], ['whispers', 'Bisikan'], ['curious', 'Penasaran'],
      ['calm', 'Tenang'], ['laughs', 'Tawa'], ['sighs', 'Helaan napas'],
      ['surprised', 'Terkejut'], ['sarcastic', 'Sarkastik'],
    ]],
  ];
  const EMOTIONS = [
    ['automatic', 'Otomatis · biarkan ElevenLabs'],
    ['excited', 'Bersemangat'],
    ['happy', 'Senang'],
    ['sad', 'Sedih'],
    ['angry', 'Marah'],
    ['curious', 'Penasaran'],
    ['calm', 'Tenang'],
    ['whispers', 'Berbisik'],
    ['sarcastic', 'Sarkastik'],
  ];

  const elements = {
    title: document.getElementById('titleInput'),
    voice: document.getElementById('voiceInput'),
    apiKey: document.getElementById('apiKeyInput'),
    model: document.getElementById('modelInput'),
    maxCharacters: document.getElementById('maxCharacters'),
    narrative: document.getElementById('narrativeInput'),
    count: document.getElementById('characterCount'),
    list: document.getElementById('sentenceList'),
    pageStatus: document.getElementById('pageStatus'),
    fields: document.getElementById('projectFields'),
    extract: document.getElementById('extractButton'),
    process: document.getElementById('processButton'),
    loadSaved: document.getElementById('loadSavedButton'),
    customTag: document.getElementById('customTagInput'),
    addTag: document.getElementById('addTagButton'),
  };

  const state = {
    title: '',
    voiceId: '',
    modelId: 'eleven_v3',
    maxCharacters: 5000,
    narrative: '',
    sentences: [],
    customTags: [],
  };
  let saveTimer = null;
  let saveQueue = Promise.resolve();
  let processBusy = false;

  function setPageStatus(message, kind) {
    elements.pageStatus.textContent = message || '';
    elements.pageStatus.className = `status${kind ? ` ${kind}` : ''}`;
  }

  async function parseApiResponse(response, action) {
    const body = await response.text();
    let result;
    try {
      result = body ? JSON.parse(body) : {};
    } catch {
      const restartHint = response.status === 404 || response.status === 405
        ? ' Server yang aktif mungkin versi lama; restart server.js lalu muat ulang halaman.'
        : '';
      const error = new Error(
        `${action} gagal (HTTP ${response.status}): ${body.slice(0, 180) || 'respons bukan JSON.'}${restartHint}`
      );
      error.status = response.status;
      throw error;
    }
    if (!response.ok) {
      const error = new Error(result.error || `${action} gagal (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function characterLength(value) {
    return Array.from(value).length;
  }

  function emotionText(sentence) {
    const text = sentence.text.trim();
    return sentence.emotion && sentence.emotion !== 'automatic'
      ? `[${sentence.emotion}] ${text}`
      : text;
  }

  function getTotalCharacters() {
    if (!state.sentences.length) return characterLength(elements.narrative.value);
    return state.sentences.reduce(
      (total, sentence) => total + characterLength(emotionText(sentence)),
      0
    );
  }

  function readFormIntoState() {
    state.title = elements.title.value.trim();
    state.voiceId = elements.voice.value.trim();
    state.modelId = elements.model.value;
    state.maxCharacters = Number(elements.maxCharacters.value);
    state.narrative = elements.narrative.value;
  }

  function getProjectSnapshot() {
    readFormIntoState();
    return {
      title: state.title,
      voiceId: state.voiceId,
      modelId: state.modelId,
      maxCharacters: state.maxCharacters,
      narrative: state.narrative,
      sentences: state.sentences.map(sentence => ({
        id: sentence.id,
        text: sentence.text,
        indonesianText: sentence.indonesianText || '',
        description: sentence.description,
        emotion: sentence.emotion,
        result: sentence.result || null,
      })),
    };
  }

  function saveLocalDraft() {
    readFormIntoState();
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(state));
    } catch (error) {
      setPageStatus(`Draf browser tidak dapat disimpan: ${error.message}`, 'error');
    }
  }

  function saveApiKey() {
    try {
      if (elements.apiKey.value) localStorage.setItem(API_KEY_STORAGE, elements.apiKey.value);
      else localStorage.removeItem(API_KEY_STORAGE);
    } catch (error) {
      setPageStatus(`API key browser tidak dapat disimpan: ${error.message}`, 'error');
    }
  }

  function saveProjectToServer() {
    const project = getProjectSnapshot();
    if (!project.title) return Promise.resolve();
    const request = async () => {
      const response = await fetch('/api/narasi/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project),
      });
      const result = await parseApiResponse(response, 'Simpan narasi');
      setPageStatus(`Tersimpan: ${result.path}`, 'success');
    };
    saveQueue = saveQueue.catch(() => {}).then(request);
    return saveQueue;
  }

  function scheduleSave() {
    saveLocalDraft();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveProjectToServer().catch(error => setPageStatus(error.message, 'error'));
    }, 750);
  }

  async function flushSave() {
    clearTimeout(saveTimer);
    saveLocalDraft();
    await saveProjectToServer();
    await saveQueue;
  }

  function updateCharacterCount() {
    const count = getTotalCharacters();
    const limit = Number(elements.maxCharacters.value);
    elements.count.innerHTML = '';
    const actual = document.createElement('span');
    actual.textContent = `${count.toLocaleString('id-ID')} karakter TTS`;
    const maximum = document.createElement('span');
    maximum.textContent = `Batas ${Number.isFinite(limit) ? limit.toLocaleString('id-ID') : 0}`;
    elements.count.append(actual, maximum);
    elements.count.classList.toggle('over-limit', !Number.isFinite(limit) || count > limit);
    elements.process.disabled = processBusy || !state.sentences.length ||
      !Number.isFinite(limit) || limit < 1 || count > limit;
  }

  function makeLabel(text, control) {
    const label = document.createElement('label');
    label.append(document.createTextNode(text), control);
    return label;
  }

  function makeButton(text, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (className) button.className = className;
    return button;
  }

  function createSentenceCard(sentence, index) {
    const card = document.createElement('article');
    card.className = 'sentence-card';

    const heading = document.createElement('div');
    heading.className = 'sentence-card-head';
    const number = document.createElement('span');
    number.className = 'sentence-number';
    number.textContent = `Kalimat ${index + 1}`;
    const meta = document.createElement('span');
    meta.className = 'sentence-meta';
    meta.textContent = `${characterLength(emotionText(sentence))} karakter TTS`;
    heading.append(number, meta);

    const body = document.createElement('div');
    body.className = 'sentence-body';
    const textArea = document.createElement('textarea');
    textArea.className = 'sentence-text';
    textArea.disabled = processBusy;
    textArea.value = sentence.text;
    textArea.setAttribute('aria-label', `Teks kalimat ${index + 1}`);
    const description = document.createElement('textarea');
    description.className = 'description';
    description.disabled = processBusy;
    description.value = sentence.description;
    description.placeholder = 'Jelaskan gerak, ekspresi, atau timing animasi untuk kalimat ini.';
    description.setAttribute('aria-label', `Deskripsi animasi kalimat ${index + 1}`);
    body.append(
      makeLabel('Teks untuk TTS', textArea),
      makeLabel('Deskripsi animasi', description)
    );
    const sourceWrap = document.createElement('div');
    sourceWrap.className = 'sentence-source';
    const sourceArea = document.createElement('textarea');
    sourceArea.className = 'sentence-indonesian';
    sourceArea.disabled = processBusy;
    sourceArea.value = sentence.indonesianText || '';
    sourceArea.placeholder = 'Tulis naskah bahasa Indonesia untuk kalimat ini.';
    sourceArea.setAttribute('aria-label', `Naskah Indonesia kalimat ${index + 1}`);
    const translateRow = document.createElement('div');
    translateRow.className = 'translate-row';
    const translateButton = makeButton('Terjemahkan dengan Copilot');
    translateButton.disabled = processBusy;
    const translateStatus = document.createElement('span');
    translateStatus.className = 'translate-status';
    translateStatus.setAttribute('role', 'status');
    translateStatus.setAttribute('aria-live', 'polite');
    translateRow.append(translateButton, translateStatus);
    sourceWrap.append(makeLabel('Naskah bahasa Indonesia', sourceArea), translateRow);
    body.append(sourceWrap);

    const controls = document.createElement('div');
    controls.className = 'sentence-controls';
    const emotionSelect = document.createElement('select');
    emotionSelect.disabled = processBusy;
    emotionSelect.setAttribute('aria-label', `Emosi kalimat ${index + 1}`);
    EMOTIONS.forEach(([value, labelText]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = labelText;
      emotionSelect.append(option);
    });
    emotionSelect.value = sentence.emotion || 'automatic';
    controls.append(makeLabel('Emosi', emotionSelect));

    const tags = document.createElement('div');
    tags.className = 'tag-list';
    const tagTitle = document.createElement('span');
    tagTitle.className = 'tag-title';
    tagTitle.textContent = 'Klik tag untuk menyisipkan di kotak teks terakhir yang dipilih';
    tags.append(tagTitle);
    const tagGroups = [...DEFAULT_TAGS];
    if (state.customTags.length) {
      tagGroups.push(['Tag manual', state.customTags.map(tag => [tag, tag])]);
    }
    let activeTextArea = textArea;
    textArea.addEventListener('focus', () => { activeTextArea = textArea; });
    sourceArea.addEventListener('focus', () => { activeTextArea = sourceArea; });
    tagGroups.forEach(([group, entries]) => {
      const groupTitle = document.createElement('span');
      groupTitle.className = 'tag-title';
      groupTitle.textContent = group;
      tags.append(groupTitle);
      entries.forEach(([tag, label]) => {
        const button = makeButton(label);
        button.disabled = processBusy;
        button.addEventListener('pointerdown', event => event.preventDefault());
        button.addEventListener('click', () => {
          const start = activeTextArea.selectionStart;
          const end = activeTextArea.selectionEnd;
          const insertion = `[${tag}] `;
          activeTextArea.value = `${activeTextArea.value.slice(0, start)}${insertion}${activeTextArea.value.slice(end)}`;
          activeTextArea.focus();
          activeTextArea.setSelectionRange(start + insertion.length, start + insertion.length);
          activeTextArea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        tags.append(button);
      });
    });
    controls.append(tags);

    const result = document.createElement('div');
    result.className = 'result';
    const resultStatus = document.createElement('span');
    resultStatus.id = `sentence-status-${sentence.id}`;
    resultStatus.className = `result-status${sentence.result ? ' success' : ''}`;
    const updateResultStatus = () => {
      const stale = sentence.result?.generatedText &&
        sentence.result.generatedText !== emotionText(sentence);
      resultStatus.className = `result-status${stale ? ' error' : sentence.result ? ' success' : ''}`;
      resultStatus.textContent = stale
        ? 'Audio lama tidak sesuai teks; buat ulang jika diperlukan.'
        : sentence.result ? 'Berhasil dibuat' : 'Belum diproses';
    };
    updateResultStatus();
    result.append(resultStatus);
    const processButton = makeButton(sentence.result ? 'Buat ulang' : 'Proses kalimat');
    processButton.dataset.sentenceId = sentence.id;
    processButton.disabled = processBusy;
    processButton.addEventListener('click', () => runSingleSentence(sentence.id));
    result.append(processButton);

    if (sentence.result && sentence.result.audioFile) {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = `/${sentence.result.audioFile.split('/').map(encodeURIComponent).join('/')}`;
      const link = document.createElement('a');
      link.href = audio.src;
      link.download = sentence.result.audioFile.split('/').pop();
      link.textContent = 'Unduh audio';
      const duration = document.createElement('span');
      duration.className = 'audio-duration';
      const audioDuration = Number(sentence.result.durationSeconds);
      duration.textContent = Number.isFinite(audioDuration) && audioDuration > 0
        ? `${sentence.result.durationSource === 'audio-metadata'
          ? 'Durasi MP3'
          : 'Durasi ucapan (alignment)'}: ${audioDuration.toFixed(2)} dtk`
        : 'Durasi MP3: membaca metadata…';
      audio.addEventListener('loadedmetadata', () => {
        if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
        const measuredDuration = Number(audio.duration.toFixed(3));
        duration.textContent = `Durasi MP3: ${measuredDuration.toFixed(2)} dtk`;
        if (sentence.result.durationSource === 'audio-metadata' &&
            Number.isFinite(sentence.result.durationSeconds) &&
            Math.abs(sentence.result.durationSeconds - measuredDuration) < 0.005) {
          return;
        }
        sentence.result.durationSeconds = measuredDuration;
        sentence.result.durationSource = 'audio-metadata';
        saveLocalDraft();
        saveProjectToServer().catch(error => {
          setPageStatus(`Durasi MP3 terbaca, tetapi JSON gagal diperbarui: ${error.message}`, 'error');
        });
      }, { once: true });
      result.append(audio, link, duration);

      const words = sentence.result.wordTimings;
      const timingDetails = document.createElement('details');
      timingDetails.className = 'word-timings';
      const summary = document.createElement('summary');
      summary.textContent = Array.isArray(words)
        ? `Waktu kata (${words.length})`
        : 'Waktu kata belum tersedia';
      timingDetails.append(summary);
      if (Array.isArray(words)) {
        const note = document.createElement('p');
        note.textContent =
          `Detik relatif terhadap awal MP3 · ${sentence.result.frameRate || 30} fps · frame akhir eksklusif.`;
        const wordList = document.createElement('ol');
        words.forEach(item => {
          const row = document.createElement('li');
          const word = document.createElement('span');
          word.textContent = item.word;
          const timing = document.createElement('time');
          timing.textContent =
            `${item.startSeconds.toFixed(2)}–${item.endSeconds.toFixed(2)} dtk · frame ${item.startFrame}–${item.endFrame}`;
          row.append(word, timing);
          wordList.append(row);
        });
        timingDetails.append(note, wordList);
      } else {
        const note = document.createElement('p');
        note.textContent = 'Buat ulang audio kalimat untuk mengambil alignment kata dari ElevenLabs.';
        timingDetails.append(note);
      }
      result.append(timingDetails);
    }

    const textOnInput = () => {
      sentence.text = textArea.value;
      meta.textContent = `${characterLength(emotionText(sentence))} karakter TTS`;
      updateResultStatus();
      updateCharacterCount();
      scheduleSave();
    };
    const syncOnBlur = () => {
      state.narrative = state.sentences.map(item => item.text.trim()).filter(Boolean).join(' ');
      elements.narrative.value = state.narrative;
      scheduleSave();
    };
    textArea.addEventListener('input', textOnInput);
    textArea.addEventListener('blur', syncOnBlur);
    sourceArea.addEventListener('input', () => {
      sentence.indonesianText = sourceArea.value;
      scheduleSave();
    });
    sourceArea.addEventListener('blur', syncOnBlur);
    description.addEventListener('input', () => {
      sentence.description = description.value;
      scheduleSave();
    });
    description.addEventListener('blur', syncOnBlur);
    emotionSelect.addEventListener('change', () => {
      sentence.emotion = emotionSelect.value;
      meta.textContent = `${characterLength(emotionText(sentence))} karakter TTS`;
      updateResultStatus();
      updateCharacterCount();
      scheduleSave();
    });
    translateButton.addEventListener('click', async () => {
      const source = sourceArea.value;
      const previousText = textArea.value;
      const previousNarrative = elements.narrative.value;
      const previousTitle = elements.title.value;
      if (!source.trim()) {
        translateStatus.className = 'translate-status error';
        translateStatus.textContent = 'Isi naskah Indonesia terlebih dahulu.';
        return;
      }
      const availableTags = [...new Set([
        ...DEFAULT_TAGS.flatMap(([, entries]) => entries.map(([tag]) => tag)),
        ...state.customTags,
      ])];
      const prompt = NarrationTranslation.createPrompt(source, availableTags);
      translateButton.disabled = true;
      translateStatus.className = 'translate-status';
      translateStatus.textContent = 'Mengirim ke Copilot…';
      let clipboardError = '';
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard tidak tersedia');
        await navigator.clipboard.writeText(prompt);
      } catch (error) {
        clipboardError = ` Perintah tidak tersalin ke clipboard: ${error.message}.`;
      }
      try {
        const response = await fetch('/api/narasi/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: source, tags: availableTags }),
        });
        const translated = await parseApiResponse(response, 'Terjemahan Copilot');
        if (!card.isConnected || !state.sentences.includes(sentence) || sourceArea.value !== source ||
            textArea.value !== previousText || elements.narrative.value !== previousNarrative ||
            elements.title.value !== previousTitle) {
          setPageStatus('Teks atau daftar berubah saat penerjemahan; hasil tidak diterapkan.', 'error');
          throw new Error('Teks berubah saat penerjemahan; hasil tidak diterapkan. Coba lagi.');
        }
        sourceArea.value = translated.indonesian;
        sentence.indonesianText = translated.indonesian;
        textArea.value = translated.english;
        textOnInput();
        syncOnBlur();
        translateStatus.textContent = `Terjemahan diterapkan.${clipboardError}`;
        if (clipboardError) translateStatus.className = 'translate-status error';
      } catch (error) {
        translateStatus.className = 'translate-status error';
        translateStatus.textContent = `${error.message}${clipboardError}`;
      } finally {
        translateButton.disabled = processBusy;
      }
    });

    card.append(heading, body, controls, result);
    return card;
  }

  function renderSentences() {
    elements.list.replaceChildren();
    if (!state.sentences.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Belum ada kalimat. Isi narasi di atas lalu pilih Extract kalimat.';
      elements.list.append(empty);
    } else {
      state.sentences.forEach((sentence, index) => {
        elements.list.append(createSentenceCard(sentence, index));
      });
    }
    updateCharacterCount();
  }

  function createSentence(text) {
    return {
      id: crypto.randomUUID ? crypto.randomUUID() : `sentence-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text: text.trim(),
      indonesianText: '',
      description: '',
      emotion: 'automatic',
      status: 'pending',
      result: null,
    };
  }

  function extractSentences() {
    const parts = elements.narrative.value.match(/[^.!?。！？\n]+[.!?。！？]*/g) || [];
    state.sentences = parts.map(createSentence).filter(sentence => sentence.text);
    state.narrative = elements.narrative.value;
    renderSentences();
    scheduleSave();
    setPageStatus(`${state.sentences.length} kalimat diekstrak.`, 'success');
  }

  function showSentenceStatus(sentenceId, text, kind) {
    const status = document.getElementById(`sentence-status-${sentenceId}`);
    if (!status) return;
    status.textContent = text;
    status.className = `result-status${kind ? ` ${kind}` : ''}`;
  }

  function setProcessing(isBusy) {
    processBusy = isBusy;
    elements.fields.disabled = isBusy;
    elements.extract.disabled = isBusy;
    elements.loadSaved.disabled = isBusy;
    elements.addTag.disabled = isBusy;
    elements.customTag.disabled = isBusy;
    elements.process.textContent = isBusy ? 'Sedang memproses…' : 'Proses semua';
    elements.list.querySelectorAll('button, textarea, select').forEach(control => {
      control.disabled = isBusy;
    });
    updateCharacterCount();
  }

  async function processSentence(sentenceId) {
    const sentence = state.sentences.find(item => item.id === sentenceId);
    if (!sentence) throw new Error('Kalimat yang akan diproses tidak ditemukan.');
    const textToSpeak = emotionText(sentence);
    const limit = Number(elements.maxCharacters.value);
    if (characterLength(textToSpeak) > limit || textToSpeak.length > 5000) {
      throw new Error(`Kalimat ini melewati batas ${limit} karakter.`);
    }
    showSentenceStatus(sentenceId, 'Mengirim ke ElevenLabs…', '');
    const response = await fetch('/api/narasi/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: getProjectSnapshot(),
        sentenceId,
        textToSpeak,
        apiKey: elements.apiKey.value.trim(),
        voiceId: elements.voice.value.trim(),
        modelId: elements.model.value,
      }),
    });
    const result = await parseApiResponse(response, 'Proses TTS');
    sentence.result = result.result;
    sentence.status = 'done';
    saveLocalDraft();
    renderSentences();
    showSentenceStatus(sentenceId, 'Berhasil dibuat', 'success');
  }

  async function runSingleSentence(sentenceId) {
    if (processBusy) return;
    if (!elements.title.value.trim() || !elements.apiKey.value.trim() || !elements.voice.value.trim()) {
      setPageStatus('Isi judul, API key, dan Voice ID sebelum memproses.', 'error');
      return;
    }
    const total = getTotalCharacters();
    if (total > Number(elements.maxCharacters.value)) {
      setPageStatus('Total karakter pada daftar melewati batas yang ditentukan.', 'error');
      return;
    }
    setProcessing(true);
    try {
      await flushSave();
      await processSentence(sentenceId);
      setPageStatus('Audio kalimat berhasil dibuat dan disimpan.', 'success');
    } catch (error) {
      showSentenceStatus(sentenceId, error.message, 'error');
      setPageStatus(error.message, 'error');
    } finally {
      setProcessing(false);
    }
  }

  async function processAllSentences() {
    if (processBusy) return;
    if (!state.sentences.length) {
      setPageStatus('Ekstrak narasi menjadi kalimat terlebih dahulu.', 'error');
      return;
    }
    if (!elements.title.value.trim() || !elements.apiKey.value.trim() || !elements.voice.value.trim()) {
      setPageStatus('Isi judul, API key, dan Voice ID sebelum memproses.', 'error');
      return;
    }
    const limit = Number(elements.maxCharacters.value);
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
      setPageStatus('Batas karakter harus antara 1 dan 5000.', 'error');
      return;
    }
    if (getTotalCharacters() > limit) {
      setPageStatus(`Total karakter TTS melewati batas ${limit}.`, 'error');
      return;
    }

    setProcessing(true);
    let completed = 0;
    let failed = 0;
    try {
      await flushSave();
      for (const sentence of state.sentences) {
        if (sentence.result) continue;
        try {
          await processSentence(sentence.id);
          completed += 1;
          setPageStatus(`Memproses ${completed + failed} dari ${state.sentences.filter(item => !item.result).length + completed + failed}…`);
        } catch (error) {
          failed += 1;
          sentence.status = 'error';
          showSentenceStatus(sentence.id, error.message, 'error');
          if (error.status === 401 || error.status === 403) {
            setPageStatus(`${error.message} Proses dihentikan.`, 'error');
            break;
          }
        }
      }
      if (failed) {
        setPageStatus(`${completed} berhasil, ${failed} gagal. Periksa status tiap kalimat untuk mencoba lagi.`, 'error');
      } else {
        setPageStatus(completed
          ? `${completed} kalimat berhasil dibuat. Audio dan JSON tersimpan berdasarkan judul.`
          : 'Semua kalimat sudah memiliki audio.', 'success');
      }
    } catch (error) {
      setPageStatus(error.message, 'error');
    } finally {
      setProcessing(false);
      saveLocalDraft();
    }
  }

  async function loadSavedProject() {
    const title = elements.title.value.trim();
    if (!title) {
      setPageStatus('Masukkan judul narasi yang ingin dimuat.', 'error');
      return;
    }
    elements.loadSaved.disabled = true;
    try {
      const response = await fetch(`/api/narasi?title=${encodeURIComponent(title)}`);
      const project = await parseApiResponse(response, 'Muat narasi tersimpan');
      state.title = project.title;
      state.voiceId = project.voiceId || '';
      state.modelId = project.modelId || 'eleven_v3';
      state.maxCharacters = project.maxCharacters || 5000;
      state.narrative = project.narrative || '';
      state.sentences = project.sentences.map(sentence => ({
        ...sentence,
        status: sentence.result ? 'done' : 'pending',
      }));
      elements.title.value = state.title;
      elements.voice.value = state.voiceId;
      elements.model.value = state.modelId;
      elements.maxCharacters.value = state.maxCharacters;
      elements.narrative.value = state.narrative;
      renderSentences();
      saveLocalDraft();
      setPageStatus('JSON narasi dan status audio berhasil dimuat.', 'success');
    } catch (error) {
      setPageStatus(error.message, 'error');
    } finally {
      elements.loadSaved.disabled = false;
    }
  }

  function loadDraft() {
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) {
        const draft = JSON.parse(saved);
        if (draft && typeof draft === 'object') {
          Object.assign(state, draft);
          state.sentences = Array.isArray(draft.sentences) ? draft.sentences : [];
          state.customTags = Array.isArray(draft.customTags) ? draft.customTags : [];
        }
      }
      elements.apiKey.value = localStorage.getItem(API_KEY_STORAGE) || '';
    } catch (error) {
      setPageStatus(`Draf terakhir tidak dapat dibaca: ${error.message}`, 'error');
    }
    elements.title.value = state.title || '';
    elements.voice.value = state.voiceId || '';
    elements.model.value = state.modelId || 'eleven_v3';
    elements.maxCharacters.value = state.maxCharacters || 5000;
    elements.narrative.value = state.narrative || '';
    renderSentences();
  }

  [elements.title, elements.voice, elements.model, elements.maxCharacters].forEach(input => {
    input.addEventListener('input', () => {
      if (input === elements.maxCharacters) {
        const value = Number(input.value);
        if (value > 5000) input.value = '5000';
        updateCharacterCount();
      }
      scheduleSave();
    });
    input.addEventListener('blur', () => {
      scheduleSave();
    });
  });
  elements.apiKey.addEventListener('input', saveApiKey);
  window.addEventListener('storage', event => {
    if (event.key === API_KEY_STORAGE && document.activeElement !== elements.apiKey) {
      elements.apiKey.value = event.newValue || '';
    }
  });
  elements.narrative.addEventListener('input', scheduleSave);
  elements.narrative.addEventListener('blur', () => {
    scheduleSave();
  });
  elements.extract.addEventListener('click', extractSentences);
  elements.process.addEventListener('click', processAllSentences);
  elements.loadSaved.addEventListener('click', loadSavedProject);
  elements.addTag.addEventListener('click', () => {
    const tag = elements.customTag.value.trim().replace(/^\[|\]$/g, '');
    if (!tag || !/^[\p{L}\p{N}_ '-]{1,40}$/u.test(tag)) {
      setPageStatus('Tag harus berisi 1–40 huruf, angka, spasi, tanda hubung, atau garis bawah.', 'error');
      return;
    }
    if (!state.customTags.includes(tag)) state.customTags.push(tag);
    elements.customTag.value = '';
    renderSentences();
    saveLocalDraft();
    setPageStatus(`Tag [${tag}] ditambahkan.`, 'success');
  });

  loadDraft();
}());
