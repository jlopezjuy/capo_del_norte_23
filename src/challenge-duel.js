const modes = { targets: 'Blancos', crossbar: 'Travesaño' };
const points = (n) => n.toLocaleString('es-AR');
const hits = (n) => n === 1 ? '1 acierto' : `${n} aciertos`;

// A friendly target, never a verified score or a write to the local record.
export function readInvite(hash) {
  const match = /^#reto=(targets|crossbar)\.(0|[1-9]\d{0,5})$/.exec(hash);
  return match ? { mode: match[1], score: Number(match[2]) } : null;
}

export function resultLinks(page, result) {
  const { mode, score } = result;
  const url = new URL(page);
  url.search = '';
  url.hash = `reto=${mode}.${score}`;
  const text = `🐺 Desafío del Lobito · ${modes[mode]}\n${points(score)} puntos · ${hits(result.hits)} en 60 segundos\n¿Puedes superar mi marca?\n${url.href}`;
  return { url: url.href, whatsapp: 'https://wa.me/?text=' + encodeURIComponent(text) };
}

export function resultTitle(score, target) {
  if (target == null) return '¡Tiempo cumplido!';
  if (score > target) return '¡Superaste la marca!';
  if (score === target) return '¡Empate!';
  return `A ${points(target - score)} puntos de empatar`;
}

// Self-contained artwork: the same image is previewed in the dialog and saved as PNG.
export function resultCard(result, badge) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="600" viewBox="0 0 1080 600" font-family="Arial, sans-serif" font-weight="bold">
    <rect width="1080" height="600" fill="#0a1c37"/>
    <path d="M690 0H1080V600H480Z" fill="#5ccafd"/>
    <circle cx="937" cy="156" r="116" fill="#ffcf54"/>
    <path d="M500 441L672 215 811 376 1001 187 1080 239V600H500Z" fill="#d27454"/>
    <path d="M525 504L683 281 802 397 1025 242 1080 284V600H525Z" fill="#934960"/>
    <path d="M480 549L704 356 854 480 1080 302V600H480Z" fill="#4e3761"/>
    <path d="M461 572L761 427 899 499 1080 400V600H461Z" fill="#19284a"/>
    <g transform="translate(32 23)">${badge}</g>
    <g fill="#fff">
      <text x="163" y="78" font-size="39">DESAFÍO DEL LOBITO</text>
      <text x="165" y="121" font-size="30" fill="#73d6ff" letter-spacing="3">${modes[result.mode].toUpperCase()} · 60 S</text>
      <text x="53" y="341" font-size="${result.score >= 100000 ? 116 : result.score >= 10000 ? 136 : 148}" letter-spacing="-5" fill="#ffd15b">${points(result.score)}</text>
      <text x="62" y="407" font-size="35" letter-spacing="1">PUNTOS · ${hits(result.hits).toUpperCase()}</text>
    </g>
    <g transform="translate(835 296) rotate(9)" stroke="#0a1c37" stroke-width="12" stroke-linejoin="round">
      <path d="M-117 116L-194 292H191L115 116Z" fill="white"/>
      <path d="M-55 144H54V287H-55Z" fill="#38bdf8" stroke="none"/>
      <path d="M-122 118Q0 176 121 118L140 170Q0 237 -143 170Z" fill="#38bdf8"/>
      <path d="M-141 -39L-171 -193 -54 -117Q0 -134 54 -117L171 -193 141 -39 187 17 150 19 172 57 58 128Q0 162 -58 128L-172 57 -150 19 -187 17Z" fill="#4374a4"/>
      <path d="M-134 -137L-116 -62 -79 -100M134 -137L116 -62 79 -100" fill="#ffac93" stroke="none"/>
      <path d="M-145 29Q-75 -67 0 15Q75 -67 145 29L49 121Q0 151 -49 121Z" fill="#fff" stroke="none"/>
      <path d="M-54 53Q0 78 54 53Q45 116 0 116Q-45 116 -54 53" fill="#0a1c37"/>
      <path d="M-29 91Q0 75 29 91Q0 126 -29 91" fill="#ff8891" stroke="none"/>
      <path d="M-23 20Q0 12 23 20L0 41Z" fill="#0a1c37"/>
      <path d="M-148 -58H148M-128 -58L-115 -4Q-51 41 -23 -14L-14 -58M128 -58L115 -4Q51 41 23 -14L14 -58" fill="#0a1c37"/>
      <path d="M-102 -13L-75 -42M47 -13L74 -42" stroke="#8be0ff"/>
    </g>
    <path d="M0 487H1080V600H0Z" fill="#eaf9ff"/>
    <text x="58" y="557" font-size="39" fill="#0a1c37">¿QUIÉN SUPERA LA MARCA?</text>
    <text x="1025" y="556" text-anchor="end" font-size="30" fill="#15557c">PASIÓN DE TRIBUNA</text>
  </svg>`;
}

export function setupDuel(game, startRound, track) {
  const el = (id) => document.getElementById('ch-' + id);
  const invite = readInvite(location.hash);
  let target = null;
  let lastMode = null;

  function start(mode, score = null) {
    target = score;
    el('target').classList.toggle('hidden', target == null);
    el('target').textContent = target == null ? '' : `Superar: ${points(target)} pts`;
    for (const key of Object.keys(modes)) {
      el('btn-' + key).setAttribute('aria-pressed', String(key === mode));
    }
    startRound(mode);
  }

  if (invite && typeof el('invite').showModal === 'function') {
    const dialog = el('invite');
    el('invite-wolf').innerHTML = window.ClubBadges.getLoboEmblemSvg(80);
    el('invite-goal').textContent = `${modes[invite.mode]} · ${points(invite.score)} pts`;
    const key = game.input.controlScheme === 'pes' ? 'D' : 'L / F';
    const aim = invite.mode === 'targets' ? 'los blancos' : 'el travesaño';
    el('invite-help').textContent = `Apunta a ${aim}. Mantén y suelta REMATE o la tecla ${key}. El tiempo empieza al aceptar.`;
    el('invite-dismiss').onclick = () => dialog.close();
    dialog.onclose = () => {
      if (location.hash === `#reto=${invite.mode}.${invite.score}`) {
        history.replaceState(history.state, '', location.pathname + location.search);
      }
    };
    el('invite-play').onclick = () => {
      dialog.close();
      start(invite.mode, invite.score);
    };
    dialog.showModal();
    track('challenge_invite_open', { mode: invite.mode });
  }

  game.onChallengeEnd = (result) => {
    const { score, mode } = result;
    lastMode = mode;
    const links = resultLinks(location.href, result);
    el('end-title').textContent = resultTitle(score, target);
    el('end-target').textContent = target == null ? '' : `Marca rival: ${points(target)} · `;
    el('status').textContent = '';
    el('link').classList.add('hidden');
    el('link').value = links.url;
    el('whatsapp').href = links.whatsapp;
    const svg = resultCard(result, window.ClubBadges.getLoboEmblemSvg(120));
    el('card').alt = `${modes[mode]}: ${points(score)} puntos, ${hits(result.hits)} en 60 segundos`;
    el('card').src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    track('challenge_finish', { mode, invited: target != null });
  };
  el('end-retry').onclick = () => {
    track('challenge_retry', { mode: lastMode });
    start(lastMode, target);
  };
  el('whatsapp').onclick = () => track('challenge_whatsapp_click', { mode: lastMode });
  el('copy').onclick = async () => {
    const field = el('link');
    const url = field.value;
    try {
      await navigator.clipboard.writeText(url);
      if (url === field.value) el('status').textContent = 'Enlace copiado';
    } catch {
      if (url !== field.value) return;
      field.classList.remove('hidden');
      field.focus();
      field.select();
      el('status').textContent = 'Copia el enlace seleccionado.';
    }
  };
  el('save').onclick = () => {
    const image = el('card');
    const link = document.createElement('a');
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    try {
      if (!canvas.width || !canvas.height) throw new Error('Image not ready');
      canvas.getContext('2d').drawImage(image, 0, 0);
      link.href = canvas.toDataURL('image/png');
      link.download = 'desafio-lobito.png';
    } catch {
      link.href = image.src;
      link.download = 'desafio-lobito.svg';
    }
    link.click();
  };
  return start;
}
