import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function createStubThree() {
  class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } setScalar(s) { this.x = s; this.y = s; this.z = s; return this; } copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; } clone() { return new Vec3(this.x, this.y, this.z); } }
  class Obj {
    constructor() {
      this.position = new Vec3();
      this.rotation = new Vec3();
      this.scale = new Vec3(1, 1, 1);
      this.matrix = {};
      this.children = [];
      this.visible = true;
      this.userData = {};
      this.material = { color: { setHex() {} }, opacity: 1, dispose() {} };
      this.geometry = { dispose() {} };
    }
    add(...items) { this.children.push(...items); }
    lookAt() {}
    updateMatrix() {}
    setMatrixAt() {}
    setColorAt() {}
  }
  Obj.prototype.instanceMatrix = { needsUpdate: false };
  Obj.prototype.instanceColor = { needsUpdate: false };
  return {
    Group: Obj,
    Mesh: Obj,
    InstancedMesh: Obj,
    Object3D: Obj,
    Color: class { constructor() {} setHex() {} },
    Matrix4: class { compose() {} makeRotationFromEuler() {} },
    Quaternion: class { setFromEuler() {} },
    Euler: class {},
    Vector3: Vec3,
    RingGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    CircleGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    CylinderGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    TorusGeometry: class { dispose() {} },
    ConeGeometry: class { dispose() {} },
    SphereGeometry: class { dispose() {} },
    IcosahedronGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    OctahedronGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    PlaneGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    BoxGeometry: class { rotateX() {} rotateY() {} rotateZ() {} dispose() {} },
    BufferGeometry: class { setAttribute() {} dispose() {} },
    BufferAttribute: class {},
    MeshBasicMaterial: class { dispose() {} },
    MeshLambertMaterial: class { dispose() {} },
    MeshPhongMaterial: class { dispose() {} },
    PointsMaterial: class { dispose() {} },
    Points: Obj,
    DoubleSide: 2,
    AdditiveBlending: 2
  };
}

const storage = new Map();
const ctx = {
  window: {},
  console,
  Math,
  Set,
  Map,
  Array,
  Object,
  Number,
  JSON,
  performance: { now: () => 0 },
  THREE: createStubThree(),
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v))
  }
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);

for (const file of [
  'js/brand_registry.js',
  'js/mascot_controller.js',
  'js/arcade_challenge.js',
  'js/goal_celebration_director.js'
]) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
}

// 1. MascotEventDirector deterministic safety & preference tests
const director = new ctx.MascotEventDirector();
assert.ok(ctx.MascotEventDirector.EVENTS.length >= 10, 'Expected at least 10 Lobito events');

// Must NEVER allow break event or pitch entry during active PLAYING
assert.equal(director.canTriggerBreakEvent({ phase: 'PLAYING', elapsedRealSec: 200 }), false);
const playingEvt = director.triggerEvent('murguero', { phase: 'PLAYING', celebrationActive: false, challengeActive: false, force: true });
assert.ok(playingEvt === null || playingEvt.allowPitchEntry === false, 'MascotEventDirector must NEVER allow pitch entry during PLAYING');
director.cancel();

// Break event in HALFTIME must succeed and allow pitch entry
const halfEvt = director.triggerEvent('murguero', { phase: 'HALFTIME', celebrationActive: false, challengeActive: false });
assert.ok(halfEvt && halfEvt.allowPitchEntry === true, 'Break event in HALFTIME must allow pitch entry');

// Transitioning to PLAYING must immediately cancel an active pitch-entry event
director.update(0.016, { phase: 'PLAYING', elapsedRealSec: 10, celebrationActive: false, challengeActive: false });
assert.equal(director.active, null, 'Active pitch event must cancel immediately when PLAYING resumes');

// Frequency 'off' blocks all events
director.setFrequency('off');
assert.equal(director.canTriggerBreakEvent({ phase: 'HALFTIME', elapsedRealSec: 200 }), false);
director.setFrequency('occasional');

// 2. ArcadeChallengeManager deterministic scoring, combo, crossbar & medals tests
let audioHits = 0;
const fakeAudio = { playChallengeHit: () => { audioHits += 1; } };
const scene = new ctx.THREE.Group();
const challenge = new ctx.ArcadeChallengeManager(scene, fakeAudio);

const startState = challenge.start('targets');
assert.equal(startState.score, 0);
assert.equal(startState.combo, 1);

const hit1 = challenge.checkBallShot({ x: 2.65, y: 1.85, z: -52.3 }, -51.5);
assert.ok(hit1 && hit1.pointsAwarded === 300, 'Top corner target should award 300 pts at x1');
assert.equal(challenge.wolfReaction(), 'celebrate');
challenge.update(1.4, 5);
assert.equal(challenge.wolfReaction(), 'arquero');
challenge.update(2, 6);
assert.equal(challenge.wolfReaction(), 'arquero');
assert.equal(audioHits, 1);

const hit2 = challenge.checkBallShot({ x: -2.65, y: 0.58, z: -52.3 }, -51.5);
assert.ok(hit2 && hit2.pointsAwarded === 400, 'Bottom corner target at x2 combo should award 400 pts');
assert.ok(challenge.score >= 700, 'Score should unlock sniper_600 medal');

challenge.onMiss();
assert.equal(challenge.combo, 1, 'Miss must reset combo to 1');

challenge.start('crossbar');
assert.equal(challenge.wolfReaction(), 'arquero');
const barHit = challenge.checkBallShot({ x: 0.5, y: 2.42, z: -52.3 }, -51.5);
assert.ok(barHit && barHit.pointsAwarded === 400, 'Crossbar hit should award 400 pts');
assert.equal(challenge.wolfReaction(), 'estrella');
challenge.update(60, 100);
assert.equal(challenge.wolfReaction(), 'arquero');

const medals = ctx.ArcadeChallengeManager.getMedals();
assert.equal(medals.find((m) => m.id === 'sniper_600').unlocked, true);
assert.equal(medals.find((m) => m.id === 'crossbar_king').unlocked, true);

// 3. GoalCelebrationDirector accessibility & anti-repeat tests
const celDir = new ctx.GoalCelebrationDirector(scene);
celDir.reduceMotion = true;
celDir.noFlash = true;
const cel = celDir.start({
  isHomeGoal: true,
  teamName: 'San Salvador Celeste',
  awayId: 'gnf',
  awayShort: 'GNF',
  awayHex: '#facc15',
  scorerName: 'T. Cardozo',
  scorerNumber: 9,
  minute: 88,
  isFirstGoal: true,
  isEqualizer: false,
  isComeback: false,
  isDecisive: true,
  isStoppageTime: false,
  scoreHome: 1,
  scoreAway: 0,
  shotDistance: 18
});
assert.ok(cel && cel.id);
const upd = celDir.update(0.016, 1.0, { x: 0, z: -40 }, { x: 0, y: 1.2, z: -52.5 });
assert.equal(upd.flashAlpha, 0, 'noFlash must suppress flashAlpha');
assert.equal(upd.timeScale, 1, 'reduceMotion must suppress slowMo');
assert.ok(Math.abs(upd.shakeOffset.x) === 0, 'reduceMotion must suppress shake');

// The first ordinary home goal hands the existing 4.1 s shot to the wolf.
const first = { isHomeGoal: true, minute: 8, isFirstGoal: true, shotDistance: 12, wolfAvailable: true };
const show = new ctx.GoalCelebrationDirector(scene);
const opening = show.start(first);
assert.equal(opening.id, 'grito_gol');
assert.equal(opening.duration, 4.1);
assert.equal(opening.cameraStyle, 'wolf_duet');
assert.equal(opening.mascotEvent, 'murguero');
assert.notEqual(show.selectCelebration(first).id, opening.id);
assert.equal(show.selectCelebration({ ...first, isHomeGoal: false }).id, 'rival_goal');
assert.equal(show.triggerInteractive(1).style, 'knee_slide');
assert.notEqual(show.current.cameraStyle, 'wolf_duet');
show.skip();
assert.ok(show.update(1 / 60, 0).done);
const classic = new ctx.GoalCelebrationDirector(scene);
assert.equal(classic.selectCelebration({ ...first, wolfAvailable: false }).cameraStyle, 'low_dutch');
classic.reduceMotion = true;
assert.equal(classic.selectCelebration(first).cameraStyle, 'low_dutch');

const wolf = new ctx.THREE.Group();
for (const key of ['bodyPivot', 'legL', 'legR', 'armL', 'armR', 'earL', 'head', 'sunglasses']) {
  wolf.userData[key] = new ctx.THREE.Group();
}
const dancer = new ctx.MascotController(wolf);
const parts = wolf.userData;
for (const fps of [30, 60]) {
  let frame = 0;
  const sample = (beat) => {
    while (frame <= Math.round(beat * 0.456 * fps)) {
      const time = frame++ / fps;
      dancer.update(1 / fps, 123 + time, { pose: 'goalDuet', danceBeat: time / 0.456 });
    }
  };
  sample(0);
  assert.equal(parts.sunglasses.visible, false);
  sample(1.5);
  assert.ok(parts.legL.rotation.x < parts.legR.rotation.x);
  assert.ok(parts.armR.rotation.z > 1);
  sample(2.5);
  assert.ok(parts.legR.rotation.x < parts.legL.rotation.x);
  assert.ok(parts.armL.rotation.z < -1);
  sample(5.5);
  assert.ok(parts.bodyPivot.position.y > 0.35);
  assert.ok(parts.sunglasses.visible);
  sample(8);
  assert.ok(parts.bodyPivot.position.y < 0.08);
  assert.ok(parts.armR.rotation.z > 1.5);
  dancer.update(1 / fps, 124, { pose: 'idle' });
  assert.equal(parts.sunglasses.visible, false);
}

// Headless match seam: real clock, AI, input, goal detection and directors.
// Stub only browser services, sound and rendering. This is not a WebGL test.
for (const name of ['afa_fixture', 'match_state', 'input_controller', 'physics_engine', 'tactical_ai', 'game_engine']) {
  vm.runInContext(fs.readFileSync(`js/${name}.js`, 'utf8'), ctx, { filename: name });
}
ctx.document = { getElementById: () => null };
ctx.navigator = { getGamepads: () => [] };
ctx.addEventListener = () => {};
ctx.AudioEngine = class {
  playKick() {}
  playPostHit() {}
  playCrowdOoh() {}
  playCrowdChantPulse() {}
  setEnabled() {}
  playWhistle() {}
  playGoalRoar() {}
  playMurgaRhythm() {}
  setCrowdDanger() {}
};
ctx.PlayerRenderer = {
  createPlayerFigure: () => ({ group: new ctx.THREE.Group() }),
  updatePose(fig, player, dt, time, phase, style) { fig.style = style; }
};
ctx.THREE.Vector3.prototype.lerp = function (v, alpha) {
  for (const k of ['x', 'y', 'z']) this[k] += (v[k] - this[k]) * alpha;
};

for (const skip of [true, false]) {
  const game = new ctx.GameEngine();
  const ms = game.matchState;
  for (const key of ['_syncAudioIcon', '_showHudForMatch', '_updateScoreboard', '_setCommentary']) {
    game[key] = () => {};
  }
  for (const key of ['matchGroup', 'camera', 'ballMesh', 'ballShadowMesh', 'dropRingMesh', 'activeRingMesh']) {
    game[key] = new ctx.THREE.Group();
  }
  game.camera.aspect = skip ? 1080 / 640 : 390 / 844;
  game.stadiumRefs = { crowdFlags: [], highwayCars: [] };
  game.celebrationDirector = new ctx.GoalCelebrationDirector(scene);
  game.mascotDirector = new ctx.MascotEventDirector();
  game.mascotController = new ctx.MascotController(wolf);
  game.mascotDirector.triggerEvent('murguero', { phase: 'LOBBY' });
  wolf.position.set(0, 0, -8);
  game.startMatch(ctx.AFA_DATA.getWeeklyMatch());
  const dt = 1 / 60;
  game._syncVisuals(dt, 0);
  assert.ok(wolf.position.x < -35, 'lobby mascot leaves the pitch before kickoff');
  assert.equal(game.mascotDirector.active, null);
  for (let i = 0; i < 40 && ms.phase === 'KICKOFF'; i++) game._stepSimulation(dt);
  assert.equal(ms.phase, 'PLAYING');
  game._syncVisuals(dt, 1);
  assert.ok(wolf.position.x < -35);
  const striker = ms.players[ms.activeHomeIndex];
  striker.z = -41;
  striker.x = 0;
  ms.lastTouchPlayerId = striker.id;
  ms.ownerPlayerId = null;
  ms.ball = { x: 2.6, y: 1.4, z: -52.48, vx: 0, vy: 0, vz: -22 };
  game.physics.stepBall(ms, dt);
  assert.equal(ms.phase, 'GOAL_CELEBRATION');
  assert.equal(game.mascotDirector.active.id, 'murguero');
  let frame = 0;
  while (frame < 260 && ms.phase === 'GOAL_CELEBRATION') {
    frame++;
    game.lastCelebrationResult = game.celebrationDirector.update(dt, frame * dt, striker, ms.ball);
    game._stepSimulation(dt);
    const ball = { ...ms.ball };
    game._syncVisuals(dt, frame * dt);
    game._updateCamera(dt, frame * dt);
    assert.deepEqual({ ...ms.ball }, ball);
    if (frame === 160) {
      assert.ok(parts.sunglasses.visible);
      assert.equal(game.playerMeshes[ms.activeHomeIndex].style, 'dance');
      assert.ok(striker.x < game.camLook.x && game.camLook.x < wolf.position.x);
      assert.ok(game.camPos.z - striker.z > (skip ? 9 : 12));
      if (skip) game.skipGoalCelebration();
    }
  }
  if (skip) assert.equal(frame, 161);
  else assert.ok(frame >= 246);
  assert.equal(ms.phase, 'KICKOFF');
  assert.equal(ms.kickoffTeam, 'away');
  assert.deepEqual([ms.scoreHome, ms.scoreAway], [1, 0]);
  assert.equal(game.mascotDirector.active, null);
  assert.equal(parts.sunglasses.visible, false);
  assert.ok(wolf.position.x < -35);

  // Run the challenge clock through a real end transition and verify that
  // Escape cannot resume a regular match behind the result card.
  const modal = { classList: new Set(['hidden']) };
  modal.classList.remove = modal.classList.delete;
  modal.classList.contains = modal.classList.has;
  const pause = { classList: { add() {}, remove() {} } };
  ctx.document.getElementById = id => {
    if (id === 'modal-challenge-end') return modal;
    if (id === 'modal-pause') return pause;
    return null;
  };
  game.togglePause();
  assert.equal(ms.phase, 'PAUSED');
  game.togglePause();
  assert.equal(ms.phase, 'KICKOFF');
  game.matchGroup.remove = () => {};
  game._updateCameraLabel = () => {};
  game.arcadeChallenge = new ctx.ArcadeChallengeManager(scene);
  const results = [];
  game.onChallengeEnd = result => results.push({ ...result });
  game.startChallenge(ctx.AFA_DATA.getWeeklyMatch(), 'crossbar');
  game.arcadeChallenge.checkBallShot({ x: 0, y: 2.42, z: -52.3 }, -51.5);
  game._syncVisuals(dt, 1);
  assert.equal(game.mascotController.currentPose, 'estrella');
  game.arcadeChallenge.update(60 - 2 * dt, 60);
  for (let i = 0; i < 4; i++) game._syncVisuals(dt, 60 + i * dt);
  assert.deepEqual(results, [{ mode: 'crossbar', score: 400, hits: 1 }]);
  game.togglePause();
  assert.equal(ms.phase, 'PAUSED');
  game.startChallenge(ctx.AFA_DATA.getWeeklyMatch(), 'crossbar');
  assert.ok(modal.classList.contains('hidden'));
  assert.equal(game.arcadeChallenge.timeLeft, 60);
  assert.equal(game.arcadeChallenge.score, 0);
  const shoot = (frames, x = 0) => {
    const count = game.arcadeChallenge.shotsTaken;
    game.input.setTouchStick(x, 0);
    game.input.setTouchButton('shoot', true);
    for (let i = 0; i < frames; i++) game._stepSimulation(dt);
    game.input.setTouchButton('shoot', false);
    game._stepSimulation(dt);
    assert.equal(ms.ownerPlayerId, null);
    for (let i = 0; i < 150; i++) game._stepSimulation(dt);
    assert.equal(ms.ownerPlayerId, ms.players[ms.activeHomeIndex].id, 'next shot is ready');
    assert.equal(ms.phase, 'PLAYING');
    assert.equal(game.arcadeChallenge.shotsTaken, count + 1);
    assert.deepEqual([ms.scoreHome, ms.scoreAway], [0, 0]);
  };
  shoot(14);
  assert.equal(game.arcadeChallenge.score, 0);
  shoot(32);
  shoot(34);
  assert.equal(game.arcadeChallenge.score, 1200);
  assert.equal(game.arcadeChallenge.hits, 2);
  shoot(43);
  assert.equal(game.arcadeChallenge.combo, 1);
  game.startChallenge(ctx.AFA_DATA.getWeeklyMatch(), 'targets');
  shoot(24, 1);
  shoot(6, -1);
  assert.equal(game.arcadeChallenge.score, 700);
  // Sweep short taps through full power in both modes.
  for (const mode of ['targets', 'crossbar']) {
    game.startChallenge(ctx.AFA_DATA.getWeeklyMatch(), mode);
    for (let frames = 1; frames <= 48; frames++) shoot(frames, (frames % 3) - 1);
    assert.equal(game.arcadeChallenge.shotsTaken, 48);
  }
  const beforePause = JSON.stringify(ms.ball);
  const beforeTime = game.arcadeChallenge.timeLeft;
  game.togglePause();
  for (let i = 0; i < 120; i++) {
    game._stepSimulation(dt);
    game._syncVisuals(dt, i * dt);
  }
  assert.equal(JSON.stringify(ms.ball), beforePause);
  assert.equal(game.arcadeChallenge.timeLeft, beforeTime);
  game.togglePause();
  game._syncVisuals(dt, 3);
  assert.ok(game.arcadeChallenge.timeLeft < beforeTime);
  ctx.document.getElementById = () => null;
}
console.log('FUN_SYSTEMS_TEST_PASS: mascot, challenges, medals, celebrations and goal handoff.');
