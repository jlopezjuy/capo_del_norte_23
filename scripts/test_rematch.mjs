import assert from 'node:assert/strict';
import { rematchLink, readRematch, setupRematch } from '../src/rematch.js';
const rules = ['fecha-puna', 'easy', '120', 'night', '9'];
const choices = rules.map(value => ({ value, options: [{ value }] }));
const link = rematchLink('https://example.org/play/?private=1#reto=targets.500', choices);
assert.equal(link, 'https://example.org/play/#revancha=fecha-puna.easy.120.night.9');
const hash = new URL(link).hash;
assert.deepEqual(readRematch(hash, choices), rules);
for (const bad of [hash + '.1', hash + '\n', hash.replace('easy', 'invalid'), hash.replace('120', '-1'),
  hash.replace('puna', 'other'), hash.replace('night', '<script>'), '#reto=targets.500', '']) {
  assert.equal(readRematch(bad, choices), null);
}
console.log('Rematch round-trip, privacy and allowlist passed.');

const elements = {};
const get = id => elements[id] ??= {};
const ids = ['fixture', 'difficulty', 'duration', 'sky', 'starter'];
ids.forEach((id, i) => Object.assign(get('sel-' + id), choices[i], { value: 'original' }));
let launches = 0;
get('sel-fixture').dispatchEvent = e => assert.equal(e.type, 'change');
get('btn-play-match').click = () => launches++;
const dialog = get('ch-invite');
dialog.showModal = () => { dialog.open = true; };
dialog.close = () => { dialog.open = false; };
globalThis.window = {
  ClubBadges: { getLoboEmblemSvg: () => '' },
  AFA_DATA: { AFA_FIXTURE: [{ id: rules[0], opponent: { name: 'Test' } }] }
};
globalThis.document = { getElementById: get, querySelectorAll: () => [] };
globalThis.location = { hash, href: link };
setupRematch({});
assert.ok(dialog.open);
assert.equal(launches, 0);
assert.ok(ids.every(id => get('sel-' + id).value === 'original'));
get('ch-invite-play').onclick();
assert.equal(dialog.open, false);
assert.deepEqual(ids.map(id => get('sel-' + id).value), rules);
assert.equal(launches, 1);
