class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    delaySec = 0,
    peakGain = 0.12
  ): void {
    const ctx = this.getContext();
    if (!ctx) return;

    const start = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + durationSec + 0.02);
  }

  playSuccess(): void {
    this.playTone(523.25, 0.14, 'triangle', 0, 0.13);
    this.playTone(659.25, 0.14, 'triangle', 0.07, 0.13);
    this.playTone(783.99, 0.24, 'sine', 0.14, 0.15);
  }

  playError(): void {
    this.playTone(220, 0.14, 'sine', 0, 0.1);
    this.playTone(174.61, 0.2, 'sine', 0.09, 0.09);
  }

  playHint(): void {
    this.playTone(880, 0.14, 'sine', 0, 0.08);
    this.playTone(1046.5, 0.18, 'sine', 0.07, 0.08);
  }

  playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((note, index) => {
      this.playTone(note, 0.22, 'triangle', index * 0.09, 0.14);
    });
  }

  playCashout(): void {
    this.playTone(987.77, 0.1, 'sine', 0, 0.12);
    this.playTone(1318.51, 0.28, 'triangle', 0.08, 0.14);
    this.playTone(1567.98, 0.34, 'sine', 0.16, 0.12);
  }
}

export const soundEngine = new SoundEngine();

/**
 * Lit à voix haute la suite phonétique en français via Web Speech API
 * pour aider le joueur à entendre la prononciation d'un seul coup.
 */
export function speakPhoneticText(text: string): boolean {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return false;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'fr-FR';
  utterance.rate = 0.92;
  utterance.pitch = 1.02;
  window.speechSynthesis.speak(utterance);
  return true;
}
