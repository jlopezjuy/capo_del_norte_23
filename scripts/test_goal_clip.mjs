import assert from 'node:assert/strict';
import { createGoalClips, setupGoalClips } from '../src/goal-clips.js';

const takes = [];
const frames = [];
const saved = [];
const context = {
  fillRect() {}, fillText() {},
  drawImage(...args) { frames.push(args); }
};
const canvas = {
  getContext: () => context,
  captureStream(fps) {
    assert.equal(fps, 24);
    const track = { stop() { this.stopped = true; } };
    return { getTracks: () => [track] };
  }
};
class Recorder {
  constructor(stream, options) {
    Object.assign(this, options, { stream });
    takes.push(this);
  }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; }
  flush() {
    this.ondataavailable({ data: new Blob(['video'], { type: this.mimeType }) });
    this.onstop();
  }
}
let failures = 0;
const clips = createGoalClips(canvas, Recorder, 'video/mp4', blob => saved.push(blob), () => failures++);
const ms = { phase: 'PLAYING', stats: { homeShots: 0 }, scoreHome: 0, scoreAway: 0 };
const game = { matchState: ms, renderer: { domElement: { width: 1280, height: 720 } } };
const tick = t => clips.frame(game, t);
const shoot = t => { ms.stats.homeShots++; tick(t); };
const score = t => {
  Object.assign(ms, { phase: 'GOAL_CELEBRATION', lastGoalTeam: 'home', lastScorerName: 'Cardozo' });
  ms.scoreHome++;
  tick(t);
};
tick(0);
shoot(10);
assert.equal(takes.length, 0, 'off by default');
clips.enable(true);
game.challengeModeActive = true;
shoot(20);
game.challengeModeActive = false;
tick(30);
assert.equal(takes.length, 0, 'challenge shots are excluded');
shoot(50);
assert.equal(takes.length, 1);
assert.equal(canvas.width / canvas.height, 9 / 16);
tick(55);
assert.equal(frames.length, 1, 'frame rate is bounded');
tick(4100);
assert.equal(takes[0].state, 'inactive', 'no recording after a miss');
takes[0].flush();
assert.equal(saved.filter(Boolean).length, 0);
shoot(5000);
score(5500);
tick(6500);
ms.phase = 'KICKOFF';
tick(6800);
takes[1].flush();
assert.equal(saved.at(-1).type, 'video/mp4');
assert.equal(saved.filter(Boolean).length, 1);
ms.phase = 'PLAYING';
shoot(7000);
ms.phase = 'GOAL_CELEBRATION';
ms.lastGoalTeam = 'away';
tick(7300);
takes[2].flush();
assert.equal(saved.filter(Boolean).length, 1, 'away goal never replaces home clip');
ms.phase = 'PLAYING';
shoot(8000);
score(8200);
tick(9100);
ms.phase = 'KICKOFF';
tick(9200);
clips.reset();
takes[3].flush();
takes[3].onerror();
assert.equal(failures, 0, 'stale errors cannot affect a new match');
assert.equal(saved.at(-1), null, 'late completion cannot restore a discarded clip');
for (const t of [9300, 9500]) {
  score(t);
  ms.phase = 'KICKOFF';
  tick(t + 100);
}
takes[5].flush();
const newest = saved.at(-1);
assert.ok(newest);
takes[4].flush();
assert.equal(saved.at(-1), newest, 'out-of-order completion keeps the latest goal');
assert.ok(takes.every(t => t.stream.getTracks()[0].stopped));
ms.phase = 'PLAYING';
class Unavailable extends Recorder {
  start() { throw new Error('start failed'); }
}
const unavailable = createGoalClips(canvas, Unavailable, 'video/mp4', () => {}, () => failures++);
unavailable.enable(true);
unavailable.frame(game, 9800);
assert.equal(takes.at(-1).stream.getTracks()[0].stopped, true);
ms.stats.homeShots++;
unavailable.frame(game, 9900);
assert.equal(failures, 1, 'do not retry a failed encoder on every shot');
canvas.captureStream = () => { throw new Error('encoder unavailable'); };
assert.doesNotThrow(() => shoot(10000));
console.log('Goal clips: opt-in, isolation, bounded capture, export, cleanup and failure passed.');

// A browser can support recording but reject file sharing.
const link = { removeAttribute(key) { delete this[key]; } };
const share = {};
const panel = { querySelector: selector => selector === 'a' ? link : share };
const input = { closest: () => ({ classList: { remove() {} } }) };
const status = { textContent: 'Record' };
globalThis.document = {
  getElementById: id => id === 'set-goal-clips' ? input : id === 'clip-status' ? status : null,
  createElement: () => canvas,
  querySelectorAll: () => [panel]
};
globalThis.window = { addEventListener() {} };
setupGoalClips(game);
assert.equal(game.goalClips, undefined, 'no recording controls without browser support');
globalThis.MediaRecorder = window.MediaRecorder = Recorder;
Recorder.isTypeSupported = type => type === 'video/webm';
navigator.share = async () => {};
navigator.canShare = () => { throw new Error('file sharing blocked'); };
canvas.captureStream = () => ({ getTracks: () => [] });
setupGoalClips(game);
input.checked = true;
input.onchange();
ms.phase = 'GOAL_CELEBRATION';
ms.lastGoalTeam = 'home';
game.goalClips.frame(game, 100);
ms.phase = 'KICKOFF';
game.goalClips.frame(game, 1200);
takes.at(-1).flush();
assert.equal(panel.hidden, false);
assert.equal(share.hidden, true);
assert.equal(link.download, 'gol-jujuy.webm');
const url = link.href;
assert.equal((await fetch(url)).headers.get('content-type'), 'video/webm');
game.goalClips.reset();
assert.equal(panel.hidden, true);
assert.equal(link.href, undefined);
assert.equal(link.download, undefined);
await assert.rejects(fetch(url));
console.log('Goal clip download fallback and URL revocation passed.');

let shared;
navigator.share = async payload => { shared = payload; };
navigator.canShare = payload => {
  if (payload.text) throw new Error('Files only');
  return true;
};
game.rematchUrl = 'https://example.org/#revancha=fecha-puna.easy.120.night.9';
ms.phase = 'GOAL_CELEBRATION';
game.goalClips.frame(game, 2000);
ms.phase = 'KICKOFF';
game.goalClips.frame(game, 3200);
takes.at(-1).flush();
await share.onclick();
assert.equal(shared?.files[0].name, 'gol-jujuy.webm');
assert.equal(shared.text, undefined);
navigator.canShare = () => true;
await share.onclick();
assert.ok(shared.text.includes(game.rematchUrl));
game.goalClips.reset();
console.log('Share preserves files when mixed text is unsupported.');

// The renderer and the recorder must use the same confirmed goal context.
const labels = [];
context.fillText = text => labels.push(text);
const replay = createGoalClips(canvas, Recorder, 'video/mp4', () => {});
replay.enable(true);
ms.lastTouchTeam = 'home';
ms.lastTouchPlayerId = 9;
ms.ball = { x: 1, y: .34, z: -23 };
ms.phase = 'PLAYING';
ms.stats.homeShots++;
replay.markKick(ms, true);
replay.frame(game, 0);
replay.markPost();
ms.phase = 'GOAL_CELEBRATION';
ms.lastGoalTeam = 'home';
replay.frame(game, 700);
replay.frame(game, 1100);
assert.equal(labels.filter(s => s === '¡PALO Y GOL!').length, 2);
replay.reset();
ms.phase = 'PLAYING';
ms.stats.homeShots++;
replay.markKick(ms, true);
ms.ownerPlayerId = 7;
replay.frame(game, 2000);
ms.ownerPlayerId = null;
ms.phase = 'GOAL_CELEBRATION';
replay.frame(game, 2300);
assert.ok(labels.includes('¡GOOOL!'), 'a recovered ball invalidates the previous distance');
replay.reset();
console.log('Clip title follows the scoring shot only.');
