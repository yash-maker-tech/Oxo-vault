// Synthesizes cooling fan hum and max-speed jet turbine sound via Web Audio API.
class OxoVaultAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.fanGain = null;
    this.fanFilter = null;
    this.jetGain = null;
    this.jetFilter = null;
    this.jetOsc = null;
    this.initialized = false;
  }

  init() {
    if (this.initialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0;
    this.masterGain.connect(this.ctx.destination);

    // 2-second looping pink-ish noise buffer for airflow
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.12;
    }

    // Layer 1: Standard fan sound
    const fanSource = this.ctx.createBufferSource();
    fanSource.buffer = noiseBuffer;
    fanSource.loop = true;

    this.fanFilter = this.ctx.createBiquadFilter();
    this.fanFilter.type = "lowpass";
    this.fanFilter.frequency.value = 340;

    this.fanGain = this.ctx.createGain();
    this.fanGain.gain.value = 0.35;

    fanSource.connect(this.fanFilter);
    this.fanFilter.connect(this.fanGain);
    this.fanGain.connect(this.masterGain);
    fanSource.start();

    // Layer 2: Jet-like turbine sound at max fan speed
    const jetSource = this.ctx.createBufferSource();
    jetSource.buffer = noiseBuffer;
    jetSource.loop = true;

    this.jetFilter = this.ctx.createBiquadFilter();
    this.jetFilter.type = "bandpass";
    this.jetFilter.frequency.value = 1100;
    this.jetFilter.Q.value = 1.4;

    this.jetOsc = this.ctx.createOscillator();
    this.jetOsc.type = "sawtooth";
    this.jetOsc.frequency.value = 260;

    const oscGain = this.ctx.createGain();
    oscGain.gain.value = 0.06;

    this.jetGain = this.ctx.createGain();
    this.jetGain.gain.value = 0;

    jetSource.connect(this.jetFilter);
    this.jetFilter.connect(this.jetGain);
    this.jetOsc.connect(oscGain);
    oscGain.connect(this.jetGain);
    this.jetGain.connect(this.masterGain);

    jetSource.start();
    this.jetOsc.start();
    this.initialized = true;
  }

  update(isOn, avgFanPct, anyMaxFan) {
    if (!this.initialized || !this.ctx) return;
    if (this.ctx.state === "suspended" && isOn) {
      this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    const norm = Math.max(0, Math.min(1, avgFanPct / 100));

    if (!isOn) {
      this.masterGain.gain.setTargetAtTime(0, now, 0.15);
      return;
    }

    this.masterGain.gain.setTargetAtTime(0.55, now, 0.15);
    this.fanFilter.frequency.setTargetAtTime(220 + norm * 480, now, 0.12);
    this.fanGain.gain.setTargetAtTime(0.18 + norm * 0.35, now, 0.12);

    // Engage jet-like sound when fan speed is pushed to max (100% or >=95% avg)
    const jetAmount = anyMaxFan && norm >= 0.95 ? 0.55 : Math.max(0, (norm - 0.85) * 2.5);
    this.jetGain.gain.setTargetAtTime(jetAmount, now, 0.18);
    this.jetFilter.frequency.setTargetAtTime(900 + norm * 1100, now, 0.18);
    this.jetOsc.frequency.setTargetAtTime(210 + norm * 240, now, 0.18);
  }
}
