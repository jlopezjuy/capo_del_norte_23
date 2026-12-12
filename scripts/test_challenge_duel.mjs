import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { readInvite, resultLinks, resultTitle, resultCard, setupDuel } from '../src/challenge-duel.js';

const page = 'https://game.example/play/?ref=private#unrelated';
const ctx = { window: {} };
vm.runInNewContext(readFileSync('js/club_badges.js', 'utf8'), ctx);
const badge = ctx.window.ClubBadges.getLoboEmblemSvg(120);
for (const mode of ['targets', 'crossbar']) {
  const result = { mode, score: 1200, hits: 2 };
  const links = resultLinks(page, result);
  const url = new URL(links.url);
  assert.equal(url.search, '');
  assert.equal(url.pathname, '/play/');
  assert.deepEqual(readInvite(url.hash), { mode, score: 1200 });
  const message = new URL(links.whatsapp).searchParams.get('text');
  assert.ok(message.includes(links.url));
  assert.ok(message.includes(mode === 'targets' ? 'Blancos' : 'Travesaño'));
  assert.ok(message.includes('2 aciertos'));
  const card = resultCard(result, badge);
  assert.ok(card.includes(badge));
  assert.match(card, /1\.200/);
  assert.match(card, /2 ACIERTOS/);
  for (const score of [0, 400, 999999]) {
    const url = resultLinks(page, { mode, score, hits: 0 }).url;
    assert.deepEqual(readInvite(new URL(url).hash), { mode, score });
  }
}
assert.deepEqual(readInvite('#reto=targets.0'), { mode: 'targets', score: 0 });
for (const hash of ['', '#reto=unknown.200', '#reto=targets.-1', '#reto=crossbar.3.5',
  '#reto=targets.00', '#reto=targets.1e3', '#reto=targets.200\n', '#reto=Targets.200',
  '#reto=targets.9999999999', '#reto=targets.300&x=1', '#reto=targets.<svg>']) {
  assert.equal(readInvite(hash), null);
}
assert.equal(resultTitle(500, null), '¡Tiempo cumplido!');
assert.equal(resultTitle(500, 500), '¡Empate!');
assert.equal(resultTitle(500, 400), '¡Superaste la marca!');
assert.equal(resultTitle(500, 600), 'A 100 puntos de empatar');
assert.equal(resultTitle(200, 0), '¡Superaste la marca!');

// Exercise the invitation and rematch bindings without contacting any share service.
const html = readFileSync('index.html', 'utf8');
const elements = new Map();
for (const [, id] of html.matchAll(/id="(ch-[^"]+)"/g)) {
  const classes = new Set();
  elements.set(id, {
    classList: {
      add: (s) => classes.add(s),
      remove: (s) => classes.delete(s),
      toggle: (s, on) => on ? classes.add(s) : classes.delete(s),
      contains: (s) => classes.has(s)
    },
    setAttribute(key, value) { this[key] = value; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    select() { this.selected = true; },
    focus() {}
  });
}
const get = (id) => elements.get('ch-' + id);
globalThis.document = { getElementById: (id) => elements.get(id) };
globalThis.window = ctx.window;
globalThis.location = new URL('https://game.example/#reto=crossbar.800');
const game = { input: { controlScheme: 'pes' } };
const starts = [];
const start = setupDuel(game, mode => starts.push(mode), () => {});
assert.equal(get('invite').open, true);
assert.equal(starts.length, 0);
get('invite-play').onclick();
assert.equal(get('invite').open, false);
assert.deepEqual(starts, ['crossbar']);
assert.match(get('target').textContent, /800/);
game.onChallengeEnd({ mode: 'crossbar', score: 1200, hits: 2 });
assert.equal(get('end-title').textContent, '¡Superaste la marca!');
assert.equal(get('link').value, 'https://game.example/#reto=crossbar.1200');
assert.match(get('whatsapp').href, /^https:\/\/wa\.me\/\?text=/);
assert.match(decodeURIComponent(get('card').src), /1\.200/);
await get('copy').onclick();
assert.ok(get('link').selected);
get('end-retry').onclick();
assert.deepEqual(starts, ['crossbar', 'crossbar']);
assert.match(get('target').textContent, /800/);
start('targets');
assert.equal(get('target').classList.contains('hidden'), true);
game.onChallengeEnd({ mode: 'targets', score: 0, hits: 0 });
assert.equal(get('end-title').textContent, '¡Tiempo cumplido!');
assert.equal(get('link').value, 'https://game.example/#reto=targets.0');
globalThis.location = new URL('https://game.example/?x=y#reto=targets.0');
const dismissStarts = [];
setupDuel(game, mode => dismissStarts.push(mode), () => {});
get('invite-dismiss').onclick();
assert.deepEqual(dismissStarts, []);
assert.equal(get('invite').open, false);
console.log('Challenge invitations, results, cards, link fallback and rematch passed.');
