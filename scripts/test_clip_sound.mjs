import assert from 'node:assert/strict';
import { addStadiumSound, goalCall } from '../src/clip-sound.js';
import { createGoalClips } from '../src/goal-clips.js';

const events = [];
const video = { stop: () => events.push('video stopped') };
const track = { stop: () => events.push('audio stopped') };
const destination = { stream: { getAudioTracks: () => [track] } };
const ctx = {
  state: 'running',
  createMediaStreamDestination: () => destination,
  createBuffer: (_, length) => ({ getChannelData: () => new Float32Array(length) }),
  createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
  createBufferSource: () => ({
    connect() {}, disconnect() {},
    start() { events.push('call'); }, stop() { events.push('silence'); }
  })
};
const stadiumBus = {
  connect() { events.push('crowd'); },
  disconnect(target) { assert.equal(target, destination); events.push('detach'); }
};
const game = {
  audio: { ctx, enabled: true, stadiumBus, volumes: { crowd: 0.8, sfx: 0.9 } },
  renderer: { domElement: { width: 360, height: 640 } },
  matchState: { phase: 'PLAYING', stats: { homeShots: 0 }, lastGoalTeam: 'home', lastScorerName: 'Test' }
};
const canvas = {
  getContext: () => ({ fillText() {}, fillRect() {}, drawImage() {} }),
  captureStream() {
    const tracks = [video];
    return { getTracks: () => tracks, addTrack: t => tracks.push(t) };
  }
};
class Recorder {
  constructor(stream) { this.n = stream.getTracks().length; }
  start() { this.state = 'recording'; events.push(this.n); }
  stop() { this.state = 'inactive'; events.push('stop'); }
}
const clips = createGoalClips(canvas, Recorder, 'video/mp4', () => {});
clips.enable(true);
function run() {
  const ms = game.matchState;
  ms.phase = 'PLAYING';
  ms.stats.homeShots++;
  clips.frame(game, 0);
  ms.phase = 'GOAL_CELEBRATION';
  clips.frame(game, 500);
  clips.frame(game, 560);
  ms.phase = 'KICKOFF';
  clips.frame(game, 4000);
  return events.splice(0);
}
assert.deepEqual(run(), ['crowd', 2, 'call', 'stop', 'detach', 'silence', 'video stopped', 'audio stopped']);
const silent = [1, 'stop', 'video stopped'];
game.audio.enabled = false;
assert.deepEqual(run(), silent);
game.audio.enabled = true;
game.audio.volumes.sfx = 0;
assert.deepEqual(run(), ['crowd', 2, 'stop', 'detach', 'video stopped', 'audio stopped']);
ctx.state = 'suspended';
assert.deepEqual(run(), silent);
ctx.state = 'running';
ctx.createMediaStreamDestination = () => { throw Error('audio unavailable'); };
assert.deepEqual(run(), silent);
console.log('Clip audio: mix, goal call, cleanup, mute and fallback passed.');
const { readFileSync } = await import('node:fs');
const { runInNewContext } = await import('node:vm');
const connections = [];
class AudioContext {
  sampleRate = 16000;
  state = 'running';
  destination = {};
  createBuffer = ctx.createBuffer;
  createGain() {
    return { gain: {}, connect(target) { connections.push([this, target]); } };
  }
  createBufferSource() { return { connect() {}, start() {} }; }
  createBiquadFilter() { return { connect() {}, frequency: {}, Q: {} }; }
}
const win = { AudioContext };
runInNewContext(readFileSync('js/audio_engine.js', 'utf8'), { window: win, AudioContext });
const engine = new win.AudioEngine();
assert.ok(engine.ensureContext());
assert.ok(connections.some(([from, to]) => from === engine.stadiumBus && to === engine.ctx.destination));
assert.ok(connections.some(([from, to]) => from === engine.crowdGain && to === engine.stadiumBus));
console.log('Live stadium routing retained.');

ctx.createMediaStreamDestination = () => destination;
class VideoOnly extends Recorder {
  start() {
    if (this.n > 1) throw new Error('unsupported audio codec');
    super.start();
  }
}
const fallback = createGoalClips(canvas, VideoOnly, 'video/mp4', () => {});
fallback.enable(true);
game.matchState.phase = 'PLAYING';
fallback.frame(game, 0);
fallback.reset();
assert.deepEqual(events.splice(0), ['crowd', 'detach', 'video stopped', 'audio stopped', ...silent]);
console.log('Mixed codec failure falls back to video-only.');

assert.ok(goalCall().every(x => Number.isFinite(x) && Math.abs(x) <= 1));
assert.ok(goalCall().some(x => Math.abs(x) > 0.1));
destination.stream.getTracks = () => [track];
assert.equal(addStadiumSound(game.audio, { addTrack() { throw Error('rejected'); } }), undefined);
assert.deepEqual(events, ['crowd', 'detach', 'audio stopped']);
