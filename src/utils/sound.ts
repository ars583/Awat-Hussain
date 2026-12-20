let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playTone(
  enabled: boolean,
  type: 'toggle_on' | 'toggle_off' | 'warn' | 'tick' | 'success' | 'locked'
): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  const beep = (freq: number, startOffset: number, duration: number, gainPeak = 0.05, wave: OscillatorType = 'sine') => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now + startOffset);
    gain.gain.setValueAtTime(0.0001, now + startOffset);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + startOffset);
    osc.stop(now + startOffset + duration + 0.02);
  };

  switch (type) {
    case 'toggle_on':
      beep(520, 0, 0.06, 0.04, 'triangle');
      beep(780, 0.045, 0.08, 0.04, 'triangle');
      break;
    case 'toggle_off':
      beep(460, 0, 0.06, 0.035, 'triangle');
      beep(320, 0.045, 0.07, 0.03, 'triangle');
      break;
    case 'warn':
      beep(340, 0, 0.08, 0.03, 'sine');
      break;
    case 'tick':
      beep(680, 0, 0.045, 0.025, 'sine');
      break;
    case 'success':
      beep(523.25, 0, 0.09, 0.045, 'triangle');
      beep(659.25, 0.07, 0.09, 0.045, 'triangle');
      beep(783.99, 0.14, 0.18, 0.05, 'triangle');
      break;
    case 'locked':
      beep(210, 0, 0.07, 0.025, 'square');
      break;
  }
}
