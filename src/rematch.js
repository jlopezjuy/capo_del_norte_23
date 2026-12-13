// Only allow choices the recipient can make in their own lobby.
export function readRematch(hash, choices) {
  if (!hash.startsWith('#revancha=')) return null;
  const values = hash.slice('#revancha='.length).split('.');
  if (values.length !== choices.length) return null;
  return choices.every((select, i) => [...select.options].some(o => o.value === values[i]))
    ? values : null;
}

export function rematchLink(page, choices) {
  const url = new URL(page);
  url.search = '';
  url.hash = 'revancha=' + choices.map(select => select.value).join('.');
  return url.href;
}

export function setupRematch(game) {
  const el = id => document.getElementById(id);
  const choices = ['fixture', 'difficulty', 'duration', 'sky', 'starter'].map(id => el('sel-' + id));
  const panels = document.querySelectorAll('[data-rematch]');
  for (const panel of panels) {
    const button = panel.querySelector('button');
    const field = panel.querySelector('input');
    button.onclick = async () => {
      const url = game.rematchUrl;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        if (game.rematchUrl === url) button.textContent = 'Enlace de revancha copiado';
      } catch {
        if (game.rematchUrl !== url) return;
        field.hidden = false;
        field.value = url;
        field.focus();
        field.select();
        button.textContent = 'Copia el enlace seleccionado';
      }
    };
  }

  const hash = location.hash;
  const values = readRematch(hash, choices);
  const dialog = el('ch-invite');
  if (values && typeof dialog.showModal === 'function') {
    const selected = i => [...choices[i].options].find(o => o.value === values[i]).textContent;
    const fixture = window.AFA_DATA.AFA_FIXTURE.find(f => f.id === values[0]);
    el('ch-invite-wolf').innerHTML = window.ClubBadges.getLoboEmblemSvg(80);
    el('ch-invite-label').textContent = 'Revancha · Partido contra la IA';
    el('ch-invite-title').textContent = '¿Aceptas la revancha?';
    el('ch-invite-goal').textContent = 'vs. ' + fixture.opponent.name;
    el('ch-invite-help').textContent = selected(1) + ' · ' + selected(2) + ' por tiempo. El marcador empieza 0–0.';
    el('ch-invite-dismiss').onclick = () => dialog.close();
    dialog.onclose = () => {
      if (location.hash === hash) history.replaceState(history.state, '', location.pathname + location.search);
    };
    el('ch-invite-play').textContent = 'Jugar la revancha';
    el('ch-invite-play').onclick = () => {
      dialog.close();
      choices.forEach((select, i) => { select.value = values[i]; });
      choices[0].dispatchEvent(new Event('change'));
      el('btn-play-match').click();
    };
    dialog.showModal();
  }

  return (match) => {
    game.rematchUrl = match ? rematchLink(location.href, choices) : null;
    for (const panel of panels) {
      panel.hidden = !match;
      panel.querySelector('button').textContent = 'Copiar enlace de revancha';
      panel.querySelector('input').hidden = true;
    }
  };
}
