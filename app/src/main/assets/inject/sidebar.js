(() => {
'use strict';
const __modules = {
"src/content/isolated-world.js": (__module, __exports, __require) => {
const { loadSettings, defaults } = __require("src/storage/settings.js");
const { createSidebar } = __require("src/sidebar/sidebar.js");
function start() {
  const ui = createSidebar({ ...defaults });
  loadSettings().then(ui.hydrate).catch(error => {
    console.error('[s257_v4] Settings unavailable', error);
    ui.hydrate({ ...defaults });
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();

Object.assign(__exports, {  });

},
"src/storage/settings.js": (__module, __exports, __require) => {
const defaults = Object.freeze({
  micGain: 1,
  micPitch: 0,
  micPan: 0,
  micReverb: 0,
  micBass: 0,
  micTreble: 0,
  micCompressor: false,
  micGate: false,
  micVoiceFilter: false,
  micGateThreshold: -55,
  mp3Gain: 1,
  musicPan: 0,
  musicBass: 0,
  musicTreble: 0,
  musicCompressor: false,
  musicReverb: 0,
  musicLoop: false,
  musicDucking: false,
  musicDuckLevel: 0.35,
  tabGain: 1,
  tabPan: 0,
  tabBass: 0,
  tabTreble: 0,
  tabCompressor: false,
  masterGain: 1,
  driveMode: 'off',
  rawMic: true,
  monitorMode: 'off',
  monitorGain: 0.5,
  performanceMode: 'auto',
  sidebarVisible: false,
  toggleX: -1,
  toggleY: -1,
});

const bounds = {
  micGain: [0, 1e75],
  micPitch: [-10, 10],
  micPan: [-1, 1],
  micReverb: [0, 1],
  micBass: [-12, 12],
  micTreble: [-12, 12],
  micGateThreshold: [-80, -20],
  mp3Gain: [0, 1e75],
  musicPan: [-1, 1],
  musicBass: [-12, 12],
  musicTreble: [-12, 12],
  musicReverb: [0, 1],
  musicDuckLevel: [0.05, 1],
  tabGain: [0, 1e75],
  tabPan: [-1, 1],
  tabBass: [-12, 12],
  tabTreble: [-12, 12],
  masterGain: [0, 1e75],
  monitorGain: [0, 1],
  toggleX: [-1, 10000],
  toggleY: [-1, 10000],
};

const booleans = new Set([
  'rawMic', 'sidebarVisible', 'micCompressor', 'micGate', 'micVoiceFilter', 'musicCompressor',
  'musicLoop', 'musicDucking', 'tabCompressor',
]);

function validSetting(key, value) {
  if (bounds[key]) return Number.isFinite(value) && value >= bounds[key][0] && value <= bounds[key][1];
  if (key === 'driveMode') return ['off', 'soft', 'hard'].includes(value);
  if (key === 'monitorMode') return ['off', 'mic', 'music', 'master'].includes(value);
  if (key === 'performanceMode') return ['auto', 'battery', 'quality'].includes(value);
  return booleans.has(key) && typeof value === 'boolean';
}

function normalizeSettings(stored = {}) {
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [
    key, validSetting(key, stored[key]) ? stored[key] : fallback,
  ]));
}

async function loadSettings() {
  return normalizeSettings(await browser.storage.local.get(Object.keys(defaults)));
}

function saveSetting(key, value) {
  if (!validSetting(key, value)) return Promise.reject(new Error('Invalid setting'));
  return browser.storage.local.set({ [key]: value });
}

Object.assign(__exports, { validSetting, normalizeSettings, loadSettings, saveSetting, defaults });

},
"src/sidebar/sidebar.js": (__module, __exports, __require) => {
const { element, button } = __require("src/utils/dom.js");
const { createControl, toDb, fromDb, gainText } = __require("src/sidebar/components/control.js");
const { icon } = __require("src/sidebar/icons.js");
const { listen, send } = __require("src/discord/discord-bridge.js");
const { defaults, saveSetting, validSetting } = __require("src/storage/settings.js");
const UI_KEYS = new Set(['sidebarVisible', 'toggleX', 'toggleY']);
const AUDIO_KEYS = new Set(Object.keys(defaults).filter(key => !UI_KEYS.has(key)));

function iconLabel(name, label) {
  return element('span', { className: 'sky-button-content' }, icon(name), element('span', {}, label));
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function switchRow(id, title, hint, checked, onChange) {
  const input = element('input', { type: 'checkbox', id });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return {
    input,
    row: element('label', { className: 'sky-switch-row', for: id }, input,
      element('span', {}, element('strong', {}, title), element('small', {}, hint))),
  };
}

function createSidebar(settings) {
  const controls = new Map();
  const dirtyKeys = new Set();
  let initialized = false;
  let loaded = false;
  let ready = false;
  let playing = false;
  let buffering = false;
  let duration = 0;
  let currentTime = 0;
  let intervalsStarted = false;
  let suppressToggleClick = false;

  const status = element('span', { role: 'status', className: 'sky-status' }, 'Loading…');
  const panel = element('aside', { id: 'sky-mic-sidebar', 'aria-label': 'S257 v4' });
  const toggle = button(iconLabel('microphone', 's257'), () => {
    if (suppressToggleClick) {
      suppressToggleClick = false;
      return;
    }
    show(!settings.sidebarVisible);
  }, {
    id: 'sky-toggle-btn', 'aria-controls': panel.id, 'aria-expanded': 'false', 'aria-label': 'Open s257 controls',
  });
  toggle.append(icon('dots', 14));
  if (window.__S257_DP) toggle.prepend(element('img', { className: 'sky-dp sky-dp-mini', src: window.__S257_DP, alt: '' }));

  function persist(key, value) {
    saveSetting(key, value).catch(error => { status.textContent = 'Save failed: ' + error.message; });
  }

  function show(visible) {
    settings.sidebarVisible = visible;
    dirtyKeys.add('sidebarVisible');
    panel.hidden = !visible;
    toggle.setAttribute('aria-expanded', String(visible));
    persist('sidebarVisible', visible);
    if (initialized) {
      send('setMetering', { active: visible });
      if (visible) {
        send('getStatus');
        send('getMeter');
      }
    }
    if (!visible && panel.contains(document.activeElement)) toggle.focus();
  }

  function change(key, value) {
    if (!validSetting(key, value)) return;
    settings[key] = value;
    dirtyKeys.add(key);
    controls.get(key)?.update(value);
    syncWidgets();
    if (AUDIO_KEYS.has(key)) send('set', { key, value });
    persist(key, value);
  }

  const header = element('header', { className: 'sky-header' },
    element('div', { className: 'sky-brand' },
      element('span', { className: 'sky-brand-icon' }, window.__S257_DP ? element('img', { className: 'sky-dp', src: window.__S257_DP, alt: '' }) : icon('microphone', 19)),
      element('div', {}, element('h1', {}, 's257'), element('span', { className: 'sky-version' }, 'v4 · PC app'))),
    element('div', { className: 'sky-header-actions' }, status,
      button(icon('x'), () => show(false), { className: 'sky-icon-btn', 'aria-label': 'Close s257' })));

  const nav = element('nav', { className: 'sky-tabs', 'aria-label': 's257 sections' });
  const body = element('div', { className: 'sky-body' });
  const pages = new Map();
  const tabButtons = new Map();
  function addTab(key, label, iconName) {
    const page = element('div', { className: 'sky-page', 'data-page': key });
    const tab = button(iconLabel(iconName, label), () => activateTab(key), {
      className: 'sky-tab', 'aria-pressed': 'false', 'data-tab': key,
    });
    pages.set(key, page);
    tabButtons.set(key, tab);
    nav.append(tab);
    body.append(page);
    return page;
  }
  function activateTab(key) {
    for (const [name, page] of pages) page.hidden = name !== key;
    for (const [name, tab] of tabButtons) tab.setAttribute('aria-pressed', String(name === key));
  }

  const micPage = addTab('mic', 'Mic', 'sliders');
  const musicPage = addTab('music', 'Music', 'music');
  const tabPage = addTab('tab', 'Tab', 'broadcast');
  activateTab('mic');
  panel.append(header, nav, body);

  function control(config, parent) {
    const result = createControl(config, change);
    controls.set(config.key, result);
    parent.append(result.section);
    result.update(settings[config.key]);
    return result;
  }

  const gainConfig = (key, label, dbMax, presets = []) => ({
    key, label, min: -120, max: dbMax, gain: true, gainDbMax: dbMax,
    format: gainText, toSlider: toDb, fromSlider: fromDb,
    presets: presets.map(db => [`${db > 0 ? '+' : ''}${db} dB`, fromDb(db)]),
  });
  const eqConfig = (key, label) => ({
    key, label, min: -12, max: 12, step: 0.5,
    format: value => `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`,
    presets: [['-6', -6], ['0', 0], ['+6', 6]],
  });
  const panConfig = (key, label) => ({
    key, label, min: -100, max: 100,
    format: value => Math.abs(value) < 0.01 ? 'Center' : `${value < 0 ? 'L' : 'R'} ${Math.round(Math.abs(value) * 100)}`,
    toSlider: value => value * 100,
    fromSlider: value => value / 100,
    presets: [['Full L', -1], ['Center', 0], ['Full R', 1]],
  });

  const presetCard = element('section', { className: 'sky-section sky-card' },
    element('div', { className: 'sky-section-title' }, element('h2', {}, 'Mic presets'), element('span', { className: 'sky-badge' }, 'Lightweight')));
  const presets = element('div', { className: 'sky-presets sky-presets-4' });
  const applyPreset = values => {
    for (const [key, value] of Object.entries(values)) change(key, value);
  };
  presets.append(
    button('Clean', () => applyPreset({ micGain: fromDb(12), micPitch: 0, micBass: 0, micTreble: 0, micReverb: 0, micCompressor: false, driveMode: 'off' })),
    button('Loud', () => applyPreset({ micGain: fromDb(40), micPitch: 0, micBass: 1.5, micTreble: 1, micReverb: 0, micCompressor: true, driveMode: 'soft' })),
    button('Radio', () => applyPreset({ micGain: fromDb(24), micPitch: 0, micBass: -6, micTreble: 8, micReverb: 0.04, micCompressor: true, driveMode: 'hard' })),
    button('Loud Mic', () => applyPreset({ micGain: fromDb(60), micPitch: 0, micPan: 0, micBass: -8, micTreble: -4, micReverb: 0, micCompressor: true, micGate: true, micGateThreshold: -36, micVoiceFilter: true, driveMode: 'off', rawMic: true })),
    button('Deep', () => applyPreset({ micGain: fromDb(20), micPitch: -3, micBass: 6, micTreble: -2, micReverb: 0.1, micCompressor: true, driveMode: 'soft' })),
  );
  presetCard.append(presets);
  micPage.append(presetCard);

  const mic = control(gainConfig('micGain', 'Microphone gain', 1500, [0, 6, 12, 20, 40, 60, 100, 200, 500, 1000, 1500]), micPage);
  control({
    key: 'micPitch', label: 'Pitch', min: -10, max: 10, step: 0.5,
    format: value => `${value > 0 ? '+' : ''}${value} semitones`,
    presets: [-10, -5, -3, 0, 3, 5, 10].map(value => [String(value), value]),
  }, micPage);
  control(eqConfig('micBass', 'Bass'), micPage);
  control(eqConfig('micTreble', 'Treble'), micPage);
  control({
    key: 'micReverb', label: 'Reverb', min: 0, max: 100,
    format: value => Math.round(value * 100) + '%',
    toSlider: value => value * 100,
    fromSlider: value => value / 100,
    presets: [['Off', 0], ['Room', 0.2], ['Hall', 0.5], ['Max', 1]],
  }, micPage);
  control(panConfig('micPan', 'Stereo pan'), micPage);

  const micCompressor = switchRow('sky-mic-compressor', 'Compressor', 'Native Web Audio dynamics control', settings.micCompressor, value => change('micCompressor', value));
  const micGate = switchRow('sky-mic-gate', 'Noise gate', 'Close the mic when input falls below the threshold', settings.micGate, value => change('micGate', value));
  const voice = switchRow('sky-voice-filter', 'Voice filter', 'Keep only the voice band (160 Hz to 4.2 kHz); removes rumble and hiss', settings.micVoiceFilter, value => change('micVoiceFilter', value));
  const raw = switchRow('sky-raw', 'Raw mic', 'Disable Discord capture processing after rejoin', settings.rawMic, value => change('rawMic', value));
  const micOptions = element('section', { className: 'sky-section sky-card' }, micCompressor.row, micGate.row, voice.row, raw.row);
  micPage.append(micOptions);
  control({
    key: 'micGateThreshold', label: 'Gate / duck threshold', min: -80, max: -20, step: 1,
    format: value => `${value.toFixed(0)} dBFS`,
    presets: [['Quiet', -65], ['Normal', -55], ['Strong', -42]],
  }, micPage);

  const masterGain = control(gainConfig('masterGain', 'Master boost', 1500, [0, 6, 12, 20, 40, 60, 100, 200, 500, 1000, 1500]), micPage);
  const drive = element('select', { id: 'sky-drive' },
    element('option', { value: 'off' }, 'Off · clean'),
    element('option', { value: 'soft' }, 'Soft saturation'),
    element('option', { value: 'hard' }, 'Hard clip'));
  drive.addEventListener('change', () => change('driveMode', drive.value));
  const monitor = element('select', { id: 'sky-monitor' },
    element('option', { value: 'off' }, 'Off'),
    element('option', { value: 'mic' }, 'Mic'),
    element('option', { value: 'music' }, 'Music'),
    element('option', { value: 'master' }, 'Master'));
  monitor.addEventListener('change', () => change('monitorMode', monitor.value));
  const performanceSelect = element('select', { id: 'sky-performance' },
    element('option', { value: 'auto' }, 'Auto'),
    element('option', { value: 'battery' }, 'Battery'),
    element('option', { value: 'quality' }, 'Quality'));
  performanceSelect.addEventListener('change', () => change('performanceMode', performanceSelect.value));
  const meter = element('meter', { min: -60, max: 0, value: -60, 'aria-label': 'Output peak level' });
  const meterText = element('span', { className: 'sky-meter-text' }, 'No audio yet');
  const outputClip = element('span', { className: 'sky-clip' }, 'Limiter ready');
  const diagnostics = element('pre', { className: 'sky-diagnostics' }, 'Engine idle');
  micPage.append(element('section', { className: 'sky-section sky-card' },
    element('div', { className: 'sky-section-title' }, element('h2', {}, 'Master'), element('span', { className: 'sky-badge' }, 'Limiter')),
    element('div', { className: 'sky-field' }, element('label', { for: drive.id }, 'Drive'), drive),
    element('div', { className: 'sky-field' }, element('label', { for: monitor.id }, 'Monitor locally'), monitor),
    element('div', { className: 'sky-field' }, element('label', { for: performanceSelect.id }, 'Performance'), performanceSelect),
    meter, meterText, outputClip, diagnostics));
  control({
    key: 'monitorGain', label: 'Monitor volume', min: 0, max: 100,
    format: value => `${Math.round(value * 100)}%`,
    toSlider: value => value * 100,
    fromSlider: value => value / 100,
  }, micPage);

  const file = element('input', { type: 'file', accept: 'audio/*', id: 'sky-music-file', className: 'sky-file-input' });
  const fileName = element('span', { role: 'status', className: 'sky-file-name' }, 'No audio loaded');
  const musicBadge = element('span', { className: 'sky-badge' }, 'Idle');
  const fileHint = element('small', { className: 'sky-muted' }, 'Local file · metadata-only preload · max 64 MiB');
  const picker = element('label', { for: file.id, className: 'sky-file-picker' }, icon('upload'), element('span', {}, 'Choose audio'));
  const urlInput = element('input', { type: 'url', id: 'sky-music-url', placeholder: 'https://example.com/audio.mp3', inputmode: 'url' });
  const loadUrl = button('Load URL', () => send('loadMusicUrl', { url: urlInput.value.trim() }));
  const play = button(iconLabel('play', 'Play'), () => send('mp3Play'), { className: 'sky-primary' });
  const pause = button(iconLabel('pause', 'Pause'), () => send('mp3Pause'));
  const stop = button(iconLabel('stop', 'Stop'), () => send('mp3Stop'));
  const seek = element('input', { type: 'range', min: 0, max: 1000, step: 1, value: 0, 'aria-label': 'Music position' });
  const timeText = element('span', { className: 'sky-meter-text' }, '0:00 / 0:00');
  seek.addEventListener('change', () => {
    if (duration <= 0) return;
    send('mp3Seek', { seconds: duration * seek.valueAsNumber / 1000 });
  });
  function musicState() {
    play.disabled = !loaded || playing;
    pause.disabled = !loaded || !playing;
    stop.disabled = !loaded;
    seek.disabled = !loaded || duration <= 0;
    if (loaded) seek.value = String(duration > 0 ? Math.round(1000 * currentTime / duration) : 0);
    timeText.textContent = `${formatDuration(currentTime)} / ${formatDuration(duration)}`;
    musicBadge.textContent = buffering ? 'Buffering' : playing ? 'Playing' : ready ? 'Ready' : loaded ? 'Metadata' : 'Idle';
    musicBadge.classList.toggle('sky-live', playing && !buffering);
  }
  musicState();
  file.addEventListener('change', () => {
    const selected = file.files?.[0];
    if (!selected) return;
    if (selected.size > 64 * 1024 * 1024) {
      fileName.textContent = 'File too large · max 64 MiB';
      file.value = '';
      return;
    }
    loaded = false;
    ready = false;
    playing = false;
    buffering = false;
    duration = 0;
    currentTime = 0;
    fileName.textContent = `Reading ${selected.name}…`;
    musicState();
    send('loadMP3FromInput', { inputId: file.id });
  });
  musicPage.append(element('section', { className: 'sky-section sky-card sky-music-card' },
    element('div', { className: 'sky-section-title' }, element('h2', {}, 'Music source'), musicBadge),
    file, picker, fileName, fileHint,
    element('div', { className: 'sky-url-row' }, urlInput, loadUrl),
    element('small', { className: 'sky-muted' }, 'URL mode expects a direct audio URL and may fail when the remote server blocks CORS.'),
    element('div', { className: 'sky-buttons' }, play, pause, stop), seek, timeText));
  const musicGain = control(gainConfig('mp3Gain', 'Music volume', 1500, [0, 6, 12, 20, 40, 60, 100, 200, 500, 1000, 1500]), musicPage);
  control(panConfig('musicPan', 'Music pan'), musicPage);
  control(eqConfig('musicBass', 'Music bass'), musicPage);
  control(eqConfig('musicTreble', 'Music treble'), musicPage);
  control({
    key: 'musicReverb', label: 'Music reverb', min: 0, max: 100,
    format: value => Math.round(value * 100) + '%',
    toSlider: value => value * 100,
    fromSlider: value => value / 100,
    presets: [['Off', 0], ['Room', 0.2], ['Hall', 0.5], ['Dreamy', 0.72], ['Max', 1]],
  }, musicPage);
  const musicCompressor = switchRow('sky-music-compressor', 'Music compressor', 'Native dynamics control', settings.musicCompressor, value => change('musicCompressor', value));
  const musicLoop = switchRow('sky-music-loop', 'Loop', 'Repeat the current local or URL track', settings.musicLoop, value => change('musicLoop', value));
  const duck = switchRow('sky-music-duck', 'Duck while talking', 'Lower music automatically while the mic is active', settings.musicDucking, value => change('musicDucking', value));
  musicPage.append(element('section', { className: 'sky-section sky-card' }, musicCompressor.row, musicLoop.row, duck.row));
  control({
    key: 'musicDuckLevel', label: 'Duck amount', min: 5, max: 100, step: 5,
    format: value => `${Math.round((1 - value) * 100)}% reduction`,
    toSlider: value => value * 100,
    fromSlider: value => value / 100,
    presets: [['Light', 0.65], ['Medium', 0.35], ['Heavy', 0.15]],
  }, musicPage);

  const captureText = element('span', { role: 'status', className: 'sky-badge' }, 'Off');
  const captureMessage = element('p', { role: 'status', className: 'sky-muted' });
  const startCapture = button(iconLabel('broadcast', 'Capture tab'), () => send('startTabCapture'), { className: 'sky-primary' });
  const stopCapture = button(iconLabel('stop', 'Stop capture'), () => send('stopTabCapture'));
  stopCapture.hidden = true;
  tabPage.append(element('section', { className: 'sky-section sky-card' },
    element('div', { className: 'sky-section-title' }, element('h2', {}, 'Tab audio'), captureText),
    element('p', { className: 'sky-muted' }, 'Mix audio from a user-selected browser tab into the Discord mic output.'),
    element('div', { className: 'sky-buttons' }, startCapture, stopCapture), captureMessage));
  const tabGain = control(gainConfig('tabGain', 'Tab volume', 1500, [0, 6, 12, 20, 40, 60, 100, 200, 500, 1000, 1500]), tabPage);
  control(panConfig('tabPan', 'Tab pan'), tabPage);
  control(eqConfig('tabBass', 'Tab bass'), tabPage);
  control(eqConfig('tabTreble', 'Tab treble'), tabPage);
  const tabCompressor = switchRow('sky-tab-compressor', 'Tab compressor', 'Keep captured tab audio under control', settings.tabCompressor, value => change('tabCompressor', value));
  tabPage.append(element('section', { className: 'sky-section sky-card' }, tabCompressor.row));

  const footer = element('footer', {}, 's257_v4 · PC app · local processing');
  body.append(footer);
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') show(false); });
  document.body.append(toggle, panel);
  panel.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');

  function syncWidgets() {
    drive.value = settings.driveMode;
    monitor.value = settings.monitorMode;
    performanceSelect.value = settings.performanceMode;
    raw.input.checked = settings.rawMic;
    micCompressor.input.checked = settings.micCompressor;
    micGate.input.checked = settings.micGate;
    voice.input.checked = settings.micVoiceFilter;
    musicCompressor.input.checked = settings.musicCompressor;
    musicLoop.input.checked = settings.musicLoop;
    duck.input.checked = settings.musicDucking;
    tabCompressor.input.checked = settings.tabCompressor;
  }
  syncWidgets();

  function clampTogglePosition() {
    if (settings.toggleX < 0 || settings.toggleY < 0) return;
    const padding = 8;
    const x = Math.max(padding, Math.min(settings.toggleX, window.innerWidth - toggle.offsetWidth - padding));
    const y = Math.max(padding, Math.min(settings.toggleY, window.innerHeight - toggle.offsetHeight - padding));
    settings.toggleX = x;
    settings.toggleY = y;
    toggle.style.left = `${x}px`;
    toggle.style.top = `${y}px`;
    toggle.style.right = 'auto';
    toggle.style.bottom = 'auto';
  }

  let drag = null;
  toggle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const rect = toggle.getBoundingClientRect();
    drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: rect.left, y: rect.top, moved: false };
    toggle.setPointerCapture?.(event.pointerId);
    toggle.classList.add('sky-dragging');
  });
  toggle.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    suppressToggleClick = true;
    event.preventDefault();
    const padding = 8;
    settings.toggleX = Math.max(padding, Math.min(drag.x + dx, window.innerWidth - toggle.offsetWidth - padding));
    settings.toggleY = Math.max(padding, Math.min(drag.y + dy, window.innerHeight - toggle.offsetHeight - padding));
    toggle.style.left = `${settings.toggleX}px`;
    toggle.style.top = `${settings.toggleY}px`;
    toggle.style.right = 'auto';
    toggle.style.bottom = 'auto';
  });
  function finishDrag(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const moved = drag.moved;
    drag = null;
    toggle.classList.remove('sky-dragging');
    if (moved) {
      dirtyKeys.add('toggleX');
      dirtyKeys.add('toggleY');
      persist('toggleX', settings.toggleX);
      persist('toggleY', settings.toggleY);
    }
  }
  toggle.addEventListener('pointerup', finishDrag);
  toggle.addEventListener('pointercancel', finishDrag);
  window.addEventListener('resize', clampTogglePosition, { passive: true });

  listen('engineReady', () => { if (initialized) status.textContent = 'Ready'; });
  listen('status', data => {
    if (!initialized) return;
    for (const [key, value] of Object.entries(data.settings || {})) {
      if (UI_KEYS.has(key) || !validSetting(key, value)) continue;
      settings[key] = value;
    }
    for (const [key, item] of controls) item.update(settings[key]);
    syncWidgets();
    const noDiscordSession = data.mp3Playing === true && Number(data.diagnostics?.sessions || 0) === 0;
    status.textContent = noDiscordSession ? 'Rejoin voice' : data.active ? 'Live' : 'Ready';
    status.classList.toggle('sky-live', data.active === true && !noDiscordSession);
    loaded = data.mp3Loaded === true;
    ready = data.mp3Ready === true;
    playing = data.mp3Playing === true;
    buffering = data.mp3Buffering === true;
    if (loaded && data.mp3Name) fileName.textContent = String(data.mp3Name);
    const diag = data.diagnostics || {};
    const musicDiag = diag.music || {};
    if (Number.isFinite(musicDiag.duration)) duration = musicDiag.duration;
    if (Number.isFinite(musicDiag.currentTime)) currentTime = musicDiag.currentTime;
    diagnostics.textContent = [
      `Context  ${diag.contextState || 'idle'}${diag.sampleRate ? ` · ${Math.round(diag.sampleRate / 100) / 10} kHz` : ''}`,
      `Mic      ${diag.sessions || 0} session${diag.sessions === 1 ? '' : 's'}${diag.micTracks?.length ? ` · track ${diag.micTracks.map(track => `${track.readyState}${track.enabled === false ? '/off' : ''}${track.muted ? '/muted' : ''}`).join(',')}` : ''}`,
      `Levels   raw ${Number.isFinite(data.levels?.micRaw?.rms) ? data.levels.micRaw.rms.toFixed(1) + ' dB' : 'n/a'} · bus ${Number.isFinite(data.levels?.mic?.rms) ? data.levels.mic.rms.toFixed(1) + ' dB' : 'n/a'}`,
      `Buses    mic ${diag.active?.mic ? 'on' : 'off'} · music ${diag.active?.music ? 'on' : 'off'} · tab ${diag.active?.tab ? 'on' : 'off'}`,
      `Music    ${musicDiag.buffering ? 'buffering' : musicDiag.playing ? 'playing' : musicDiag.loaded ? 'ready' : 'idle'} · stalls ${musicDiag.stalls || 0}`,
      `Output   ${diag.outputTrack ? `${diag.outputTrack.readyState}${diag.outputTrack.enabled === false ? ' · disabled' : ''}${diag.outputTrack.muted ? ' · muted' : ''}` : 'not built'}${diag.workletError ? ` · ${diag.workletError}` : ''}`,
      `Core     ${diag.backbone || '4.5.0-base'}`,
      `Mode     ${diag.performanceMode || settings.performanceMode}${diag.reverbActive?.mic ? ' · mic reverb' : ''}${diag.reverbActive?.music ? ' · music reverb' : ''}`,
    ].join('\n');
    musicState();
  });
  listen('audioError', data => { status.textContent = String(data.error); });
  listen('mp3Loading', data => {
    loaded = false;
    ready = false;
    playing = false;
    buffering = false;
    duration = 0;
    currentTime = 0;
    fileName.textContent = `Reading ${String(data.name || 'audio')}…`;
    musicState();
  });
  listen('mp3Loaded', data => {
    loaded = true;
    ready = data.ready === true;
    duration = Number.isFinite(data.duration) ? data.duration : 0;
    currentTime = 0;
    const durationText = duration > 0 ? ` · ${formatDuration(duration)}` : '';
    fileName.textContent = `${String(data.name)}${durationText}`;
    musicState();
  });
  listen('mp3Error', data => {
    loaded = false;
    ready = false;
    playing = false;
    buffering = false;
    fileName.textContent = 'Error · ' + data.error;
    musicState();
  });
  listen('mp3StateChanged', data => {
    if (typeof data.loaded === 'boolean') loaded = data.loaded;
    if (typeof data.ready === 'boolean') ready = data.ready;
    playing = data.playing === true;
    buffering = data.buffering === true;
    if (Number.isFinite(data.duration)) duration = data.duration;
    if (Number.isFinite(data.currentTime)) currentTime = data.currentTime;
    musicState();
  });
  listen('tabCaptureChanged', data => {
    startCapture.disabled = data.supported === false || data.pending === true;
    startCapture.hidden = data.capturing === true;
    stopCapture.hidden = !data.capturing && !data.pending;
    captureText.textContent = data.capturing ? 'Live' : data.pending ? 'Choosing…' : data.supported === false ? 'Unavailable' : 'Off';
    captureText.classList.toggle('sky-live', data.capturing === true);
    captureMessage.textContent = data.error || (data.pending ? 'Choose a tab and share its audio…' : data.supported === false ? 'Tab capture is unavailable in this browser.' : '');
  });

  const clippingUntil = {};
  const clips = { mic: mic.clip, music: musicGain.clip, tab: tabGain.clip, master: masterGain.clip, output: outputClip };
  listen('meter', ({ levels, driveMode }) => {
    if (!levels?.output || !Number.isFinite(levels.output.peak) || !Number.isFinite(levels.output.rms)) return;
    meter.value = Math.max(-60, Math.min(0, levels.output.peak));
    meterText.textContent = `Peak ${levels.output.peak.toFixed(1)} · RMS ${levels.output.rms.toFixed(1)} dBFS`;
    const now = window.performance.now();
    for (const [name, node] of Object.entries(clips)) {
      if (!node) continue;
      const peak = name === 'master' ? levels.output?.peak : levels[name]?.peak;
      if (!Number.isFinite(peak)) continue;
      const preDrive = levels.output?.peak ?? -120;
      if (peak >= 0 || (name === 'output' && (preDrive >= 0 || driveMode !== 'off'))) clippingUntil[name] = now + 1200;
      const clipping = (clippingUntil[name] || 0) > now;
      node.classList.toggle('sky-clipping', clipping);
      node.textContent = clipping ? name === 'output' ? 'Limiter / drive active' : 'Hot signal' : `Peak ${peak.toFixed(1)} dBFS`;
    }
  });

  function startIntervals() {
    if (intervalsStarted) return;
    intervalsStarted = true;
    setInterval(() => send('getStatus'), 5000);
    let lastMeterAt = 0;
    setInterval(() => {
      if (!settings.sidebarVisible || document.hidden) return;
      const now = window.performance.now();
      const wait = settings.performanceMode === 'quality' ? 100 : settings.performanceMode === 'battery' ? 700 : 250;
      if (now - lastMeterAt < wait) return;
      lastMeterAt = now;
      send('getMeter');
    }, 100);
  }

  function hydrate(stored) {
    for (const [key, value] of Object.entries(stored || {})) {
      if (!dirtyKeys.has(key) && validSetting(key, value)) settings[key] = value;
    }
    for (const [key, item] of controls) item.update(settings[key]);
    syncWidgets();
    if (!dirtyKeys.has('sidebarVisible')) {
      panel.hidden = !settings.sidebarVisible;
      toggle.setAttribute('aria-expanded', String(settings.sidebarVisible));
    }
    clampTogglePosition();
    for (const key of AUDIO_KEYS) send('set', { key, value: settings[key] });
    initialized = true;
    status.textContent = 'Ready';
    send('setMetering', { active: settings.sidebarVisible });
    send('getStatus');
    startIntervals();
  }

  return { hydrate };
}

Object.assign(__exports, { createSidebar });

},
"src/utils/dom.js": (__module, __exports, __require) => {
function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === 'className') node.className = value;
    else node.setAttribute(name, String(value));
  }
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
}
function button(label, action, attributes = {}) {
  const node = element('button', { type: 'button', ...attributes }, label);
  node.addEventListener('click', action);
  return node;
}

Object.assign(__exports, { element, button });

},
"src/sidebar/components/control.js": (__module, __exports, __require) => {
const { element, button } = __require("src/utils/dom.js");
const toDb = gain => gain > 0 ? 20 * Math.log10(gain) : -120;
const fromDb = db => 10 ** (db / 20);
const gainText = gain => gain === 0 ? 'Mute' : `${toDb(gain) > 0 ? '+' : ''}${toDb(gain).toFixed(1)} dB`;

function createControl({
  key, label, min, max, step = 1, presets = [], gain = false,
  gainDbMin = -120, gainDbMax = max, format = String,
  toSlider = value => value, fromSlider = value => value,
}, change) {
  const id = 'sky-' + key;
  const output = element('output', { for: id });
  const slider = element('input', { id, type: 'range', min, max, step, 'aria-label': label });
  const section = element('section', { className: 'sky-section' },
    element('label', { for: id, className: 'sky-label' }, label, output), slider,
    element('div', { className: 'sky-range-labels' }, element('span', {}, String(min)), element('span', {}, String(max))));
  slider.addEventListener('input', () => change(key, fromSlider(slider.valueAsNumber)));
  let number;
  let clip;
  if (gain) {
    number = element('input', {
      id: id + '-db', type: 'number', min: gainDbMin, max: gainDbMax,
      step: 'any', inputmode: 'decimal', enterkeyhint: 'done', required: '', placeholder: 'Mute',
    });
    const apply = element('button', { type: 'submit' }, 'Apply');
    const form = element('form', { className: 'sky-db-control' },
      element('label', { for: id + '-db' }, `${label} dB · 0 dB = original`),
      element('div', { className: 'sky-db-row' }, number, apply, button('Mute', () => change(key, 0))));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (form.reportValidity() && Number.isFinite(number.valueAsNumber)) {
        change(key, fromDb(number.valueAsNumber));
        number.blur();
      }
    });
    clip = element('span', { className: 'sky-clip' }, 'Waiting for audio…');
    section.append(form, clip);
  }
  const presetButtons = [];
  if (presets.length) {
    const group = element('div', { className: 'sky-presets', 'aria-label': label + ' presets' });
    for (const [text, value] of presets) {
      const node = button(text, () => change(key, value), { 'aria-pressed': 'false' });
      presetButtons.push({ node, value });
      group.append(node);
    }
    section.append(group);
  }
  return {
    section,
    clip,
    update(value) {
      output.textContent = format(value);
      slider.value = String(toSlider(value));
      if (number && document.activeElement !== number) number.value = value === 0 ? '' : Math.round(toDb(value) * 100) / 100;
      for (const preset of presetButtons) preset.node.setAttribute('aria-pressed', String(preset.value === value));
    },
  };
}

Object.assign(__exports, { createControl, toDb, fromDb, gainText });

},
"src/sidebar/icons.js": (__module, __exports, __require) => {
const SVG_NS = 'h' + 'ttp://www.w3.org/2000/svg';

const ICONS = {
  sliders: [
    ['line', { x1: 4, y1: 6, x2: 20, y2: 6 }],
    ['circle', { cx: 9, cy: 6, r: 2 }],
    ['line', { x1: 4, y1: 12, x2: 20, y2: 12 }],
    ['circle', { cx: 15, cy: 12, r: 2 }],
    ['line', { x1: 4, y1: 18, x2: 20, y2: 18 }],
    ['circle', { cx: 11, cy: 18, r: 2 }],
  ],
  music: [
    ['path', { d: 'M9 18V6l10-2v12' }],
    ['circle', { cx: 6, cy: 18, r: 3 }],
    ['circle', { cx: 16, cy: 16, r: 3 }],
  ],
  broadcast: [
    ['circle', { cx: 12, cy: 12, r: 2 }],
    ['path', { d: 'M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7' }],
    ['path', { d: 'M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13' }],
  ],
  x: [
    ['line', { x1: 6, y1: 6, x2: 18, y2: 18 }],
    ['line', { x1: 18, y1: 6, x2: 6, y2: 18 }],
  ],
  play: [['path', { d: 'M8 5l11 7-11 7z', fill: 'currentColor', stroke: 'none' }]],
  pause: [
    ['rect', { x: 7, y: 5, width: 3, height: 14, rx: 1, fill: 'currentColor', stroke: 'none' }],
    ['rect', { x: 14, y: 5, width: 3, height: 14, rx: 1, fill: 'currentColor', stroke: 'none' }],
  ],
  stop: [['rect', { x: 6, y: 6, width: 12, height: 12, rx: 2, fill: 'currentColor', stroke: 'none' }]],
  upload: [
    ['path', { d: 'M12 16V4M7 9l5-5 5 5' }],
    ['path', { d: 'M5 15v4h14v-4' }],
  ],
  microphone: [
    ['rect', { x: 9, y: 3, width: 6, height: 11, rx: 3 }],
    ['path', { d: 'M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6' }],
  ],
  dots: [
    ['circle', { cx: 8, cy: 7, r: 1, fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: 16, cy: 7, r: 1, fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: 8, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: 16, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: 8, cy: 17, r: 1, fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: 16, cy: 17, r: 1, fill: 'currentColor', stroke: 'none' }],
  ],
};

function icon(name, size = 18) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.classList.add('sky-icon');
  for (const [tag, attributes] of ICONS[name] || ICONS.sliders) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    svg.append(node);
  }
  return svg;
}

Object.assign(__exports, { icon });

},
"src/discord/discord-bridge.js": (__module, __exports, __require) => {
const prefix = '__sky_mic_';
function send(type, detail = {}) {

  window.dispatchEvent(new CustomEvent(prefix + type, { detail: JSON.stringify(detail) }));
}
function listen(type, handler) {
  const listener = event => {
    if (typeof event.detail !== 'string') return;
    let detail;
    try { detail = JSON.parse(event.detail); } catch { return; }
    if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return;
    try {
      Promise.resolve(handler(detail)).catch(reportError);
    } catch (error) { reportError(error); }
  };
  window.addEventListener(prefix + type, listener);
  return () => window.removeEventListener(prefix + type, listener);
}
function reportError(error) {
  console.error('[s257_v4]', error);
  send('audioError', { error: error?.message || String(error) });
}

Object.assign(__exports, { send, listen, reportError });

}
};
const __cache = Object.create(null);
function __require(id) {
  if (__cache[id]) return __cache[id].exports;
  const fn = __modules[id];
  if (!fn) throw new Error('Missing bundled module: ' + id);
  const module = { exports: {} };
  __cache[id] = module;
  fn(module, module.exports, __require);
  return module.exports;
}
__require("src/content/isolated-world.js");
})();
