(() => {
'use strict';
const __modules = {
"src/content/main-world.js": (__module, __exports, __require) => {
const { SkyMixer } = __require("src/audio/mixer.js");
const { SkyMusic } = __require("src/audio/music.js");
const { SkyTabCapture } = __require("src/audio/tab-capture.js");
const { installGetUserMediaHook } = __require("src/discord/get-user-media-hook.js");
const { listen, send } = __require("src/discord/discord-bridge.js");
const mixer = new SkyMixer();
const music = new SkyMusic(mixer, send);
const capture = new SkyTabCapture(mixer, send);

function status() {
  capture.status();
  send('status', {
    engineReady: true,
    settings: mixer.settings,
    active: Object.values(mixer.active).some(Boolean),
    mp3Loaded: music.loaded,
    mp3Ready: music.ready,
    mp3Playing: music.playing,
    mp3Buffering: music.buffering,
    mp3Name: music.name,
    mp3Kind: music.kind,
    tabCapturing: capture.capturing,
    diagnostics: { ...mixer.diagnostics(), music: music.diagnostics() },
    levels: mixer.levels(),
  });
}

mixer.setStateListener(status);
listen('set', ({ key, value }) => {
  mixer.set(key, value);
  music.applySetting(key, value);
  status();
});
listen('getStatus', status);
listen('setMetering', ({ active }) => mixer.setMetering(active === true));
listen('getMeter', () => {
  const levels = mixer.levels();
  if (levels) send('meter', { levels, driveMode: mixer.settings.driveMode });
});
listen('loadMP3FromInput', ({ inputId }) => music.loadFromInput(inputId));
listen('loadMusicUrl', ({ url }) => music.loadUrl(url));
listen('mp3Play', () => music.play());
listen('mp3Pause', () => music.pause());
listen('mp3Stop', () => music.stop());
listen('mp3Seek', ({ seconds }) => music.seek(seconds));
listen('startTabCapture', () => capture.start());
listen('stopTabCapture', () => {
  capture.stop();
  capture.error = '';
  capture.status();
});

// IMPORTANT: this is the 4.5.0 getUserMedia hook, unchanged.
installGetUserMediaHook(mixer, status, send);

function resumeAudio() {
  if (document.hidden) return;
  mixer.resume().catch(() => {});
}
document.addEventListener('visibilitychange', resumeAudio);
window.addEventListener('pageshow', resumeAudio);
setInterval(() => mixer.tickDynamics(), 30);

send('engineReady', { ready: true });

Object.assign(__exports, {  });

},
"src/audio/mixer.js": (__module, __exports, __require) => {
const { createGain, createOutput, prepareGain } = __require("src/audio/gain.js");
const { createPanner } = __require("src/audio/panner.js");
const { createReverb } = __require("src/audio/reverb.js");
const { createMeter } = __require("src/audio/meters.js");
const { createEq, createCompressor } = __require("src/audio/effects.js");
const { defaults, validSetting } = __require("src/storage/settings.js");
class SkyMixer {
  settings = { ...defaults };
  sessions = new Set();
  context = null;
  graph = null;
  preparing = null;
  activity = { music: false, tab: false };
  stateListener = null;
  meteringRequested = false;
  workletError = '';

  get active() {
    return { mic: this.sessions.size > 0, music: this.activity.music, tab: this.activity.tab };
  }

  setStateListener(listener) {
    this.stateListener = typeof listener === 'function' ? listener : null;
  }

  async ready() {
    if (!this.context || this.context.state === 'closed') {
      // Intentional 4.5.0 behavior: one ordinary AudioContext, no idle suspend/close lifecycle.
      this.context = new AudioContext();
      this.graph = null;
      this.preparing = null;
    }
    if (this.context.state === 'suspended') await this.context.resume().catch(() => {});
    if (!this.preparing) {
      this.preparing = this.buildGraph().catch(error => {
        this.preparing = null;
        throw error;
      });
    }
    await this.preparing;
    return this.graph;
  }

  async resume() {
    if (!this.context || this.context.state === 'closed') return;
    if (this.context.state === 'suspended') await this.context.resume();
  }

  watchWorklet(node, label) {
    if (!node?.addEventListener) return;
    node.addEventListener('processorerror', () => {
      this.workletError = `${label} AudioWorklet failed`;
      this.stateListener?.();
    });
  }

  async buildGraph() {
    const context = this.context;
    await prepareGain(context);

    // Proven 4.5.0 backbone. The source hook still feeds graph.gains.mic.node,
    // music still feeds graph.gains.mp3.node, and tab still feeds graph.gains.tab.node.
    const destination = context.createMediaStreamDestination();
    const sum = context.createGain();
    const master = context.createGain();
    master.gain.value = 1;
    const drive = context.createWaveShaper();
    drive.oversample = '2x';
    const output = createOutput(context, this.settings.masterGain);
    sum.connect(master).connect(drive).connect(output.node).connect(destination);
    this.watchWorklet(output.node, 'Output');

    const gains = {
      mic: createGain(context, this.settings.micGain),
      mp3: createGain(context, this.settings.mp3Gain),
      tab: createGain(context, this.settings.tabGain),
    };
    for (const [name, gain] of Object.entries(gains)) this.watchWorklet(gain.node, `${name} gain`);

    const panners = {
      mic: createPanner(context, this.settings.micPan),
      mp3: createPanner(context, this.settings.musicPan),
      tab: createPanner(context, this.settings.tabPan),
    };

    // Preserve 4.5.0 source-side paths first.
    const micReverb = createReverb(context, this.settings.micReverb);
    gains.mic.node.connect(micReverb.input);
    micReverb.output.connect(panners.mic.input);
    gains.mp3.node.connect(panners.mp3.input);
    gains.tab.node.connect(panners.tab.input);

    // 4.5.1 effects are appended after the known-good paths. Defaults are unity/bypass.
    const micEq = createEq(context, this.settings.micBass, this.settings.micTreble);
    const micCompressor = createCompressor(context, this.settings.micCompressor);
    const micGate = context.createGain();
    micGate.gain.value = 1;
    panners.mic.output.connect(micEq.input);
    const voiceHp = context.createBiquadFilter(); voiceHp.type = 'highpass'; voiceHp.frequency.value = 10; voiceHp.Q.value = 0.7;
    const voiceLp = context.createBiquadFilter(); voiceLp.type = 'lowpass'; voiceLp.frequency.value = 20000; voiceLp.Q.value = 0.7;
    micEq.output.connect(voiceHp); voiceHp.connect(voiceLp);
    voiceLp.connect(micCompressor.node).connect(micGate).connect(sum);

    const musicEq = createEq(context, this.settings.musicBass, this.settings.musicTreble);
    const musicCompressor = createCompressor(context, this.settings.musicCompressor);
    const musicReverb = createReverb(context, this.settings.musicReverb);
    const musicDuck = context.createGain();
    musicDuck.gain.value = 1;
    panners.mp3.output.connect(musicEq.input);
    musicEq.output.connect(musicCompressor.node).connect(musicReverb.input);
    musicReverb.output.connect(musicDuck).connect(sum);

    const tabEq = createEq(context, this.settings.tabBass, this.settings.tabTreble);
    const tabCompressor = createCompressor(context, this.settings.tabCompressor);
    panners.tab.output.connect(tabEq.input);
    tabEq.output.connect(tabCompressor.node).connect(sum);

    const meters = {
      mic: createMeter(context, gains.mic.node),
      music: createMeter(context, gains.mp3.node),
      tab: createMeter(context, gains.tab.node),
      preDrive: createMeter(context, master),
      output: createMeter(context, output.node),
    };

    const monitorClip = context.createWaveShaper();
    monitorClip.curve = Float32Array.from([-1, -0.5, 0, 0.5, 1]);
    const monitorGain = context.createGain();
    monitorGain.gain.value = this.settings.monitorGain;
    monitorClip.connect(monitorGain).connect(context.destination);

    this.graph = {
      destination, sum, master, drive, output, gains, panners, meters,
      micReverb, musicReverb,
      effects: {
        mic: { eq: micEq, compressor: micCompressor, gate: micGate, voiceHp, voiceLp },
        music: { eq: musicEq, compressor: musicCompressor, duck: musicDuck },
        tab: { eq: tabEq, compressor: tabCompressor },
      },
      monitorClip,
      monitorGain,
      monitorSource: null,
      monitorSources: { mic: micGate, music: musicDuck, master: output.node },
      outputTrack: destination.stream.getAudioTracks()[0] || null,
    };

    this.setDrive();
    this.applyMonitor();
    this.applyVoice();
    this.tickDynamics();
  }

  applyVoice() {
    const fx = this.graph?.effects?.mic;
    if (!fx) return;
    const on = Boolean(this.settings.micVoiceFilter);
    const t = this.context.currentTime;
    fx.voiceHp.frequency.setTargetAtTime(on ? 160 : 10, t, 0.02);
    fx.voiceLp.frequency.setTargetAtTime(on ? 4200 : 20000, t, 0.02);
    if (on && this.settings.micCompressor) {
      const c = fx.compressor.node;
      c.threshold.setTargetAtTime(-30, t, 0.02);
      c.knee.setTargetAtTime(6, t, 0.02);
      c.ratio.setTargetAtTime(20, t, 0.02);
      c.attack.setTargetAtTime(0.002, t, 0.02);
      c.release.setTargetAtTime(0.1, t, 0.02);
    }
  }

  setDrive() {
    if (!this.graph) return;
    if (this.settings.driveMode === 'off') {
      this.graph.drive.curve = null;
      return;
    }
    const curve = new Float32Array(8193);
    for (let index = 0; index < curve.length; index++) {
      const sample = 2 * index / (curve.length - 1) - 1;
      curve[index] = this.settings.driveMode === 'hard'
        ? Math.max(-1, Math.min(1, 4 * sample))
        : Math.tanh(3 * sample);
    }
    this.graph.drive.curve = curve;
  }

  applyMonitor() {
    if (!this.graph) return;
    const graph = this.graph;
    if (graph.monitorSource) {
      try { graph.monitorSource.disconnect(graph.monitorClip); } catch {}
      graph.monitorSource = null;
    }
    graph.monitorGain.gain.setTargetAtTime(this.settings.monitorGain, this.context.currentTime, 0.02);
    if (this.settings.monitorMode === 'off') return;
    const source = graph.monitorSources[this.settings.monitorMode];
    if (!source) return;
    source.connect(graph.monitorClip);
    graph.monitorSource = source;
  }

  setBusActive(name, active) {
    if (name === 'music' || name === 'tab') this.activity[name] = Boolean(active);
    this.stateListener?.();
  }
  setMusicActive(active) { this.setBusActive('music', active); }
  setTabActive(active) { this.setBusActive('tab', active); }

  async connectMusicElement(audio) {
    const graph = await this.ready();
    const source = this.context.createMediaElementSource(audio);
    source.connect(graph.gains.mp3.node);
    return source;
  }

  async connectTabStream(stream) {
    const graph = await this.ready();
    const source = this.context.createMediaStreamSource(stream);
    source.connect(graph.gains.tab.node);
    this.setTabActive(true);
    return source;
  }

  setMetering(active) {
    this.meteringRequested = active === true;
  }

  set(key, value) {
    if (!validSetting(key, value)) return;
    this.settings[key] = value;
    if (key === 'micPitch') {
      for (const session of this.sessions) session.pitch?.port.postMessage({ pitch: value });
    }
    if (!this.graph) {
      this.stateListener?.();
      return;
    }

    const graph = this.graph;
    const gainName = { micGain: 'mic', mp3Gain: 'mp3', tabGain: 'tab' }[key];
    if (gainName) graph.gains[gainName].set(value);
    if (key === 'micPan') graph.panners.mic.set(value);
    if (key === 'musicPan') graph.panners.mp3.set(value);
    if (key === 'tabPan') graph.panners.tab.set(value);
    if (key === 'micReverb') graph.micReverb.set(value);
    if (key === 'musicReverb') graph.musicReverb.set(value);
    if (key === 'micBass') graph.effects.mic.eq.setBass(value);
    if (key === 'micTreble') graph.effects.mic.eq.setTreble(value);
    if (key === 'musicBass') graph.effects.music.eq.setBass(value);
    if (key === 'musicTreble') graph.effects.music.eq.setTreble(value);
    if (key === 'tabBass') graph.effects.tab.eq.setBass(value);
    if (key === 'tabTreble') graph.effects.tab.eq.setTreble(value);
    if (key === 'micCompressor') graph.effects.mic.compressor.set(value);
    if (key === 'micCompressor' || key === 'micVoiceFilter') this.applyVoice();
    if (key === 'musicCompressor') graph.effects.music.compressor.set(value);
    if (key === 'tabCompressor') graph.effects.tab.compressor.set(value);
    if (key === 'masterGain') graph.output.setMaster(value);
    if (key === 'driveMode') this.setDrive();
    if (key === 'monitorMode' || key === 'monitorGain') this.applyMonitor();
    if (['micGate', 'micGateThreshold', 'musicDucking', 'musicDuckLevel'].includes(key)) this.tickDynamics();
    this.stateListener?.();
  }

  tickDynamics() {
    if (!this.graph) return;
    const graph = this.graph;
    let rms = -120;
    if (this.settings.micGate || this.settings.musicDucking) {
      try { rms = graph.meters.mic().rms; } catch {}
    }
    const gainDb = 20 * Math.log10(Math.max(this.settings.micGain, 1e-6));
    const rawRms = rms - gainDb;
    const now = this.context.currentTime;
    if (rawRms >= this.settings.micGateThreshold) this.lastTalk = now;
    const talking = now - (this.lastTalk ?? -10) < 0.35;
    const gateTarget = this.settings.micGate && !talking ? 0 : 1;
    const duckTarget = this.settings.musicDucking && talking ? this.settings.musicDuckLevel : 1;
    graph.effects.mic.gate.gain.setTargetAtTime(gateTarget, this.context.currentTime, gateTarget === 0 ? 0.04 : 0.004);
    graph.effects.music.duck.gain.setTargetAtTime(duckTarget, this.context.currentTime, 0.04);
  }

  levels() {
    if (!this.graph) return null;
    return Object.fromEntries(Object.entries(this.graph.meters).map(([name, read]) => [name, read()]));
  }

  diagnostics() {
    const track = this.graph?.outputTrack;
    return {
      contextState: this.context?.state || 'idle',
      sampleRate: this.context?.sampleRate || 0,
      sessions: this.sessions.size,
      active: this.active,
      outputTrack: track ? { readyState: track.readyState, enabled: track.enabled, muted: track.muted } : null,
      workletError: this.workletError,
      performanceMode: this.settings.performanceMode,
      reverbActive: { mic: this.settings.micReverb > 0, music: this.settings.musicReverb > 0 },
      backbone: '4.5.0-native-sum',
    };
  }
}

Object.assign(__exports, { SkyMixer });

},
"src/audio/gain.js": (__module, __exports, __require) => {
const gainSource = "class SkyGainProcessor extends AudioWorkletProcessor {\n  static get parameterDescriptors() {\n    return [\n      { name: 'decibels', defaultValue: 0, minValue: -120, maxValue: 1500, automationRate: 'k-rate' },\n      { name: 'muted', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },\n    ];\n  }\n\n  process(inputs, outputs, parameters) {\n    const gain = parameters.muted[0] >= 0.5 ? 0 : 10 ** (parameters.decibels[0] / 20);\n    const input = inputs[0];\n    for (let channel = 0; channel < outputs[0].length; channel++) {\n      const output = outputs[0][channel];\n      const source = input[channel] || input[0];\n      for (let index = 0; index < output.length; index++) {\n        const sample = source ? source[index] : 0;\n        const amplified = Number.isFinite(sample) ? sample * gain : 0;\n        output[index] = Number.isFinite(amplified)\n          ? Math.max(-1e20, Math.min(1e20, amplified))\n          : Math.sign(sample || 0) * 1e20;\n      }\n    }\n    return true;\n  }\n}\nregisterProcessor('sky-db-gain', SkyGainProcessor);\n\nclass SkyOutputProcessor extends AudioWorkletProcessor {\n  static get parameterDescriptors() {\n    return [\n      { name: 'masterDecibels', defaultValue: 0, minValue: -120, maxValue: 1500, automationRate: 'k-rate' },\n      { name: 'masterMuted', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },\n    ];\n  }\n\n  process(inputs, outputs, parameters) {\n    const gain = parameters.masterMuted[0] >= 0.5 ? 0 : 10 ** (parameters.masterDecibels[0] / 20);\n    const input = inputs[0];\n    for (let channel = 0; channel < outputs[0].length; channel++) {\n      const source = input[channel] || input[0];\n      const output = outputs[0][channel];\n      for (let index = 0; index < output.length; index++) {\n        const sample = source ? source[index] : 0;\n        if (!Number.isFinite(sample)) {\n          output[index] = 0;\n          continue;\n        }\n        const amplified = sample * gain;\n        output[index] = Number.isFinite(amplified)\n          ? Math.max(-1, Math.min(1, amplified))\n          : Math.sign(sample);\n      }\n    }\n    return true;\n  }\n}\nregisterProcessor('sky-output-clip', SkyOutputProcessor);\n";
const pitchSource = "class SkyPitchProcessor extends AudioWorkletProcessor {\n  constructor() {\n    super();\n    this._rate = 1.0;\n    this._bypass = true;\n    const BUF = 65536, DELAY = 8192, XF = 2048;\n    this._BUF = BUF; this._DELAY = DELAY; this._XF = XF;\n    this._buf = new Float32Array(BUF);\n    this._wPtr = 0; this._rPtr = 0;\n    this._init = false; this._xfCount = -1; this._xfOldR = 0;\n    this.port.onmessage = (e) => {\n      if (e.data.pitch !== undefined) {\n        this._rate = Math.pow(2, e.data.pitch / 12);\n        this._bypass = e.data.pitch === 0;\n        this._init = false;\n      }\n    };\n  }\n  process(inputs, outputs) {\n    const inp = inputs[0]?.[0], out = outputs[0]?.[0];\n    if (!inp || !out) return true;\n    if (this._bypass) { out.set(inp); return true; }\n    const { _BUF: BUF, _DELAY: DELAY, _XF: XF } = this;\n    const rate = this._rate, len = inp.length;\n    if (!this._init) {\n      this._rPtr = (this._wPtr - DELAY + BUF) % BUF;\n      this._init = true;\n    }\n    for (let i = 0; i < len; i++) {\n      this._buf[this._wPtr] = inp[i];\n      this._wPtr = (this._wPtr + 1) % BUF;\n    }\n    for (let i = 0; i < len; i++) {\n      const rI = ~~this._rPtr;\n      const dist = ((this._wPtr - rI) % BUF + BUF) % BUF;\n      if (this._xfCount < 0 && (dist < DELAY / 2 || dist > DELAY * 2)) {\n        this._xfOldR = this._rPtr;\n        this._rPtr = (this._wPtr - DELAY + BUF) % BUF;\n        this._xfCount = 0;\n      }\n      const idx = ~~this._rPtr % BUF, idx2 = (idx + 1) % BUF;\n      const frac = this._rPtr - ~~this._rPtr;\n      let sample = this._buf[idx] + frac * (this._buf[idx2] - this._buf[idx]);\n      if (this._xfCount >= 0 && this._xfCount < XF) {\n        const oI = ~~this._xfOldR % BUF, oI2 = (oI + 1) % BUF;\n        const oF = this._xfOldR - ~~this._xfOldR;\n        const old = this._buf[oI] + oF * (this._buf[oI2] - this._buf[oI]);\n        const t = this._xfCount / XF;\n        sample = old * (1 - t) + sample * t;\n        this._xfOldR += rate; this._xfCount++;\n      } else { this._xfCount = -1; }\n      this._rPtr += rate;\n      if (this._rPtr >= BUF) this._rPtr -= BUF;\n      if (this._rPtr < 0) this._rPtr += BUF;\n      if (this._xfOldR >= BUF) this._xfOldR -= BUF;\n      if (this._xfOldR < 0) this._xfOldR += BUF;\n      out[i] = sample;\n    }\n    return true;\n  }\n}\nregisterProcessor(\"sky-pitch-processor\", SkyPitchProcessor);\n";
const registrations = new WeakMap();

async function registerLocalSource(context, source) {
  const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function prepareGain(context) {
  if (!registrations.has(context)) {
    registrations.set(context, registerLocalSource(context, gainSource).catch(error => {
      registrations.delete(context);
      throw error;
    }));
  }
  return registrations.get(context);
}

const preparePitch = context => registerLocalSource(context, pitchSource);

const stereoOptions = {
  numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
  channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
};

function gainToDb(value) {
  if (value === 0) return -120;
  return Math.max(-120, Math.min(1500, 20 * Math.log10(value)));
}

function createGain(context, initialGain = 1) {
  const node = new AudioWorkletNode(context, 'sky-db-gain', stereoOptions);
  const decibels = node.parameters.get('decibels');
  const muted = node.parameters.get('muted');
  function set(value, smoothing = 0.01) {
    if (!Number.isFinite(value) || value < 0 || value > 1e75) return;
    const time = context.currentTime;
    const db = gainToDb(value);
    muted.setValueAtTime(value === 0 ? 1 : 0, time);
    decibels.cancelScheduledValues(time);
    if (smoothing) decibels.setTargetAtTime(db, time, smoothing);
    else decibels.setValueAtTime(db, time);
  }
  set(initialGain, 0);
  return { node, set };
}

function createOutput(context, initialMasterGain = 1) {
  const node = new AudioWorkletNode(context, 'sky-output-clip', stereoOptions);
  const masterDecibels = node.parameters.get('masterDecibels');
  const masterMuted = node.parameters.get('masterMuted');
  function setMaster(value, smoothing = 0.01) {
    if (!Number.isFinite(value) || value < 0 || value > 1e75) return;
    const time = context.currentTime;
    const db = gainToDb(value);
    masterMuted.setValueAtTime(value === 0 ? 1 : 0, time);
    masterDecibels.cancelScheduledValues(time);
    if (smoothing) masterDecibels.setTargetAtTime(db, time, smoothing);
    else masterDecibels.setValueAtTime(db, time);
  }
  setMaster(initialMasterGain, 0);
  return { node, setMaster };
}

Object.assign(__exports, { prepareGain, createGain, createOutput, preparePitch });

},
"src/audio/panner.js": (__module, __exports, __require) => {
function panLevels(value) {
  const pan = Math.max(-1, Math.min(1, value));

  return { left: Math.max(0, 1 - pan), right: Math.max(0, 1 + pan) };
}

function createPanner(context, value) {
  const input = context.createChannelSplitter(2);
  const output = context.createChannelMerger(2);
  const left = context.createGain();
  const right = context.createGain();
  input.connect(left, 0);
  input.connect(right, 1);
  left.connect(output, 0, 0);
  right.connect(output, 0, 1);
  function set(pan, smoothing = 0.01) {
    const levels = panLevels(pan);
    for (const [node, level] of [[left, levels.left], [right, levels.right]]) {
      if (smoothing) node.gain.setTargetAtTime(level, context.currentTime, smoothing);
      else node.gain.value = level;
    }
  }
  set(value, 0);
  return { input, output, set };
}

Object.assign(__exports, { panLevels, createPanner });

},
"src/audio/reverb.js": (__module, __exports, __require) => {
function createReverb(context, amount) {
  const input = context.createGain();
  const output = context.createGain();
  output.channelCount = 2;
  output.channelCountMode = 'explicit';
  const convolver = context.createConvolver();
  const dry = context.createGain();
  const wet = context.createGain();
  const length = Math.floor(2.5 * context.sampleRate);
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const samples = impulse.getChannelData(channel);
    for (let index = 0; index < length; index++) {
      samples[index] = (2 * Math.random() - 1) * (1 - index / length) ** 2.5;
    }
  }
  convolver.buffer = impulse;
  input.connect(dry).connect(output);
  input.connect(convolver).connect(wet).connect(output);
  function set(value) {
    dry.gain.setTargetAtTime(1 - 0.5 * value, context.currentTime, 0.02);
    wet.gain.setTargetAtTime(value, context.currentTime, 0.02);
  }
  dry.gain.value = 1 - 0.5 * amount;
  wet.gain.value = amount;
  return { input, output, set };
}

Object.assign(__exports, { createReverb });

},
"src/audio/meters.js": (__module, __exports, __require) => {
function createMeter(context, source) {
  const splitter = context.createChannelSplitter(2);
  source.connect(splitter);
  const channels = [0, 1].map(channel => {
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    splitter.connect(analyser, channel);
    return { analyser, samples: new Float32Array(analyser.fftSize) };
  });
  return () => {
    let peak = 0;
    let squared = 0;
    let count = 0;
    for (const { analyser, samples } of channels) {
      analyser.getFloatTimeDomainData(samples);
      for (const sample of samples) {
        peak = Math.max(peak, Math.abs(sample));
        squared += sample * sample;
      }
      count += samples.length;
    }
    return {
      peak: 20 * Math.log10(Math.max(peak, 1e-6)),
      rms: 20 * Math.log10(Math.max(Math.sqrt(squared / count), 1e-6)),
    };
  };
}

Object.assign(__exports, { createMeter });

},
"src/audio/effects.js": (__module, __exports, __require) => {
function createEq(context, bass = 0, treble = 0) {
  const low = context.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = 180;
  low.gain.value = bass;
  const high = context.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = 4200;
  high.gain.value = treble;
  low.connect(high);
  return {
    input: low,
    output: high,
    setBass(value) { low.gain.setTargetAtTime(value, context.currentTime, 0.02); },
    setTreble(value) { high.gain.setTargetAtTime(value, context.currentTime, 0.02); },
  };
}

function createCompressor(context, enabled = false) {
  const node = context.createDynamicsCompressor();
  function set(on) {
    const time = context.currentTime;
    node.threshold.setTargetAtTime(on ? -18 : 0, time, 0.02);
    node.knee.setTargetAtTime(on ? 12 : 0, time, 0.02);
    node.ratio.setTargetAtTime(on ? 6 : 1, time, 0.02);
    node.attack.setTargetAtTime(on ? 0.004 : 0.003, time, 0.02);
    node.release.setTargetAtTime(on ? 0.18 : 0.05, time, 0.02);
  }
  set(enabled);
  return { node, set };
}

Object.assign(__exports, { createEq, createCompressor });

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
"src/audio/music.js": (__module, __exports, __require) => {
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const URL_PROTOCOLS = new Set(['http:', 'https:']);

class SkyMusic {
  audio = null;
  source = null;
  objectUrl = '';
  playing = false;
  loaded = false;
  ready = false;
  buffering = false;
  name = '';
  kind = '';
  generation = 0;
  stalls = 0;

  constructor(mixer, notify) {
    this.mixer = mixer;
    this.notify = notify;
  }

  async loadFromInput(inputId) {
    const input = document.getElementById(inputId);
    const file = input?.files?.[0];
    if (!file) {
      this.notify('mp3Error', { error: 'No audio file selected' });
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      this.notify('mp3Error', { error: 'Audio file is too large. Limit: 64 MiB.' });
      return;
    }
    this.loadFile(file);
  }

  loadFile(file) {
    const url = URL.createObjectURL(file);
    this.loadSource({ url, name: file.name || 'audio', kind: 'file', objectUrl: url, size: file.size || 0 });
  }

  loadUrl(value) {
    let url;
    try { url = new URL(String(value || '').trim()); } catch {
      this.notify('mp3Error', { error: 'Enter a valid direct audio URL.' });
      return;
    }
    if (!URL_PROTOCOLS.has(url.protocol)) {
      this.notify('mp3Error', { error: 'Only http:// and https:// direct audio URLs are supported.' });
      return;
    }
    const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || url.hostname || 'remote audio');
    this.loadSource({ url: url.href, name, kind: 'url', objectUrl: '', size: 0 });
  }

  loadSource({ url, name, kind, objectUrl, size }) {
    this.release();
    const generation = ++this.generation;
    this.name = name;
    this.kind = kind;
    this.loaded = false;
    this.ready = false;
    this.playing = false;
    this.buffering = false;
    this.stalls = 0;
    this.objectUrl = objectUrl;
    this.notify('mp3Loading', { name, size, kind });

    const audio = new Audio();
    this.audio = audio;
    audio.preload = 'metadata';
    audio.playsInline = true;
    audio.loop = this.mixer.settings.musicLoop;
    if (kind === 'url') audio.crossOrigin = 'anonymous';
    audio.src = url;

    const valid = () => generation === this.generation && this.audio === audio;
    const state = extra => this.notify('mp3StateChanged', {
      playing: this.playing,
      loaded: this.loaded,
      ready: this.ready,
      buffering: this.buffering,
      ended: audio.ended,
      currentTime: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      stalls: this.stalls,
      ...extra,
    });

    audio.addEventListener('loadedmetadata', () => {
      if (!valid()) return;
      this.loaded = true;
      this.notify('mp3Loaded', {
        name: this.name,
        kind: this.kind,
        ready: this.ready,
        duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      });
    });
    audio.addEventListener('canplay', () => {
      if (!valid()) return;
      this.ready = true;
      this.buffering = false;
      state({ event: 'canplay' });
    });
    audio.addEventListener('playing', () => {
      if (!valid()) return;
      this.ready = true;
      this.buffering = false;
      this.playing = true;
      this.mixer.setMusicActive(true);
      state({ event: 'playing' });
    });
    audio.addEventListener('play', () => {
      if (!valid()) return;
      this.playing = true;
      this.mixer.setMusicActive(true);
      state({ event: 'play' });
    });
    audio.addEventListener('pause', () => {
      if (!valid() || audio.ended) return;
      this.playing = false;
      this.buffering = false;
      this.mixer.setMusicActive(false);
      state({ event: 'pause' });
    });
    audio.addEventListener('waiting', () => {
      if (!valid()) return;
      this.buffering = true;
      this.stalls++;
      state({ event: 'waiting' });
    });
    audio.addEventListener('stalled', () => {
      if (!valid()) return;
      this.buffering = true;
      this.stalls++;
      state({ event: 'stalled' });
    });
    audio.addEventListener('ended', () => {
      if (!valid()) return;
      this.playing = false;
      this.buffering = false;
      this.mixer.setMusicActive(false);
      state({ event: 'ended', ended: true });
    });
    audio.addEventListener('timeupdate', () => {
      if (!valid() || !this.playing) return;
      state({ event: 'timeupdate' });
    });
    audio.addEventListener('error', () => {
      if (!valid()) return;
      this.loaded = false;
      this.ready = false;
      this.playing = false;
      this.buffering = false;
      this.mixer.setMusicActive(false);
      const suffix = kind === 'url' ? ' The server may block cross-origin audio or the URL may not point directly to media.' : '';
      this.notify('mp3Error', { error: (audio.error?.message || 'Unsupported audio format') + suffix });
    });
    audio.load();
  }

  async ensureConnected() {
    if (!this.audio) return null;
    await this.mixer.ready();
    if (!this.source) this.source = await this.mixer.connectMusicElement(this.audio);
    return this.source;
  }

  async play() {
    if (!this.audio || !this.loaded || this.playing) return;
    try {
      await this.ensureConnected();
      await this.mixer.resume();
      await this.audio.play();
    } catch (error) {
      this.mixer.setMusicActive(false);
      this.notify('mp3Error', { error: error?.message || 'Could not start audio' });
    }
  }

  pause() {
    if (!this.audio || !this.playing) return;
    this.audio.pause();
  }

  stop() {
    if (!this.audio) return;
    this.audio.pause();
    try { this.audio.currentTime = 0; } catch {}
    this.playing = false;
    this.buffering = false;
    this.mixer.setMusicActive(false);
    this.notify('mp3StateChanged', { playing: false, loaded: this.loaded, ready: this.ready, buffering: false, ended: true, currentTime: 0, duration: this.audio.duration || 0, stalls: this.stalls });
  }

  seek(seconds) {
    if (!this.audio || !this.loaded || !Number.isFinite(seconds)) return;
    const max = Number.isFinite(this.audio.duration) ? this.audio.duration : seconds;
    try { this.audio.currentTime = Math.max(0, Math.min(max, seconds)); } catch {}
  }

  applySetting(key, value) {
    if (key === 'musicLoop' && this.audio) this.audio.loop = value === true;
  }

  release() {
    this.playing = false;
    this.loaded = false;
    this.ready = false;
    this.buffering = false;
    this.mixer.setMusicActive(false);
    if (this.audio) {
      try { this.audio.pause(); } catch {}
      this.audio.removeAttribute('src');
      try { this.audio.load(); } catch {}
    }
    try { this.source?.disconnect(); } catch {}
    this.source = null;
    this.audio = null;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = '';
    this.kind = '';
  }

  diagnostics() {
    return {
      loaded: this.loaded,
      ready: this.ready,
      playing: this.playing,
      buffering: this.buffering,
      kind: this.kind,
      stalls: this.stalls,
      currentTime: Number.isFinite(this.audio?.currentTime) ? this.audio.currentTime : 0,
      duration: Number.isFinite(this.audio?.duration) ? this.audio.duration : 0,
    };
  }
}

Object.assign(__exports, { SkyMusic });

},
"src/audio/tab-capture.js": (__module, __exports, __require) => {
class SkyTabCapture {
  stream = null;
  source = null;
  pending = false;
  capturing = false;
  error = '';
  generation = 0;

  constructor(mixer, notify) {
    this.mixer = mixer;
    this.notify = notify;
  }

  status() {
    this.notify('tabCaptureChanged', {
      capturing: this.capturing,
      pending: this.pending,
      error: this.error,
      supported: typeof navigator.mediaDevices?.getDisplayMedia === 'function',
    });
  }

  stop() {
    this.generation++;
    this.stream?.getTracks().forEach(track => track.stop());
    try { this.source?.disconnect(); } catch {}
    this.mixer.setTabActive(false);
    this.stream = null;
    this.source = null;
    this.pending = false;
    this.capturing = false;
  }

  async start() {
    if (this.pending || this.capturing) return;
    this.error = '';
    if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      this.error = 'Tab audio capture is unavailable in this browser. Use an audio file instead.';
      this.status();
      return;
    }
    const generation = ++this.generation;
    this.pending = true;
    this.status();
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      if (generation !== this.generation) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
        throw new Error('No tab audio was shared. Choose a browser tab and enable Share audio, or use an audio file.');
      }
      this.stream = stream;
      stream.getVideoTracks().forEach(track => track.stop());
      this.source = await this.mixer.connectTabStream(stream);
      if (generation !== this.generation) {
        stream.getTracks().forEach(track => track.stop());
        try { this.source?.disconnect(); } catch {}
        this.mixer.setTabActive(false);
        return;
      }
      this.capturing = true;
      this.pending = false;
      stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
        if (generation === this.generation) {
          this.stop();
          this.status();
        }
      }, { once: true }));
      this.status();
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      if (generation !== this.generation) return;
      this.stop();
      this.error = error.name === 'NotAllowedError'
        ? 'Capture cancelled or denied. Tap Capture Tab to try again.'
        : error.message;
      this.status();
    }
  }
}

Object.assign(__exports, { SkyTabCapture });

},
"src/discord/get-user-media-hook.js": (__module, __exports, __require) => {
const { createPitch } = __require("src/audio/pitch.js");
function installGetUserMediaHook(mixer, status, notify) {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  const original = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async function getUserMedia(constraints) {
    const audioRequested = Boolean(constraints?.audio);
    let requested = constraints;
    if (audioRequested && mixer.settings.rawMic) {
      requested = { ...constraints, audio: {
        ...(typeof constraints.audio === 'object' ? constraints.audio : {}),
        autoGainControl: false, noiseSuppression: false, echoCancellation: false,
      } };
    }
    const originalStream = await original(requested);
    if (!audioRequested || !originalStream.getAudioTracks().length) return originalStream;
    let graph;
    try { graph = await mixer.ready(); } catch (error) {
      notify('audioError', { error: 'Gain unavailable: ' + error.message });
      return originalStream;
    }
    const source = mixer.context.createMediaStreamSource(originalStream);
    let pitch = null;
    try {
      pitch = await createPitch(mixer.context, mixer.settings.micPitch);
      source.connect(pitch).connect(graph.gains.mic.node);
    } catch (error) {
      notify('audioError', { error: 'Pitch unavailable; gain and mixing remain active: ' + error.message });
      source.connect(graph.gains.mic.node);
    }

    const processed = graph.destination.stream.clone();
    originalStream.getVideoTracks().forEach(track => processed.addTrack(track));
    const track = processed.getAudioTracks()[0];
    track.contentHint = 'music';
    const session = { source, pitch };
    mixer.sessions.add(session);
    const stop = track.stop.bind(track);
    function release() {
      if (!mixer.sessions.delete(session)) return;
      source.disconnect();
      pitch?.disconnect();
      pitch?.port.close();
      originalStream.getAudioTracks().forEach(input => input.stop());
      stop();
      status();
    }
    track.stop = release;
    track.addEventListener('ended', release, { once: true });
    originalStream.getAudioTracks().forEach(input => input.addEventListener('ended', release, { once: true }));
    if (originalStream.getAudioTracks().every(input => input.readyState === 'ended')) release();
    status();
    return processed;
  };
}

Object.assign(__exports, { installGetUserMediaHook });

},
"src/audio/pitch.js": (__module, __exports, __require) => {
const { preparePitch } = __require("src/audio/gain.js");
const registrations = new WeakMap();

async function createPitch(context, semitones) {
  if (!registrations.has(context)) {
    registrations.set(context, preparePitch(context).catch(error => {
      registrations.delete(context);
      throw error;
    }));
  }
  await registrations.get(context);
  const node = new AudioWorkletNode(context, 'sky-pitch-processor', {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
  });
  node.port.postMessage({ pitch: semitones });
  return node;
}

Object.assign(__exports, { createPitch });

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
__require("src/content/main-world.js");
})();
