import { addStadiumSound, goalCall } from './clip-sound.js';
import { calls, createVoiceBank, selectCall, setupVoiceBank, shotAtKick } from './goal-calls.js';

// Only the pitch and local game audio. No screen or microphone capture.
const WIDTH = 540, HEIGHT = 960, FPS = 24;

function drawFrame(ctx, source, match, call) {
  const goal = !!call;
  const label = (text, y, size, color) => {
    ctx.font = '900 ' + size + 'px system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(text, WIDTH / 2, y, WIDTH - 52);
  };
  ctx.textAlign = 'center';
  ctx.fillStyle = '#08172d';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Keep the entire field of view for landscape shots. Tighten on the celebration.
  const sw = goal ? Math.min(source.width, source.height * 1.15) : source.width;
  const h = Math.min(650, Math.round(WIDTH * source.height / sw));
  const sh = h * sw / WIDTH;
  const top = Math.round((HEIGHT - h) / 2);
  ctx.fillStyle = '#60d3ff';
  ctx.fillRect(0, top - 5, WIDTH, h + 10);
  ctx.drawImage(source, (source.width - sw) / 2, (source.height - sh) / 2,
    sw, sh, 0, top, WIDTH, h);
  label('PASIÓN DE TRIBUNA   /   JUJUY', top - 99, 23, '#79d9ff');
  label(goal ? call.title : 'EL REMATE', top - 28, 64, goal ? '#ffd35c' : '#ffffff');
  label(match.scoreHome + '  :  ' + match.scoreAway, top + h + 70, 58, '#ffffff');
  label(goal ? match.lastScorerName.toUpperCase() : 'ESTADIO DE LOS CERROS',
    top + h + 112, 26, '#79d9ff');
}

export function createGoalClips(canvas, Recorder, mimeType, publish, onFailure = () => {}) {
  let enabled = false, shots = 0, inGoal = false, current = null, generation = 0;
  let release = null;
  const voices = createVoiceBank();

  function stop(keep) {
    const take = current;
    if (!take) return;
    current = null;
    take.keep = keep;
    clearTimeout(take.limit);
    try {
      if (take.recorder?.state === 'recording') take.recorder.stop();
    } catch {
      take.keep = false;
      onFailure();
    } finally {
      take.sound?.close();
      take.stream.getTracks().forEach(track => track.stop());
    }
  }

  function reset() {
    generation++;
    stop(false);
    shots = 0;
    release = null;
    inGoal = false;
    publish(null);
  }

  function begin(now, audio) {
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const take = {
      stream: canvas.captureStream(FPS), start: now, next: now, goal: false,
      chunks: [], generation, ctx: canvas.getContext('2d')
    };
    current = take;
    take.sound = addStadiumSound(audio, take.stream);
    const options = { mimeType, videoBitsPerSecond: 2400000 };
    try {
      take.recorder = new Recorder(take.stream, options);
      take.recorder.start();
    } catch (error) {
      if (!take.sound) throw error;
      // A browser may accept video-only but reject the mixed stream.
      take.sound.close();
      take.sound = null;
      take.stream.getTracks().forEach(track => track.stop());
      take.stream = canvas.captureStream(FPS);
      take.recorder = new Recorder(take.stream, options);
      take.recorder.start();
    }
    const recorder = take.recorder;
    recorder.ondataavailable = e => { if (e.data.size) take.chunks.push(e.data); };
    recorder.onerror = () => {
      take.keep = false;
      if (current === take) stop(false);
      if (generation === take.generation) onFailure();
    };
    recorder.onstop = () => {
      if (!take.keep || take.generation !== generation) return;
      if (!take.chunks.length) return onFailure();
      publish(new Blob(take.chunks, { type: mimeType }));
    };
    // Also release the track if WebGL or requestAnimationFrame stalls.
    take.limit = setTimeout(() => { if (current === take) stop(take.goal); }, 10000);
  }

  function frame(game, now) {
    const ms = game.matchState;
    const shot = ms.stats.homeShots > shots;
    shots = ms.stats.homeShots;
    if (ms.ownerPlayerId != null || game.challengeModeActive) release = null;
    if (!enabled || game.challengeModeActive) return;
    const goal = ms.phase === 'GOAL_CELEBRATION' && ms.lastGoalTeam === 'home';
    const newGoal = goal && !inGoal;
    inGoal = goal;
    if (!goal && ms.phase !== 'PLAYING') {
      if (ms.phase !== 'PAUSED') release = null;
      stop(!!current?.goal);
      return;
    }
    try {
      if (!current && (shot || newGoal)) begin(now, game.audio);
      if (!current) return;
      if (newGoal) {
        current.goal = true;
        current.generation = ++generation;
        const key = selectCall(ms, release);
        current.call = calls[key];
        current.sound?.call(voices.get(key), current.call.pace);
        release = null;
      }
      if (current.goal && !goal) return stop(true);
      if (!goal && now - current.start >= 4000) {
        release = null;
        return stop(false);
      }
      if (now < current.next) return;
      drawFrame(current.ctx, game.renderer.domElement, ms, current.call);
      current.next = now + 1000 / FPS;
    } catch {
      stop(false);
      enabled = false;
      onFailure();
    }
  }

  return {
    frame, reset, voices,
    markKick(ms, isShot) { release = enabled ? shotAtKick(ms, isShot) : null; },
    markPost() { if (release) release.post = true; },
    enable(value) { enabled = value; if (!enabled) reset(); }
  };
}

export function setupGoalClips(game) {
  const input = document.getElementById('set-goal-clips');
  const canvas = document.createElement('canvas');
  const mime = ['video/mp4', 'video/webm'].find(type => window.MediaRecorder?.isTypeSupported?.(type));
  if (!mime || !canvas.captureStream) return;
  input.closest('label').classList.remove('hidden');
  input.checked = false;
  let url, file;
  const controls = [...document.querySelectorAll('[data-goal-clip]')];
  const status = document.getElementById('clip-status');
  function publish(blob) {
    if (url) URL.revokeObjectURL(url);
    url = blob ? URL.createObjectURL(blob) : null;
    const name = 'gol-jujuy.' + mime.split('/')[1];
    file = null;
    if (blob && navigator.share && navigator.canShare) {
      try {
        const candidate = new File([blob], name, { type: mime });
        if (navigator.canShare({ files: [candidate] })) file = candidate;
      } catch { /* Download remains available when file sharing is blocked. */ }
    }
    for (const panel of controls) {
      panel.hidden = !url;
      const link = panel.querySelector('a');
      if (url) {
        link.href = url;
        link.download = name;
      } else {
        link.removeAttribute('href');
        link.removeAttribute('download');
      }
      panel.querySelector('button').hidden = !file;
    }
  }
  for (const panel of controls) {
    panel.querySelector('button').onclick = async () => {
      const selected = file;
      if (!selected) return;
      try {
        const payload = { files: [selected] };
        if (game.rematchUrl) {
          const text = '¿Aceptas la revancha? ' + game.rematchUrl;
          try {
            if (navigator.canShare({ ...payload, text })) payload.text = text;
          } catch { /* File-only sharing was already checked at publication. */ }
        }
        await navigator.share(payload);
      } catch (error) {
        if (selected === file && error.name !== 'AbortError') panel.querySelector('button').hidden = true;
      }
    };
  }
  const clips = createGoalClips(canvas, MediaRecorder, mime, publish, () => {
    status.textContent = 'No se pudo grabar. Desactiva y vuelve a activar los clips.';
  });
  setupVoiceBank(game.audio, clips.voices, input);
  const hint = status.textContent;
  input.onchange = () => {
    status.textContent = hint;
    if (input.checked) goalCall();
    clips.enable(input.checked);
  };
  window.addEventListener('pagehide', clips.reset);
  game.goalClips = clips;
}
