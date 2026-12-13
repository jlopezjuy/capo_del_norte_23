import assert from 'node:assert/strict';
import { calls, shotAtKick, selectCall, createVoiceBank } from '../src/goal-calls.js';

let minute = 84;
const ms = {
  lastTouchPlayerId: 9, lastTouchTeam: 'home', scoreHome: 1, scoreAway: 0,
  ball: { x: 0, y: .34, z: -27.5 }, getDisplayClock: () => ({ mins: minute })
};
const kick = () => shotAtKick(ms, true);
assert.equal(shotAtKick(ms, false), null);
assert.equal(selectCall(ms, kick()), 'normal', 'exactly 25 m');
ms.ball.z = -27.4;
const long = kick();
ms.ball.z = -53;
assert.equal(selectCall(ms, long), 'distance', 'use the point of release');
ms.lastTouchPlayerId = 8;
assert.equal(selectCall(ms, long), 'normal', 'another player touched it');
ms.lastTouchPlayerId = 9;
ms.ball.y = 1.2;
const air = kick();
assert.equal(selectCall(ms, air), 'air');
air.post = true;
assert.equal(selectCall(ms, air), 'post');
minute = 85;
assert.equal(selectCall(ms, air), 'late', 'take the lead');
ms.scoreAway = 1;
assert.equal(selectCall(ms, air), 'late', 'equalizer');
ms.scoreAway = 2;
assert.equal(selectCall(ms, air), 'post', 'still behind');
ms.scoreHome = 4;
assert.equal(selectCall(ms, null), 'normal', 'already leading');
assert.equal(new Set(Object.values(calls).map(c => c.line)).size, 5);

const bank = createVoiceBank();
const take = { duration: 2, numberOfChannels: 1, getChannelData: () => new Float32Array([0, .5]) };
const file = { size: 42, arrayBuffer: async () => new ArrayBuffer(42) };
const ctx = { decodeAudioData: async () => take };
await bank.load('normal', file, ctx);
assert.equal(bank.get('distance'), take, 'general voice is a fallback');
const other = { ...take };
await bank.load('distance', file, { decodeAudioData: async () => other });
assert.equal(bank.get('distance'), other);
await assert.rejects(bank.load('distance', { ...file, size: 4000000 }, ctx));
await assert.rejects(bank.load('distance', file, { decodeAudioData: async () => ({ ...take, duration: 4 }) }));
await assert.rejects(bank.load('distance', file, { decodeAudioData: async () => ({ ...take, getChannelData: () => new Float32Array(5) }) }));
assert.equal(bank.get('distance'), other, 'invalid replacement keeps the previous take');
let release;
const pending = bank.load('normal', file, { decodeAudioData: () => new Promise(resolve => { release = resolve; }) });
await Promise.resolve();
bank.clear();
release(take);
await pending;
assert.equal(bank.get('normal'), undefined, 'late decode cannot restore a cleared voice');
assert.equal(bank.get('distance'), undefined);
console.log('Five goal contexts, precedence, recording selection, invalid files and late decode passed.');

const { addStadiumSound } = await import('../src/clip-sound.js');
const voices = [];
const audio = {
  enabled: true, volumes: { sfx: .8 }, stadiumBus: { connect() {}, disconnect() {} },
  ctx: {
    state: 'running',
    createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [{}] } }),
    createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    createBufferSource() {
      const source = { playbackRate: { value: 1 }, start() {}, connect() {}, stop() {}, disconnect() {} };
      voices.push(source);
      return source;
    },
    createBuffer: (_, n) => ({ getChannelData: () => new Float32Array(n) })
  }
};
for (const recording of [take, undefined]) {
  const mix = addStadiumSound(audio, { addTrack() {} });
  mix.call(recording, calls.post.pace);
  mix.close();
}
assert.equal(voices[0].buffer, take, 'play the actual file instead of synthesis');
assert.equal(voices[0].playbackRate.value, 1, 'never pitch-shift a recording');
assert.equal(voices[1].playbackRate.value, calls.post.pace);

for (const duration of [.25, 3]) {
  await bank.load('air', file, { decodeAudioData: async () => ({ ...take, duration }) });
  assert.equal(bank.get('air').duration, duration);
}
const delayed = () => bank.load('air', file, { decodeAudioData: () => new Promise(resolve => { release = resolve; }) });
const first = delayed();
await Promise.resolve();
await bank.load('air', file, ctx);
release(other);
await first;
assert.equal(bank.get('air'), take, 'older decoding cannot overwrite the new take');
const removing = delayed();
await Promise.resolve();
bank.remove('air');
release(other);
await removing;
assert.equal(bank.get('air'), undefined, 'removed take stays removed');

ms.lastTouchTeam = 'away';
const before = JSON.stringify(ms);
assert.equal(kick(), null);
assert.equal(selectCall(ms, long), 'normal');
assert.equal(JSON.stringify(ms), before);
