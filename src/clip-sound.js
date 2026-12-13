// Original arcade announcer: pitch, loudness and three vocal resonances for
// "¡Goooool del Lobo!". Render once, without a speech service or voice sample.
const rate = 16000;
let samples;
export function goalCall() {
  if (samples) return samples;
  const O = [535, 890, 2480], L = [360, 1180, 2800], E = [510, 1860, 2480];
  const stops = [
    [0, 145, 0, L], [45, 145, 0, L], [62, 155, .65, [340, 1420, 2200]],
    [125, 209, 1, O], [255, 244, 1, O], [550, 223, .93, O], [910, 238, 1, O],
    [1220, 198, .95, O], [1290, 174, .63, L], [1360, 156, .1, L],
    [1415, 153, 0, L], [1424, 173, .52, [370, 1680, 3000]], [1443, 184, .88, E],
    [1545, 189, .8, E], [1570, 180, .53, L], [1665, 198, .48, L],
    [1710, 232, 1, O], [1835, 212, .96, O], [1885, 184, .12, [250, 780, 2240]],
    [1935, 186, .17, [250, 780, 2240]], [1975, 196, .87, O],
    [2110, 147, .77, O], [2220, 112, 0, O]
  ];
  samples = new Float32Array(stops.at(-1)[0] * rate / 1000);
  const filters = [70, 90, 150].map(bw => ({ r: Math.exp(-Math.PI * bw / rate), a: 0, b: 0 }));
  let phase = 0, peak = 0, step = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i * 1000 / rate;
    if (t >= stops[step + 1][0]) step++;
    const [start, pitch, level, formants] = stops[step];
    const [end, high, loud, target] = stops[step + 1];
    const u = (t - start) / (end - start);
    phase += (pitch + (high - pitch) * u + 3 * Math.sin(t * .034)) / rate;
    const pulse = phase >= 1 ? 1 : 0;
    phase -= pulse;
    let voice = 0;
    for (let j = 0; j < filters.length; j++) {
      const f = filters[j];
      const angle = 2 * Math.PI * (formants[j] + u * (target[j] - formants[j])) / rate;
      const sample = pulse * Math.sin(angle) + 2 * f.r * Math.cos(angle) * f.a - f.r * f.r * f.b;
      f.b = f.a;
      f.a = sample;
      voice += sample * [1, .58, .23][j];
    }
    samples[i] = voice * (level + u * (loud - level));
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  for (let i = 0; i < samples.length; i++) samples[i] *= .82 / peak;
  return samples;
}

// Tap only the existing stadium bus, never the microphone or background music.
export function addStadiumSound(audio, stream) {
  const ctx = audio?.ctx;
  if (!audio?.enabled || !audio.stadiumBus || ctx?.state !== 'running') return;
  let output, voice, volume;
  try {
    output = ctx.createMediaStreamDestination();
    audio.stadiumBus.connect(output);
    stream.addTrack(output.stream.getAudioTracks()[0]);
  } catch {
    if (output) {
      try { audio.stadiumBus.disconnect(output); } catch {}
      output.stream.getTracks().forEach(t => t.stop());
    }
    return;
  }
  return {
    call(recording, pace = 1) {
      if (!audio.enabled || !audio.volumes.sfx) return;
      try {
        let buffer = recording;
        if (!buffer) {
          const data = goalCall();
          buffer = ctx.createBuffer(1, data.length, rate);
          buffer.getChannelData(0).set(data);
        }
        volume = ctx.createGain();
        volume.gain.value = audio.volumes.sfx;
        volume.connect(output);
        voice = ctx.createBufferSource();
        voice.buffer = buffer;
        if (!recording && pace !== 1) voice.playbackRate.value = pace;
        voice.connect(volume);
        voice.start();
      } catch { /* Keep the crowd track if synthesis is unavailable. */ }
    },
    close() {
      try { audio.stadiumBus.disconnect(output); } catch {}
      try { voice?.stop(); } catch { /* A failed source may never have started. */ }
      voice?.disconnect();
      volume?.disconnect();
    }
  };
}
