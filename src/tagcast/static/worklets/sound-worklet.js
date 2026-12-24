"use strict";

// The audio thread of Tagcast's optional sound processing (sound-processing.js). The browser loads
// this file as an AudioWorklet module; it is not part of index.html and shares no page globals.
//
// Each block: gain (equalizer preamp and ReplayGain), then the equalizer's biquads in double
// precision (Direct Form I, coefficients from the main thread), then a lookahead peak limiter.
// With no gain, no bands and the limiter off, samples pass through exactly, only delayed by the
// limiter's constant lookahead, so turning processing off never shifts timing or adds clicks.
//
// Messages in:  {type: "chain", gain, coefs (Float64Array, 5 per band: b0 b1 b2 a1 a2), limit}
// Messages out: {type: "limited"} while the limiter reduces peaks, at most every 250 ms.

const SOUND_WORKLET_CHANNELS = 2;
// Samples a new filter chain takes to fade in while the previous one fades out.
const SOUND_WORKLET_FADE = 512;

function soundWorkletChain(gain, coefs) {
  const bands = coefs.length / 5;
  return {gain, target: gain, step: 0, coefs, bands, state: new Float64Array(4 * bands * SOUND_WORKLET_CHANNELS)};
}

function soundWorkletSameCoefs(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// One sample through a chain: x[n-1], x[n-2], y[n-1], y[n-2] per band and channel.
function soundWorkletRun(chain, channel, sample) {
  const c = chain.coefs, s = chain.state;
  let value = sample * chain.gain;
  for (let band = 0; band < chain.bands; band++) {
    const k = band * 5, o = (channel * chain.bands + band) * 4;
    let y = c[k] * value + c[k + 1] * s[o] + c[k + 2] * s[o + 1] - c[k + 3] * s[o + 2] - c[k + 4] * s[o + 3];
    // Flush denormal tails after a song ends; they would slow the loop down.
    if (y < 1e-30 && y > -1e-30) y = 0;
    s[o + 1] = s[o]; s[o] = value;
    s[o + 3] = s[o + 2]; s[o + 2] = y;
    value = y;
  }
  return value;
}

// Advance a chain's gain one sample towards its target (a ReplayGain change between tracks).
function soundWorkletGainStep(chain) {
  if (chain.gain === chain.target) return;
  chain.gain += chain.step;
  if ((chain.step > 0 && chain.gain >= chain.target) || (chain.step < 0 && chain.gain <= chain.target)) chain.gain = chain.target;
}

// A lookahead peak limiter linked across channels. Each frame's needed gain (threshold over its
// peak) goes through a minimum over the lookahead window of L frames, a release, then a moving
// average over the same window. The sound is delayed by L - 1 frames: every gain in the average
// then comes from a window that contains the delayed frame, so the average never exceeds that
// frame's need. The gain is already down when a peak arrives, never steps, and the output never
// passes the threshold. At unity it returns exactly the delayed samples.
class SoundLimiter {
  constructor(rate, channels = SOUND_WORKLET_CHANNELS, threshold = Math.pow(10, -0.3 / 20)) {
    const length = Math.max(2, Math.round(0.0015 * rate));
    this.length = length; this.channels = channels; this.threshold = threshold; this.enabled = false;
    this.release = Math.exp(-1 / (0.06 * rate));
    this.delay = Array.from({length: channels}, () => new Float64Array(length - 1));
    this.needed = new Float64Array(length).fill(1);
    this.smoothed = new Float64Array(length).fill(1);
    this.position = 0; this.delayPosition = 0; this.sum = length; this.below = 0; this.gain = 1; this.reduced = false;
  }

  // Processes one frame in place: frame[c] holds the input and receives the delayed output.
  frame(frame) {
    const p = this.position, length = this.length;
    let peak = 0;
    for (let c = 0; c < this.channels; c++) { const v = Math.abs(frame[c]); if (v > peak) peak = v; }
    this.needed[p] = this.enabled && peak > this.threshold ? this.threshold / peak : 1;
    let minimum = 1;
    for (let i = 0; i < length; i++) if (this.needed[i] < minimum) minimum = this.needed[i];
    // Attack at once to the window's minimum, recover smoothly, and land exactly on unity.
    if (minimum <= this.gain) this.gain = minimum;
    else {
      this.gain = minimum - (minimum - this.gain) * this.release;
      if (minimum === 1 && 1 - this.gain < 1e-6) this.gain = 1;
    }
    const old = this.smoothed[p];
    if (old < 1) this.below -= 1;
    this.smoothed[p] = this.gain;
    if (this.gain < 1) this.below += 1;
    this.sum += this.gain - old;
    if (this.below === 0) this.sum = length; // Exact unity again, without rounding drift.
    const applied = this.below === 0 ? 1 : this.sum / length;
    this.reduced = applied < 0.999;
    const d = this.delayPosition;
    for (let c = 0; c < this.channels; c++) {
      const delayed = this.delay[c][d];
      this.delay[c][d] = frame[c];
      frame[c] = applied === 1 ? delayed : delayed * applied;
    }
    this.position = p + 1 === length ? 0 : p + 1;
    this.delayPosition = d + 2 === length ? 0 : d + 1;
  }
}

class TagcastSoundProcessor extends (typeof AudioWorkletProcessor === "function" ? AudioWorkletProcessor : class {}) {
  constructor() {
    super();
    const rate = typeof sampleRate === "number" ? sampleRate : 48000;
    this.chain = soundWorkletChain(1, new Float64Array(0));
    this.previous = null; this.fade = 0;
    this.limiter = new SoundLimiter(rate);
    this.frameValues = new Float64Array(SOUND_WORKLET_CHANNELS);
    this.reportedAt = -Infinity; this.rate = rate; this.clock = 0;
    if (this.port) this.port.onmessage = event => this.message(event.data);
  }

  message(data) {
    if (!data || data.type !== "chain") return;
    const gain = Number.isFinite(data.gain) && data.gain >= 0 ? data.gain : 1;
    const coefs = data.coefs instanceof Float64Array && data.coefs.length % 5 === 0 ? data.coefs : new Float64Array(0);
    this.limiter.enabled = data.limit === true;
    if (soundWorkletSameCoefs(coefs, this.chain.coefs)) {
      // Only the level changed: keep the filter state and ramp the gain, without a crossfade.
      this.chain.target = gain;
      this.chain.step = (gain - this.chain.gain) / SOUND_WORKLET_FADE;
      if (this.chain.step === 0) this.chain.gain = gain;
      return;
    }
    // A new chain (a preset, a band change, the equalizer turned on or off) fades in over
    // the old one, so nothing clicks. A chain still fading out is simply replaced.
    this.previous = this.chain;
    this.chain = soundWorkletChain(gain, coefs);
    this.fade = SOUND_WORKLET_FADE;
  }

  process(inputs, outputs) {
    const input = inputs[0] || [], output = outputs[0] || [];
    const frames = output[0] ? output[0].length : 0;
    const left = input[0], right = input[1] || input[0];
    const values = this.frameValues, chain = this.chain;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < SOUND_WORKLET_CHANNELS; c++) {
        const source = c === 0 ? left : right;
        const sample = source ? source[i] : 0;
        let value = soundWorkletRun(chain, c, sample);
        if (this.fade > 0) {
          const weight = this.fade / SOUND_WORKLET_FADE;
          value = value * (1 - weight) + soundWorkletRun(this.previous, c, sample) * weight;
        }
        values[c] = value;
      }
      soundWorkletGainStep(chain);
      if (this.fade > 0 && --this.fade === 0) this.previous = null;
      this.limiter.frame(values);
      for (let c = 0; c < output.length; c++) output[c][i] = values[Math.min(c, SOUND_WORKLET_CHANNELS - 1)];
      if (this.limiter.reduced && this.clock + i - this.reportedAt > this.rate / 4) {
        this.reportedAt = this.clock + i;
        if (this.port) this.port.postMessage({type: "limited"});
      }
    }
    this.clock += frames;
    return true;
  }
}

if (typeof registerProcessor === "function") registerProcessor("tagcast-sound", TagcastSoundProcessor);
if (typeof module === "object" && module.exports) module.exports = {SoundLimiter, TagcastSoundProcessor, soundWorkletChain, soundWorkletRun};
