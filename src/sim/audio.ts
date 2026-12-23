import type { AircraftSpec, FlightState } from './types';

/**
 * Procedural Web Audio synthesizer for aviation audio:
 * - Piston propeller hum / jet turbine whine scaled by throttle
 * - Airflow wind rush scaled by airspeed
 * - Stall warning tone & terrain pull-up beep
 * Zero external audio files required.
 */
export class FlightAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private warnOsc: OscillatorNode | null = null;
  private warnGain: GainNode | null = null;
  private muted = false;
  private initialized = false;
  private lastBeepPhase = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.28, this.ctx.currentTime, 0.05);
    }
  }

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.28;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine harmonic oscillators
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 340;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 65;
      osc.connect(engineFilter);
      osc.start();

      const subOsc = ctx.createOscillator();
      subOsc.type = 'triangle';
      subOsc.frequency.value = 32.5;
      subOsc.connect(engineFilter);
      subOsc.start();

      this.engineOsc = osc;
      this.engineSubOsc = subOsc;
      this.engineGain = engineGain;

      // Filtered white noise for airflow wind rush
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }

      const whiteNoise = ctx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;
      whiteNoise.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 450;
      windFilter.Q.value = 0.85;

      const windGain = ctx.createGain();
      windGain.gain.value = 0;

      whiteNoise.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      whiteNoise.start();

      this.windFilter = windFilter;
      this.windGain = windGain;

      // Warning buzzer for stall / terrain GPWS
      const warnOsc = ctx.createOscillator();
      warnOsc.type = 'square';
      warnOsc.frequency.value = 520;
      const warnGain = ctx.createGain();
      warnGain.gain.value = 0;
      warnOsc.connect(warnGain);
      warnGain.connect(master);
      warnOsc.start();

      this.warnOsc = warnOsc;
      this.warnGain = warnGain;

      this.initialized = true;
    } catch {
      // Audio unavailable (autoplay policy / headless browser)
    }
  }

  public update(state: FlightState, spec: AircraftSpec): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    if (this.muted || state.crashed) {
      this.engineGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.windGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.warnGain?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      return;
    }

    const now = this.ctx.currentTime;
    const t = state.throttle;
    const speedNorm = Math.min(state.airspeedMs / spec.maxSpeedMs, 1.2);

    if (spec.engineType === 'jet') {
      const freq = 140 + t * 260 + speedNorm * 95;
      this.engineOsc?.frequency.setTargetAtTime(freq, now, 0.08);
      this.engineSubOsc?.frequency.setTargetAtTime(freq * 0.25, now, 0.08);
      this.engineGain?.gain.setTargetAtTime(0.08 + t * 0.22, now, 0.08);
    } else if (spec.engineType === 'aerobatic') {
      const freq = 58 + t * 110 + speedNorm * 18;
      this.engineOsc?.frequency.setTargetAtTime(freq, now, 0.06);
      this.engineSubOsc?.frequency.setTargetAtTime(freq * 0.5, now, 0.06);
      this.engineGain?.gain.setTargetAtTime(0.11 + t * 0.22, now, 0.06);
    } else {
      const freq = 46 + t * 76 + speedNorm * 14;
      this.engineOsc?.frequency.setTargetAtTime(freq, now, 0.07);
      this.engineSubOsc?.frequency.setTargetAtTime(freq * 0.5, now, 0.07);
      this.engineGain?.gain.setTargetAtTime(0.1 + t * 0.18, now, 0.07);
    }

    this.windFilter?.frequency.setTargetAtTime(280 + speedNorm * 1450, now, 0.1);
    this.windGain?.gain.setTargetAtTime(0.03 + speedNorm * 0.22, now, 0.1);

    // Warning horn logic
    if (state.isStalling) {
      this.warnOsc?.frequency.setTargetAtTime(440, now, 0.02);
      this.warnGain?.gain.setTargetAtTime(0.075, now, 0.02);
    } else if (state.terrainWarning) {
      const phase = Math.floor(state.elapsedSimTime * 4) % 2;
      if (phase !== this.lastBeepPhase) {
        this.lastBeepPhase = phase;
        this.warnOsc?.frequency.setTargetAtTime(phase ? 880 : 660, now, 0.015);
      }
      this.warnGain?.gain.setTargetAtTime(phase ? 0.06 : 0.0, now, 0.02);
    } else {
      this.warnGain?.gain.setTargetAtTime(0, now, 0.04);
    }
  }

  public dispose(): void {
    try {
      this.engineOsc?.stop();
      this.engineSubOsc?.stop();
      this.warnOsc?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore already-stopped nodes
    }
    this.initialized = false;
  }
}
