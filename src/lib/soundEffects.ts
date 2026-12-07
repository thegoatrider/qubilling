let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function scheduleKotChime(ctx: AudioContext): void {
  const now = ctx.currentTime;
  const notes = [
    { freq: 880, start: 0, duration: 0.09 },       // A5
    { freq: 1318.51, start: 0.095, duration: 0.16 }, // E6
  ];

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(note.freq, now + note.start);

    gain.gain.setValueAtTime(0.0001, now + note.start);
    gain.gain.exponentialRampToValueAtTime(0.22, now + note.start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + note.start);
    osc.stop(now + note.start + note.duration + 0.01);
  }
}

/**
 * Plays a crisp, pleasant dual-tone chime via Web Audio API when a KOT is sent to print.
 * Requires no external audio files and works offline in PWA mode.
 */
export function playKotPrintSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => scheduleKotChime(ctx))
        .catch(() => {});
      return;
    }

    scheduleKotChime(ctx);
  } catch {
    // Ignore audio context errors in restricted environments
  }
}
