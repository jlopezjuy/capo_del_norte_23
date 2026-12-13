// Each line is a suggested script, not a bundled performance.
export const calls = {
  normal: { name: 'Gol · voz base', title: '¡GOOOL!', line: '¡Gooool! ¡Aúlla el Lobo en Jujuy!', pace: 1 },
  distance: { name: 'Más de 25 metros', title: '¡DE LEJOS!', line: '¡Desde los cerros… directo a la red!', pace: .93 },
  air: { name: 'Definición aérea', title: '¡POR EL AIRE!', line: '¡Voló el Lobo! ¡Gol en las alturas!', pace: 1.07 },
  post: { name: 'Palo o travesaño', title: '¡PALO Y GOL!', line: '¡Palo… y adentro! ¡Tembló Jujuy!', pace: 1.13 },
  late: { name: 'Empate o ventaja desde el 85′', title: '¡SOBRE LA HORA!', line: '¡Cuando quedaba un suspiro… gooool!', pace: .87 }
};

export function shotAtKick(ms, isShot) {
  if (!isShot || ms.lastTouchTeam !== 'home') return null;
  const { x, y, z } = ms.ball;
  return { player: ms.lastTouchPlayerId, distance: Math.hypot(x, z + 52.5), air: y >= .95, post: false };
}

export function selectCall(ms, shot) {
  const margin = ms.scoreHome - ms.scoreAway;
  if ((margin === 0 || margin === 1) && ms.getDisplayClock?.().mins >= 85) return 'late';
  if (!shot || ms.lastTouchTeam !== 'home' || ms.lastTouchPlayerId !== shot.player) return 'normal';
  if (shot.post) return 'post';
  if (shot.air) return 'air';
  return shot.distance > 25 ? 'distance' : 'normal';
}

// Session-only: no file names, uploads, persistence or microphone access.
export function createVoiceBank() {
  const takes = new Map();
  const pending = new Map();
  return {
    get: key => takes.get(key) ?? takes.get('normal'),
    has: key => takes.has(key),
    remove(key) { pending.delete(key); takes.delete(key); },
    clear() { pending.clear(); takes.clear(); },
    async load(key, file, ctx) {
      const request = Symbol();
      pending.set(key, request);
      if (!Object.hasOwn(calls, key) || !file.size || file.size > 2_000_000) throw Error('size');
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      if (pending.get(key) !== request) return;
      if (buffer.duration < .25 || buffer.duration > 3 || buffer.numberOfChannels > 2) throw Error('duration');
      let audible = false;
      for (let i = 0; i < buffer.numberOfChannels; i++) {
        if (buffer.getChannelData(i).some(sample => Math.abs(sample) > .005)) audible = true;
      }
      if (!audible) throw Error('silence');
      takes.set(key, buffer);
    }
  };
}

export function setupVoiceBank(audio, bank, toggle) {
  const root = document.getElementById('clip-calls');
  if (!root) return;
  const select = root.querySelector('select');
  const file = root.querySelector('input');
  const preview = root.querySelector('[data-preview]');
  const remove = root.querySelector('[data-remove]');
  const status = root.querySelector('[role="status"]');
  let playing;
  for (const [key, call] of Object.entries(calls)) select.add(new Option(call.name, key));

  function stop() {
    playing?.stop();
    playing?.disconnect();
    playing = null;
  }
  function refresh() {
    stop();
    const key = select.value;
    root.querySelector('blockquote').textContent = '«' + calls[key].line + '»';
    status.textContent = bank.has(key) ? 'Toma propia lista' : bank.get(key) ? 'Usa la voz base' : 'Voz sintética';
    preview.disabled = !bank.get(key);
    remove.disabled = !bank.has(key);
  }
  select.onchange = refresh;
  remove.onclick = () => { bank.remove(select.value); refresh(); };
  file.onchange = async () => {
    const take = file.files[0];
    if (!take) return;
    const key = select.value;
    file.value = '';
    stop();
    file.disabled = select.disabled = remove.disabled = preview.disabled = true;
    status.textContent = 'Comprobando audio…';
    try {
      audio.ensureContext();
      await bank.load(key, take, audio.ctx);
      refresh();
    } catch {
      refresh();
      status.textContent = 'No se cargó. Usa audio con voz de 0,25 a 3 s y hasta 2 MB.';
    } finally {
      file.disabled = select.disabled = false;
    }
  };
  preview.onclick = () => {
    stop();
    if (!audio.ensureContext()) {
      status.textContent = 'No se pudo activar el audio para escuchar la toma.';
      return;
    }
    playing = audio.ctx.createBufferSource();
    playing.buffer = bank.get(select.value);
    playing.connect(audio.ctx.destination);
    playing.onended = event => {
      if (event.target === playing) playing = null;
      event.target.disconnect();
    };
    playing.start();
  };
  toggle.addEventListener('change', () => {
    root.hidden = !toggle.checked;
    if (!toggle.checked) stop();
  });
  root.ontoggle = () => { if (!root.open) stop(); };
  document.getElementById('btn-close-settings').addEventListener('click', stop);
  window.addEventListener('pagehide', () => { bank.clear(); refresh(); });
  refresh();
}
