/**
 * GameEngine — Core 3D Match Loop, 60Hz Fixed Timestep, Cameras, Set Pieces & Penalties
 */
(function (global) {
  'use strict';

  const FIXED_DT = 1 / 60;
  const MURGA_BEAT = 4 * 0.114; // Four sixteenths in AudioEngine.playMurgaRhythm.

  class GameEngine {
    constructor() {
      this.scene = null;
      this.camera = null;
      this.renderer = null;
      this.hemiLight = null;
      this.sunLight = null;
      this.stadiumRefs = null;

      this.audio = new global.AudioEngine();
      this.matchState = new global.MatchState();
      this.input = new global.InputController();
      this.physics = new global.PhysicsEngine({
        onGoal: (team) => this._handleGoal(team),
        onOut: (info) => this._handleOutOfBounds(info),
        onPostHit: () => {
          this.goalClips?.markPost();
          this.audio.playPostHit();
          this.audio.playCrowdOoh();
          this.crowdFrustrationTimer = 1.6;
          this._triggerMicroShake(0.42);
          const shooter = this.matchState.players.find((pl) => pl.id === this.matchState.lastTouchPlayerId);
          if (shooter) shooter.frustratedTimer = 1.45;
        },
        onKick: (power, isShot) => {
          this.goalClips?.markKick(this.matchState, isShot);
          this.audio.playKick(power, isShot);
          if (isShot && power > 0.72) this._triggerMicroShake(0.18);
        }
      });
      this.ai = new global.TacticalAI(this.physics);
      this.crowdSystem = global.CrowdSystem ? new global.CrowdSystem() : null;
      this.celebrationDirector = null;
      this.mascotController = null;
      this.mascotDirector = null;
      this.arcadeChallenge = null;

      this.graphicsQuality = 'auto';
      this.assistMode = 'standard'; // 'easy' | 'standard'
      this.reduceMotion = false;
      this.noFlash = false;
      this.showPerfHud = false;
      this.isTraining = false;
      this.challengeModeActive = false;
      this._challengeResetTimer = 0;
      this._lastMascotEventId = null;
      this._mascotEventsSeen = 0;
      this.microShakeTimer = 0;
      this.microShakeAmp = 0;
      this.lastCelebrationResult = { done: true, timeScale: 1, shakeOffset: { x: 0, y: 0 }, wave: false };
      this.fpsCounter = { frames: 0, lastTime: performance.now(), fps: 60 };
      this.contextLost = false;

      // 2.5s circular replay buffer (150 physics frames @ 60Hz)
      this.replayBuffer = [];
      this.activeReplayFrames = [];
      this.celebrationScorerId = null;
      this.celebrationTeammateIds = [];
      this.celebrationTarget = { x: 0, z: -48 };

      this.currentFixture = null;
      this.kitInfo = null;
      this.cameraMode = 'broadcast'; // 'broadcast' | 'tactical' | 'pro' | 'free' | 'tribuna'
      this.tribunaSectorIndex = 0;
      this.tribunaKeys = ['popular_norte', 'platea_baja', 'platea_alta', 'preferencial', 'palcos_vip', 'popular_sur', 'codo_noroeste', 'drone_aereo'];
      this.starterNumber = 9;
      this.hitStopTimer = 0;
      this.crowdFrustrationTimer = 0;
      this._refState = { x: 6, z: 0, vx: 0, vz: 0, rotY: 0, animPhase: 0 };

      this.camPos = new THREE.Vector3(-52, 21.5, 0);
      this.camLook = new THREE.Vector3(0, 1.0, 0);

      this.playerMeshes = [];
      this.refMesh = null;
      this.ballMesh = null;
      this.ballShadowMesh = null;
      this.dropRingMesh = null;
      this.activeRingMesh = null;
      this.activeArrowMesh = null;
      this.matchGroup = null;

      this.simAccum = 0;
      this.lastFrameTime = performance.now();
      this.scoreboardTimer = 0;
      this.minimapDots = [];

      this.input.onPauseCallback = () => {
        if (this.matchState.phase === 'PLAYING' || this.matchState.phase === 'KICKOFF' || this.matchState.phase === 'SET_PIECE') {
          this.togglePause();
        } else if (this.matchState.phase === 'PAUSED') {
          this.togglePause();
        }
      };
      this.input.onCameraCycleCallback = () => {
        if (this.matchState.phase !== 'LOBBY') {
          this.cycleCameraMode();
        }
      };
    }

    init(containerId = 'canvas-container') {
      const container = document.getElementById(containerId);
      if (typeof THREE === 'undefined') {
        if (container) {
          container.innerHTML = '<div style="color:#f8fafc;padding:24px;font-family:sans-serif">No se pudo cargar Three.js desde CDN. Verificá tu conexión a internet y recargá la página.</div>';
        }
        return;
      }

      this.scene = new THREE.Scene();
      this.scene.fog = new THREE.FogExp2(0x4a2346, 0.0022);

      const w = container.clientWidth || window.innerWidth || 1280;
      const h = container.clientHeight || window.innerHeight || 720;
      this.camera = new THREE.PerspectiveCamera(58, w / h, 0.5, 900);
      this.camPos.set(-51, 25.5, 0);
      this.camera.position.copy(this.camPos);

      try {
        this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      } catch (e1) {
        try {
          this.renderer = new THREE.WebGLRenderer({ antialias: false });
        } catch (e2) {
          if (container) {
            container.innerHTML = '<div style="color:#f8fafc;padding:24px;font-family:sans-serif">WebGL no está disponible en este navegador o pestaña.</div>';
          }
          return;
        }
      }
      this.renderer.setSize(w, h);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.shadowMap.enabled = false;
      if (THREE.ACESFilmicToneMapping !== undefined) {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.02;
      }
      container.appendChild(this.renderer.domElement);

      // WebGL context loss & restoration resilience
      this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.contextLost = true;
        this._setCommentary('Contexto WebGL pausado — restaurando gráficos...');
      }, false);
      this.renderer.domElement.addEventListener('webglcontextrestored', () => {
        this.contextLost = false;
        this.applyGraphicsQuality(this.graphicsQuality);
        this._setCommentary('Gráficos WebGL restaurados correctamente.');
      }, false);

      const ambientLight = new THREE.AmbientLight(0xffffff, 0.16);
      this.scene.add(ambientLight);

      this.hemiLight = new THREE.HemisphereLight(0xfda4af, 0x1e293b, 0.48);
      this.scene.add(this.hemiLight);

      this.sunLight = new THREE.DirectionalLight(0xfb923c, 0.88);
      this.sunLight.position.set(-120, 46, -35);
      this.scene.add(this.sunLight);

      this.stadiumRefs = global.StadiumBuilder.buildAll(this.scene, {
        scene: this.scene,
        hemiLight: this.hemiLight,
        sunLight: this.sunLight
      });
      if (global.StadiumBuilder && global.StadiumBuilder.setSkyMode) {
        global.StadiumBuilder.setSkyMode('sunset');
      }

      if (this.crowdSystem) {
        this.crowdSystem.registerInstancedCrowd(this.stadiumRefs.bowlCrowdMesh);
        this.crowdSystem.registerInstancedCrowd(this.stadiumRefs.plateaCrowdMesh);
        if (this.stadiumRefs.crowdFlags) {
          this.crowdSystem.setAwayFlags(this.stadiumRefs.crowdFlags.filter((f) => f.isAway));
        }
        if (this.stadiumRefs.wolfMascot && global.MascotController && global.MascotEventDirector) {
          this.mascotController = new global.MascotController(this.stadiumRefs.wolfMascot);
          this.mascotDirector = new global.MascotEventDirector();
          this.crowdSystem.setMascot(null);
        } else if (this.stadiumRefs.wolfMascot) {
          this.crowdSystem.setMascot(this.stadiumRefs.wolfMascot);
        }
        this.applyGraphicsQuality('auto');
      }
      if (global.ArcadeChallengeManager) {
        this.arcadeChallenge = new global.ArcadeChallengeManager(this.scene, this.audio);
      }
      if (this.physics) {
        this.physics.onNetHit = (goalZ, ix, iy, strength) => {
          if (global.StadiumBuilder && global.StadiumBuilder.deformGoalNet) {
            global.StadiumBuilder.deformGoalNet(goalZ, ix, iy, strength);
          }
          if (this.audio && this.audio.playNetSwish) {
            this.audio.playNetSwish(strength);
          }
        };
      }
      if (global.GoalCelebrationDirector) {
        this.celebrationDirector = new global.GoalCelebrationDirector(this.scene);
      }

      this._createBallAndIndicators();

      window.addEventListener('resize', () => this._onResize());
      this._startLoop();
    }

    _onResize() {
      if (!this.camera || !this.renderer) return;
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    _createBallAndIndicators() {
      this.matchGroup = new THREE.Group();
      this.scene.add(this.matchGroup);

      // Football with pentagon pattern canvas texture
      const bCanvas = document.createElement('canvas');
      bCanvas.width = 128;
      bCanvas.height = 64;
      const bCtx = bCanvas.getContext('2d');
      bCtx.fillStyle = '#ffffff';
      bCtx.fillRect(0, 0, 128, 64);
      bCtx.fillStyle = '#0f172a';
      for (let x = 8; x < 128; x += 28) {
        for (let y = 10; y < 64; y += 26) {
          bCtx.beginPath();
          bCtx.arc(x + (y % 20 ? 8 : 0), y, 6, 0, Math.PI * 2);
          bCtx.fill();
        }
      }
      const ballTex = new THREE.CanvasTexture(bCanvas);

      this.ballMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.35, 16, 16),
        new THREE.MeshLambertMaterial({ map: ballTex })
      );
      this.matchGroup.add(this.ballMesh);

      // Ball trail VFX for high-power shots
      this.ballTrailPoints = [];
      for (let i = 0; i < 6; i++) {
        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(0.24 - i * 0.03, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 - i * 0.06, depthWrite: false })
        );
        dot.visible = false;
        this.matchGroup.add(dot);
        this.ballTrailPoints.push(dot);
      }

      this.ballShadowMesh = new THREE.Mesh(
        new THREE.CircleGeometry(0.46, 14),
        new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false })
      );
      this.ballShadowMesh.rotation.x = -Math.PI / 2;
      this.ballShadowMesh.position.y = 0.03;
      this.matchGroup.add(this.ballShadowMesh);

      // Aerial drop indicator ring
      this.dropRingMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 0.78, 24),
        new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false })
      );
      this.dropRingMesh.rotation.x = -Math.PI / 2;
      this.dropRingMesh.position.y = 0.05;
      this.dropRingMesh.visible = false;
      this.matchGroup.add(this.dropRingMesh);

      // Penalty aiming target ring inside North goal
      this.penaltyAimMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.32, 0.48, 24),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false })
      );
      this.penaltyAimMesh.position.set(0, 1.15, -52.2);
      this.penaltyAimMesh.visible = false;
      this.matchGroup.add(this.penaltyAimMesh);

      // Active player celeste cursor ring + direction arrow
      this.activeRingMesh = new THREE.Mesh(
        new THREE.RingGeometry(0.68, 0.92, 28),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false })
      );
      this.activeRingMesh.rotation.x = -Math.PI / 2;
      this.activeRingMesh.position.y = 0.05;
      this.matchGroup.add(this.activeRingMesh);

      const arrowShape = new THREE.ConeGeometry(0.24, 0.55, 4);
      arrowShape.rotateX(Math.PI / 2);
      this.activeArrowMesh = new THREE.Mesh(
        arrowShape,
        new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
      );
      this.activeArrowMesh.position.set(0, 0.14, 1.15);
      this.activeRingMesh.add(this.activeArrowMesh);
    }

    _buildPlayersForFixture(fixture) {
      // Clear and dispose previous player meshes cleanly (zero GPU material leaks)
      this.playerMeshes.forEach((pm) => {
        this.matchGroup.remove(pm.group);
        if (global.PlayerRenderer && global.PlayerRenderer.disposePlayerFigure) {
          global.PlayerRenderer.disposePlayerFigure(pm);
        }
      });
      this.playerMeshes = [];
      if (this.refMesh) {
        this.matchGroup.remove(this.refMesh.group);
        if (global.PlayerRenderer && global.PlayerRenderer.disposePlayerFigure) {
          global.PlayerRenderer.disposePlayerFigure(this.refMesh);
        }
        this.refMesh = null;
      }

      this.kitInfo = global.AFA_DATA.resolveKitColors(fixture.opponent);
      if (this.crowdSystem && this.crowdSystem.setAwayColors) {
        this.crowdSystem.setAwayColors(this.kitInfo.shirt, this.kitInfo.secondary);
      }
      this.matchState.players = [];
      let idCounter = 0;

      // 11 Gimnasia players (camiseta albiceleste a bastones + dorsal)
      global.AFA_DATA.GYE_SQUAD.forEach((sq) => {
        const isGK = sq.role === 'GK';
        const fig = global.PlayerRenderer.createPlayerFigure({
          primaryColor: isGK ? global.AFA_DATA.GYE_CLUB.gkColor : global.AFA_DATA.GYE_CLUB.shirtColor,
          secondaryColor: isGK ? 0x064e3b : global.AFA_DATA.GYE_CLUB.secondaryColor,
          shortsColor: global.AFA_DATA.GYE_CLUB.shortsColor,
          sockColor: global.AFA_DATA.GYE_CLUB.sockColor || 0x0284c7,
          number: sq.number,
          role: sq.role,
          striped: !isGK
        });
        fig.group.position.set(sq.baseX, 0, sq.baseZ);
        this.matchGroup.add(fig.group);
        this.playerMeshes.push(fig);

        this.matchState.players.push({
          id: idCounter++,
          team: 'home',
          number: sq.number,
          name: sq.name,
          role: sq.role,
          baseX: sq.baseX,
          baseZ: sq.baseZ,
          x: sq.baseX,
          z: sq.baseZ,
          vx: 0,
          vz: 0,
          rotY: Math.PI, // Facing -Z (opponent goal)
          speed: sq.speed,
          stamina: 1.0,
          pickupCooldown: 0,
          tackleCooldown: 0,
          tackleTimer: 0,
          aiDecisionTimer: 0,
          aiState: 'IDLE'
        });
      });

      // 11 Opponent players (colores reales + anti-choque)
      fixture.opponent.squad.forEach((sq) => {
        const isGK = sq.role === 'GK';
        const fig = global.PlayerRenderer.createPlayerFigure({
          primaryColor: isGK ? this.kitInfo.gk : this.kitInfo.shirt,
          secondaryColor: isGK ? 0x0f172a : this.kitInfo.secondary,
          shortsColor: this.kitInfo.shorts,
          sockColor: isGK ? this.kitInfo.gk : this.kitInfo.shirt,
          number: sq.number,
          role: sq.role,
          striped: !isGK
        });
        fig.group.position.set(sq.baseX, 0, sq.baseZ);
        this.matchGroup.add(fig.group);
        this.playerMeshes.push(fig);

        this.matchState.players.push({
          id: idCounter++,
          team: 'away',
          number: sq.number,
          name: sq.name,
          role: sq.role,
          baseX: sq.baseX,
          baseZ: sq.baseZ,
          x: sq.baseX,
          z: sq.baseZ,
          vx: 0,
          vz: 0,
          rotY: 0, // Facing +Z (Gimnasia goal)
          speed: sq.speed,
          stamina: 1.0,
          pickupCooldown: 0,
          tackleCooldown: 0,
          tackleTimer: 0,
          aiDecisionTimer: 0,
          aiState: 'IDLE'
        });
      });

      // Referee
      this.refMesh = global.PlayerRenderer.createPlayerFigure({
        primaryColor: 0xf97316,
        secondaryColor: 0x0f172a,
        shortsColor: 0x0f172a,
        sockColor: 0x0f172a,
        number: 0,
        role: 'REF',
        striped: false
      });
      this.refMesh.group.position.set(6, 0, 0);
      this.matchGroup.add(this.refMesh.group);

      this._initMinimapDots();
    }

    _initMinimapDots() {
      const container = document.getElementById('minimap-players-layer');
      if (!container) return;
      container.innerHTML = '';
      this.minimapDots = [];

      const awayHex = this.kitInfo ? this.kitInfo.hex : '#facc15';
      this.matchState.players.forEach((p, idx) => {
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('r', p.role === 'GK' ? '3.3' : '3.0');
        c.setAttribute('fill', p.team === 'home' ? '#38bdf8' : awayHex);
        c.setAttribute('stroke', idx === this.matchState.activeHomeIndex ? '#ffffff' : '#0f172a');
        c.setAttribute('stroke-width', idx === this.matchState.activeHomeIndex ? '1.8' : '0.8');
        container.appendChild(c);
        this.minimapDots.push(c);
      });
    }

    startMatch(fixture, options = {}) {
      this.goalClips?.reset();
      this.currentFixture = fixture;
      this.matchState.reset({
        phase: 'KICKOFF',
        halfDurationRealSec: options.halfDurationRealSec || 180,
        difficulty: options.difficulty || 'nacional',
        matchId: fixture.id
      });

      if (options.skyMode) {
        global.StadiumBuilder.setSkyMode(options.skyMode);
      }
      this.starterNumber = options.starterNumber || 9;

      this._buildPlayersForFixture(fixture);
      this._setupKickoff('home');

      this.audio.setEnabled(true);
      this._syncAudioIcon();
      this.audio.playWhistle('double');

      this._updateScoreboard(false);
      this.isTraining = !!options.isTraining;
      this._setCommentary(
        this.isTraining
          ? 'MODO ENTRENAMIENTO • Practicá pases y remates al arco sin reloj • Volvé al Lobby cuando quieras.'
          : (this.input && this.input.controlScheme === 'pes'
            ? '¡Sacás vos! Flechas = Mover • E = Correr • S = Pase • D = Remate'
            : '¡Sacás vos! WASD/Flechas = Mover • ESPACIO = Pase • L = Remate')
      );
      this._showHudForMatch();
    }

    _triggerMicroShake(amp = 0.2) {
      if (this.reduceMotion) return;
      this.microShakeTimer = 0.16;
      this.microShakeAmp = amp;
    }

    skipGoalCelebration() {
      if (this.matchState.phase !== 'GOAL_CELEBRATION') return;
      if (this.celebrationDirector) this.celebrationDirector.skip();
      this.matchState.celebrationTimer = 0;
    }

    applyGraphicsQuality(profile) {
      let resolved = profile;
      if (profile === 'auto') {
        const cores = navigator.hardwareConcurrency || 4;
        const isMobile = /Mobi|Android/i.test(navigator.userAgent);
        resolved = isMobile || cores <= 2 ? 'low' : cores >= 6 ? 'high' : 'medium';
      }
      this.graphicsQuality = resolved;
      if (this.renderer) {
        const dpr = resolved === 'low' ? 1 : resolved === 'medium' ? Math.min(window.devicePixelRatio || 1, 1.5) : Math.min(window.devicePixelRatio || 1, 2);
        this.renderer.setPixelRatio(dpr);
      }
      if (this.crowdSystem) {
        this.crowdSystem.applyQuality(resolved);
      }
      if (this.stadiumRefs && this.stadiumRefs.smokeSystem) {
        this.stadiumRefs.smokeSystem.visible = resolved !== 'low';
      }
      return resolved;
    }

    setReduceMotion(val) {
      this.reduceMotion = !!val;
      if (this.celebrationDirector) this.celebrationDirector.reduceMotion = this.reduceMotion;
      if (this.mascotController) this.mascotController.reduceMotion = this.reduceMotion;
    }

    setAssistMode(mode) {
      this.assistMode = mode === 'easy' ? 'easy' : 'standard';
    }

    setMascotFrequency(freq) {
      if (this.mascotDirector) this.mascotDirector.setFrequency(freq);
    }

    setNoFlash(val) {
      this.noFlash = !!val;
      if (this.celebrationDirector) this.celebrationDirector.noFlash = this.noFlash;
    }

    setShowPerfHud(val) {
      this.showPerfHud = !!val;
      const el = document.getElementById('hud-perf-badge');
      if (el) el.classList.toggle('hidden', !this.showPerfHud);
    }

    triggerInteractiveCelebration(keyNum) {
      if (this.matchState.phase !== 'GOAL_CELEBRATION' || !this.celebrationDirector) return;
      const cel = this.celebrationDirector.triggerInteractive(keyNum);
      if (cel) {
        this.matchState.celebrationStyle = cel.style;
      }
    }

    nextExploreSector() {
      this.cameraMode = 'tribuna';
      this.tribunaSectorIndex = (this.tribunaSectorIndex + 1) % this.tribunaKeys.length;
      const key = this.tribunaKeys[this.tribunaSectorIndex];
      const sec = global.StadiumBuilder.STADIUM_SECTORS[key];
      const lbl = document.getElementById('explore-sector-name');
      if (lbl && sec) lbl.textContent = sec.name;
    }

    startTraining(fixture) {
      this.stopChallenge();
      this.startMatch(fixture, { difficulty: 'amateur', halfDurationRealSec: 99999, isTraining: true });
      // Move striker closer to attack for instant shooting practice
      const striker = this.matchState.players[this.matchState.activeHomeIndex];
      if (striker) {
        striker.x = 0;
        striker.z = -18;
        this.matchState.ball = { x: 0, y: 0.35, z: -18.7, vx: 0, vy: 0, vz: 0 };
        this.matchState.ownerPlayerId = striker.id;
      }
    }

    startChallenge(fixture, challengeType = 'targets') {
      this.startMatch(fixture, {
        difficulty: this.assistMode === 'easy' ? 'amateur' : 'nacional',
        halfDurationRealSec: 99999,
        isTraining: true
      });
      this.challengeModeActive = true;
      this.cameraMode = 'pro';
      this._updateCameraLabel();
      this._challengeResetTimer = 0;

      // Clear outfield clutter: keep only active home striker + away GK (Lobito Arquero joins!)
      const striker = this.matchState.players[this.matchState.activeHomeIndex] || this.matchState.players[9];
      const awayGK = this.matchState.players.find((p) => p.team === 'away' && p.role === 'GK');
      this.matchState.players.forEach((p, idx) => {
        if (p !== striker && p !== awayGK) {
          p.x = 42;
          p.z = 0;
          if (this.playerMeshes[idx]) this.playerMeshes[idx].group.visible = false;
        }
      });
      if (this.refMesh) this.refMesh.group.visible = false;
      this._resetChallengeShot();

      if (this.arcadeChallenge) {
        this.arcadeChallenge.start(challengeType);
      }
      const hud = document.getElementById('challenge-hud');
      if (hud) hud.classList.remove('hidden');
      document.getElementById('match-hud')?.classList.add('is-challenge');
      const hint = document.getElementById('ch-shot-hint');
      const bar = challengeType === 'crossbar';
      const touch = document.getElementById('touch-controls');
      const key = touch && !touch.classList.contains('hidden')
        ? 'Remate' : this.input.controlScheme === 'pes' ? 'D' : 'L/F';
      if (hint) hint.textContent = bar ? `${key} · Suelta en verde` : `${key} · Más carga, más altura`;
      document.getElementById('ch-meter-zone')?.classList.toggle('hidden', !bar);
      const endModal = document.getElementById('modal-challenge-end');
      if (endModal) endModal.classList.add('hidden');
      this._setCommentary(
        challengeType === 'crossbar'
          ? '¡DESAFÍO DEL TRAVESAÑO! Apuntá al travesaño brillante para sumar 400 pts × combo.'
          : '¡DESAFÍO DEL LOBITO! Pegale a los blancos del arco mientras Lobito intenta atajar.'
      );
    }

    _resetChallengeShot() {
      const striker = this.matchState.players[this.matchState.activeHomeIndex];
      if (striker) {
        striker.x = (Math.random() - 0.5) * 6.0;
        striker.z = -37.5;
        striker.vx = 0;
        striker.vz = 0;
        striker.rotY = Math.PI;
        this.matchState.ownerPlayerId = striker.id;
        this.matchState.possessionTeam = 'home';
        this.matchState.ball = { x: striker.x, y: 0.34, z: striker.z - 0.72, vx: 0, vy: 0, vz: 0, spinY: 0 };
        this.input.shootCharge = 0;
        this.input.isChargingShoot = false;
      }
      const awayGK = this.matchState.players.find((p) => p.team === 'away' && p.role === 'GK');
      if (awayGK) {
        awayGK.x = 0;
        awayGK.z = -51.4;
      }
      this.matchState.phase = 'PLAYING';
    }

    stopChallenge() {
      this.challengeModeActive = false;
      document.getElementById('match-hud')?.classList.remove('is-challenge');
      if (this.arcadeChallenge) this.arcadeChallenge.stop();
      const hud = document.getElementById('challenge-hud');
      if (hud) hud.classList.add('hidden');
      const endModal = document.getElementById('modal-challenge-end');
      if (endModal) endModal.classList.add('hidden');
      this.playerMeshes.forEach((pm) => { if (pm && pm.group) pm.group.visible = true; });
      if (this.refMesh) this.refMesh.group.visible = true;
    }

    startExploreStadium() {
      this.matchState.phase = 'LOBBY';
      this.cameraMode = 'tribuna';
      document.getElementById('lobby-overlay').classList.add('hidden');
      document.getElementById('match-hud').classList.add('hidden');
      document.getElementById('explore-hud').classList.remove('hidden');
    }

    exitExploreStadium() {
      document.getElementById('explore-hud').classList.add('hidden');
      document.getElementById('lobby-overlay').classList.remove('hidden');
      this.cameraMode = 'broadcast';
    }

    getPerfStats() {
      const info = this.renderer && this.renderer.info ? this.renderer.info.render : { calls: 0, triangles: 0 };
      return {
        fps: this.fpsCounter.fps,
        calls: info.calls,
        triangles: info.triangles,
        quality: this.graphicsQuality
      };
    }

    _setupKickoff(team) {
      // A lobby or halftime performance must end before the teams line up.
      this.mascotDirector?.cancel();
      this.matchState.phase = 'KICKOFF';
      this.matchState.kickoffTeam = team;
      this.matchState.kickoffTimer = 0.55;
      this.matchState.ownerPlayerId = null;
      this.matchState.ball = { x: 0, y: 0.34, z: 0, vx: 0, vy: 0, vz: 0 };

      this.matchState.players.forEach((p) => {
        p.vx = 0;
        p.vz = 0;
        p.tackleTimer = 0;
        if (p.team === 'home') {
          p.x = p.baseX;
          p.z = Math.max(team === 'home' ? 2.5 : 12.0, p.baseZ);
          p.rotY = Math.PI;
        } else {
          p.x = p.baseX;
          p.z = Math.min(team === 'away' ? -2.5 : -12.0, p.baseZ);
          p.rotY = 0;
        }
      });

      // Put starter near center spot
      const targetNum = team === 'home' ? (this.starterNumber || 9) : 9;
      const striker = this.matchState.players.find((p) => p.team === team && p.number === targetNum)
        || this.matchState.players.find((p) => p.team === team && p.role === 'FW');
      if (striker) {
        striker.x = 0;
        striker.z = team === 'home' ? 0.65 : -0.65;
        if (team === 'home') {
          this.matchState.activeHomeIndex = this.matchState.players.indexOf(striker);
        }
      }
    }

    _handleGoal(scoringTeam) {
      if (this.matchState.phase !== 'PLAYING') return;
      // The arcade round settles each shot once, after the physics step.
      if (this.challengeModeActive) return;
      this.matchState.phase = 'GOAL_CELEBRATION';
      this.matchState.lastGoalTeam = scoringTeam;
      this.matchState.ownerPlayerId = null;

      // Freeze 2.5s replay buffer snapshot for slow-mo replay celebrations
      this.activeReplayFrames = this.replayBuffer.slice(-135);

      const prevHome = this.matchState.scoreHome;
      const prevAway = this.matchState.scoreAway;

      const brand = global.BrandRegistry ? global.BrandRegistry.getActiveBrand() : null;
      const homeName = brand ? brand.homeClub.name : 'San Salvador Celeste';
      if (scoringTeam === 'home') {
        this.matchState.scoreHome += 1;
        this.audio.playWhistle('short');
        this._setCommentary(`¡GOOOOL DE ${homeName.toUpperCase()}! Explota la Popular Norte (${this.matchState.scoreHome} - ${this.matchState.scoreAway}).`);
        if (this.arcadeChallenge) {
          this.arcadeChallenge.unlockMedal('first_goal');
          if (this.matchState.scoreHome >= 3) this.arcadeChallenge.unlockMedal('hat_trick');
        }
      } else {
        this.matchState.scoreAway += 1;
        this.crowdFrustrationTimer = 2.4;
        this.audio.playWhistle('short');
        this._setCommentary(`Gol de ${this.currentFixture.opponent.name}. El marcador queda ${this.matchState.scoreHome} - ${this.matchState.scoreAway}.`);
      }
      if (!this.reduceMotion) this.hitStopTimer = 0.045;

      const scorer = this.matchState.players.find((p) => p.id === this.matchState.lastTouchPlayerId && p.team === scoringTeam)
        || this.matchState.players.find((p) => p.team === scoringTeam && p.role === 'FW')
        || this.matchState.players[9];
      this.matchState.lastScorerName = scorer ? scorer.name : 'Jugador';
      this.celebrationScorerId = scorer ? scorer.id : null;

      // Pick 3 nearest teammates to sprint & celebrate with the scorer
      if (scorer) {
        const mates = this.matchState.players
          .filter((p) => p.team === scoringTeam && p.id !== scorer.id && p.role !== 'GK')
          .map((p) => ({ id: p.id, d: Math.hypot(p.x - scorer.x, p.z - scorer.z) }))
          .sort((a, b) => a.d - b.d)
          .slice(0, 3);
        this.celebrationTeammateIds = mates.map((m) => m.id);
        this.celebrationTarget = {
          x: scorer.x >= 0 ? 32.5 : -32.5,
          z: scoringTeam === 'home' ? -49.5 : 49.5
        };
      } else {
        this.celebrationTeammateIds = [];
      }

      // Tag players for celebration vs frustration poses
      this.matchState.players.forEach((p) => { p.celebratingTeam = scoringTeam; });

      if (this.celebrationDirector) {
        const clk = this.matchState.getDisplayClock();
        const isFirstGoal = prevHome === 0 && prevAway === 0;
        const isEqualizer = this.matchState.scoreHome === this.matchState.scoreAway;
        const isComeback = scoringTeam === 'home' && prevHome < prevAway && this.matchState.scoreHome >= this.matchState.scoreAway;
        const isDecisive = Math.abs(this.matchState.scoreHome - this.matchState.scoreAway) <= 1;
        const cel = this.celebrationDirector.start({
          isHomeGoal: scoringTeam === 'home',
          wolfAvailable: !!(scorer && this.mascotController && this.mascotDirector
            && this.mascotDirector.getFrequency() !== 'off'),
          teamName: scoringTeam === 'home' ? homeName : this.currentFixture.opponent.name,
          awayId: this.currentFixture.opponent.id,
          awayShort: this.currentFixture.opponent.shortName,
          awayHex: this.kitInfo ? this.kitInfo.hex : '#facc15',
          scorerName: scorer ? scorer.name : 'Jugador',
          scorerNumber: scorer ? scorer.number : 9,
          minute: Math.max(1, clk.mins),
          isFirstGoal,
          isEqualizer,
          isComeback,
          isDecisive,
          isStoppageTime: clk.mins >= 90,
          scoreHome: this.matchState.scoreHome,
          scoreAway: this.matchState.scoreAway,
          shotDistance: scorer ? Math.hypot(scorer.x, (scoringTeam === 'home' ? -52.5 : 52.5) - scorer.z) : 14
        });
        this.matchState.celebrationTimer = cel.duration;
        this.matchState.celebrationStyle = cel.style;
        this.audio.playGoalRoar(scoringTeam === 'home', cel.audioCue || 'stadium');
        if (scoringTeam === 'home' && this.mascotDirector && (cel.lobitoPose || cel.mascotBoost)) {
          this.mascotDirector.triggerEvent(cel.mascotEvent || cel.lobitoPose || 'estrella', {
            phase: 'GOAL_CELEBRATION',
            celebrationActive: true,
            challengeActive: false,
            force: true
          });
        }
      } else {
        this.matchState.celebrationTimer = 4.2;
        this.audio.playGoalRoar(scoringTeam === 'home', 'stadium');
      }

      this._updateScoreboard(true);
    }

    _handleOutOfBounds(info) {
      if (this.matchState.phase !== 'PLAYING' || this.challengeModeActive) return;
      const lastTeam = this.matchState.lastTouchTeam || 'home';
      const restartTeam = lastTeam === 'home' ? 'away' : 'home';

      let type = 'THROW_IN';
      let rx = info.x;
      let rz = info.z;

      if (info.type === 'ENDLINE') {
        if (info.endSide === 'north') {
          // North endline (away defends North)
          if (lastTeam === 'away') {
            type = 'CORNER';
            rx = info.x >= 0 ? 34.4 : -34.4;
            rz = -51.8;
            const homeName = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().homeClub.name : 'Los Cerros';
            this._setCommentary(`Tiro de esquina para ${restartTeam === 'home' ? homeName : this.currentFixture.opponent.name}.`);
          } else {
            type = 'GOAL_KICK';
            rx = info.x >= 0 ? 5.5 : -5.5;
            rz = -47.5;
            // Near-miss home shot -> striker frustration + crowd gasp!
            if (Math.abs(info.x) < 9.5) {
              this.audio.playCrowdOoh();
              this.crowdFrustrationTimer = 1.5;
              const shooter = this.matchState.players.find((pl) => pl.id === this.matchState.lastTouchPlayerId);
              if (shooter) shooter.frustratedTimer = 1.35;
              this._setCommentary('¡Uuuuh! Pasó muy cerca del palo. Saque de arco.');
            } else {
              this._setCommentary('Saque de arco.');
            }
          }
        } else {
          // South endline (home defends South)
          if (lastTeam === 'home') {
            type = 'CORNER';
            rx = info.x >= 0 ? 34.4 : -34.4;
            rz = 51.8;
            this._setCommentary(`Córner para ${this.currentFixture.opponent.name}.`);
          } else {
            type = 'GOAL_KICK';
            rx = info.x >= 0 ? 5.5 : -5.5;
            rz = 47.5;
            const gkName = global.AFA_DATA && global.AFA_DATA.GYE_SQUAD ? global.AFA_DATA.GYE_SQUAD[0].name : 'el arquero';
            this._setCommentary(`Saque de arco para ${gkName}.`);
          }
        }
      } else {
        const homeName = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().homeClub.name : 'Los Cerros';
        this._setCommentary(`Lateral para ${restartTeam === 'home' ? homeName : this.currentFixture.opponent.name}.`);
      }

      this.audio.playWhistle('short');
      this.matchState.phase = 'SET_PIECE';
      this.matchState.ownerPlayerId = null;
      this.matchState.ball = { x: rx, y: 0.34, z: rz, vx: 0, vy: 0, vz: 0 };
      this.matchState.setPiece = { type, team: restartTeam, x: rx, z: rz, timer: 1.0 };

      // Position taker (and clear opposing strikers out of the penalty area on GOAL_KICK!)
      const taker = this._findNearestPlayerOfTeam(restartTeam, rx, rz, type === 'GOAL_KICK');
      if (type === 'GOAL_KICK') {
        this.matchState.players.forEach((p) => {
          if (p.team !== restartTeam) {
            if (restartTeam === 'home' && p.z > 30) p.z = 30;
            if (restartTeam === 'away' && p.z < -30) p.z = -30;
          }
        });
      }
      if (taker) {
        taker.x = rx;
        taker.z = rz;
        if (restartTeam === 'home') {
          if (taker.role !== 'GK') {
            this.matchState.activeHomeIndex = this.matchState.players.indexOf(taker);
          } else {
            const outfield = this.matchState.players.find((p) => p.team === 'home' && p.role !== 'GK');
            if (outfield) this.matchState.activeHomeIndex = this.matchState.players.indexOf(outfield);
          }
        }
      }
    }

    _findNearestPlayerOfTeam(team, x, z, allowGK = false) {
      let best = null;
      let bestDist = Infinity;
      for (const p of this.matchState.players) {
        if (p.team !== team) continue;
        if (!allowGK && p.role === 'GK') continue;
        if (allowGK && p.role === 'GK') return p;
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bestDist) {
          bestDist = d;
          best = p;
        }
      }
      return best;
    }

    _stepSimulation(dt) {
      const ms = this.matchState;

      if (this.mascotDirector) {
        const realSec = (ms.phase === 'LOBBY' || ms.phase === 'HALFTIME')
          ? (typeof performance !== 'undefined' ? performance.now() * 0.001 : ms.elapsedRealSec)
          : ms.elapsedRealSec;
        this.mascotDirector.update(dt, {
          phase: ms.phase,
          elapsedRealSec: realSec,
          celebrationActive: ms.phase === 'GOAL_CELEBRATION',
          challengeActive: this.challengeModeActive
        });
      }

      if (ms.phase === 'LOBBY' || ms.phase === 'PAUSED' || ms.phase === 'HALFTIME' || ms.phase === 'FULLTIME') {
        return;
      }

      if (ms.phase === 'PENALTIES') {
        this._stepPenalties(dt);
        return;
      }

      if (ms.phase === 'KICKOFF') {
        ms.kickoffTimer -= dt;
        if (ms.kickoffTimer <= 0) {
          ms.phase = 'PLAYING';
          const kickoffStriker = ms.players.find((p) => p.team === ms.kickoffTeam && p.number === 9);
          if (kickoffStriker) {
            ms.ownerPlayerId = kickoffStriker.id;
            ms.possessionTeam = ms.kickoffTeam;
            kickoffStriker.stealCooldown = 0.9;
          }
          this.audio.playWhistle('short');
        }
        return;
      }

      if (ms.phase === 'SET_PIECE' && ms.setPiece) {
        ms.setPiece.timer -= dt;
        if (ms.setPiece.timer <= 0) {
          const sp = ms.setPiece;
          const taker = this._findNearestPlayerOfTeam(sp.team, sp.x, sp.z, sp.type === 'GOAL_KICK');
          if (taker) {
            if (sp.type === 'GOAL_KICK' && this.ai.executeGoalkeeperDistribution) {
              this.ai.executeGoalkeeperDistribution(ms, taker);
            } else {
              const target = this.ai.findPassTarget(taker, ms.players, 0, sp.team === 'home' ? -1 : 1);
              this.ai.executePass(ms, taker, target, sp.type === 'CORNER');
            }
          }
          ms.setPiece = null;
          ms.phase = 'PLAYING';
        }
        return;
      }

      if (ms.phase === 'GOAL_CELEBRATION') {
        this.physics.stepBall(ms, dt);
        this._stepCelebrationChoreography(dt);
        ms.celebrationTimer -= dt;
        if (ms.celebrationTimer <= 0) {
          if (this.celebrationDirector) this.celebrationDirector.stop();
          const nextKickoff = ms.lastGoalTeam === 'home' ? 'away' : 'home';
          this._setupKickoff(nextKickoff);
          this._updateScoreboard(false);
        }
        return;
      }

      // PLAYING phase
      ms.elapsedRealSec += dt;
      if (ms.elapsedRealSec >= ms.halfDurationRealSec) {
        if (ms.half === 1) {
          ms.phase = 'HALFTIME';
          this.audio.playWhistle('double');
          this._showOverlayModal('halftime');
          return;
        } else {
          ms.phase = 'FULLTIME';
          this.audio.playWhistle('fulltime');
          this._showOverlayModal('fulltime');
          return;
        }
      }

      // Track possession ticks
      if (ms.possessionTeam === 'home') ms.stats.homePossessionTicks += 1;
      else if (ms.possessionTeam === 'away') ms.stats.awayPossessionTicks += 1;

      // Dynamic crowd danger based on ball proximity to goals
      const distToAnyGoal = Math.min(Math.abs(ms.ball.z + 52.5), Math.abs(ms.ball.z - 52.5));
      const danger = Math.max(0, 1 - distToAnyGoal / 32);
      this.audio.setCrowdDanger(danger);
      if (ms.ball.z < -18 && this.audio.playCrowdChantPulse) {
        this.audio.playCrowdChantPulse(Math.max(0, 1 - Math.abs(ms.ball.z + 52.5) / 34));
      }

      // Challenge mode fast-shot loop
      if (this.challengeModeActive && this.arcadeChallenge) {
        this._stepChallenge(dt);
        return;
      }

      // Process human input
      this._stepHumanPlayer(dt);

      // Process 21 AI players
      this.ai.update(ms, dt, this.currentFixture ? this.currentFixture.opponent : null);

      // Ball physics & player collisions
      if (ms.ball.gkPuntGraceTimer > 0) {
        ms.ball.gkPuntGraceTimer = Math.max(0, ms.ball.gkPuntGraceTimer - dt);
      }
      this.physics.stepBall(ms, dt);
      this.physics.resolvePlayerCollisions(ms.players);

      // Ball pickup / steal / GK save check
      this._resolveBallOwnership();

      // Record frame into 2.5s circular replay buffer
      this.replayBuffer.push({
        ball: { x: ms.ball.x, y: ms.ball.y, z: ms.ball.z },
        players: ms.players.map((pl) => ({
          x: pl.x,
          z: pl.z,
          rotY: pl.rotY,
          vx: pl.vx,
          vz: pl.vz,
          diveTimer: pl.diveTimer || 0,
          diveDir: pl.diveDir || 0,
          kickAnimTimer: pl.kickAnimTimer || 0
        }))
      });
      if (this.replayBuffer.length > 150) this.replayBuffer.shift();
    }

    _stepChallenge(dt) {
      const ms = this.matchState;
      const ready = ms.ownerPlayerId !== null;
      const charge = this.input.shootCharge;
      const frame = this.input.sample(dt, 'pro', ready);
      if (this._challengeResetTimer > 0) {
        // Let the ball finish its flight without scoring the same shot again.
        this.physics.stepBall(ms, dt);
        this._challengeResetTimer = Math.max(0, this._challengeResetTimer - dt);
        if (!this._challengeResetTimer) this._resetChallengeShot();
        return;
      }

      // A fixed shooting spot: aim horizontally and use the full charge range for height.
      const striker = ms.players[ms.activeHomeIndex];
      const ball = ms.ball;
      if (ready) {
        const dx = frame.moveX * 2.8 - ball.x;
        const distance = 52.5 + ball.z;
        striker.rotY = Math.atan2(dx, -distance);
        if (!frame.shootTriggered) return;
        const speed = 30;
        this.physics.kickBall(ms, striker, dx * speed / distance, 5 + 6 * charge, -speed, true);
        this.playerMeshes[ms.activeHomeIndex].kickTimer = 0.34;
        ms.stats.homeShots++;
      }

      const keeper = ms.players.find(p => p.team === 'away' && p.role === 'GK');
      if (keeper) this.ai._updateGoalkeeper(ms, keeper, dt, this.ai.getTuning('amateur'));
      const prevZ = ball.z;
      this.physics.stepBall(ms, dt);
      const result = this.arcadeChallenge.resolveShot(ball, prevZ);
      if (!result) return;
      this._challengeResetTimer = 0.7;
      if (result.hit) this._setCommentary(`¡${result.label}! +${result.pointsAwarded} pts`);
    }

    _stepCelebrationChoreography(dt) {
      const ms = this.matchState;
      const res = this.lastCelebrationResult || {};
      if (res.replayActive) return;

      const scorer = ms.players.find((p) => p.id === this.celebrationScorerId);
      if (!scorer) return;
      const style = res.scorerStyle || ms.celebrationStyle || 'grito';
      const mateBehavior = res.teammateBehavior || 'huddle';

      // Scorer dynamic choreography movement
      if (style === 'corner' || mateBehavior === 'corner_rush') {
        const tx = this.celebrationTarget.x;
        const tz = this.celebrationTarget.z;
        const dx = tx - scorer.x;
        const dz = tz - scorer.z;
        const d = Math.hypot(dx, dz);
        if (d > 1.8) {
          scorer.vx = (dx / d) * 7.8;
          scorer.vz = (dz / d) * 7.8;
          scorer.x += scorer.vx * dt;
          scorer.z += scorer.vz * dt;
          scorer.rotY = Math.atan2(dx, dz);
        } else {
          scorer.vx = 0;
          scorer.vz = 0;
          scorer.rotY = Math.atan2(-scorer.x, -scorer.z);
        }
      } else if (style === 'bench' || mateBehavior === 'bench_rush') {
        const tx = -34.2;
        const tz = 12.0;
        const dx = tx - scorer.x;
        const dz = tz - scorer.z;
        const d = Math.hypot(dx, dz);
        if (d > 2.2) {
          scorer.vx = (dx / d) * 8.2;
          scorer.vz = (dz / d) * 8.2;
          scorer.x += scorer.vx * dt;
          scorer.z += scorer.vz * dt;
          scorer.rotY = Math.atan2(dx, dz);
        } else {
          scorer.vx = 0;
          scorer.vz = 0;
          scorer.rotY = -Math.PI / 2;
        }
      } else if (style === 'knee_slide') {
        const dirX = Math.sin(scorer.rotY);
        const dirZ = Math.cos(scorer.rotY);
        const slideSpeed = Math.max(0, 6.2 - (res.elapsedInCel || 0) * 3.1);
        scorer.vx = dirX * slideSpeed;
        scorer.vz = dirZ * slideSpeed;
        scorer.x = Math.max(-32, Math.min(32, scorer.x + scorer.vx * dt));
        scorer.z = Math.max(-50, Math.min(50, scorer.z + scorer.vz * dt));
      } else if (style === 'airplane') {
        const ang = (res.elapsedInCel || 0) * 1.65;
        scorer.vx = Math.cos(ang) * 5.8;
        scorer.vz = Math.sin(ang) * 4.2;
        scorer.x = Math.max(-31, Math.min(31, scorer.x + scorer.vx * dt));
        scorer.z = Math.max(-49, Math.min(49, scorer.z + scorer.vz * dt));
        scorer.rotY = Math.atan2(scorer.vx, scorer.vz);
      } else {
        scorer.vx *= 0.85;
        scorer.vz *= 0.85;
        // Face toward North stands / camera for charismatic close-up
        scorer.rotY = Math.atan2(-scorer.x * 0.2, 1);
      }

      // Teammates run to join the scorer in huddle / dance line / corner rush!
      this.celebrationTeammateIds.forEach((id, slotIdx) => {
        const mate = ms.players.find((p) => p.id === id);
        if (!mate) return;
        let tx = scorer.x;
        let tz = scorer.z;
        if (mateBehavior === 'dance_line') {
          const offset = (slotIdx === 0 ? -1.8 : slotIdx === 1 ? 1.8 : 3.4);
          tx = Math.max(-32, Math.min(32, scorer.x + offset));
          tz = Math.max(-49, Math.min(49, scorer.z + 0.6));
        } else {
          const a = (slotIdx / 3) * Math.PI * 2 + 0.6;
          tx = Math.max(-32, Math.min(32, scorer.x + Math.cos(a) * 1.9));
          tz = Math.max(-49, Math.min(49, scorer.z + Math.sin(a) * 1.9));
        }
        const dx = tx - mate.x;
        const dz = tz - mate.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.65) {
          const spd = Math.min(8.4, 3.2 + d * 0.9);
          mate.vx = (dx / d) * spd;
          mate.vz = (dz / d) * spd;
          mate.x += mate.vx * dt;
          mate.z += mate.vz * dt;
          mate.rotY = Math.atan2(dx, dz);
        } else {
          mate.vx = 0;
          mate.vz = 0;
          mate.rotY = scorer.rotY;
        }
      });
    }

    _stepHumanPlayer(dt) {
      const ms = this.matchState;
      const p = ms.players[ms.activeHomeIndex];
      if (!p) return;

      if (p.pickupCooldown > 0) p.pickupCooldown -= dt;
      if (p.tackleCooldown > 0) p.tackleCooldown -= dt;
      if (p.stealCooldown > 0) p.stealCooldown -= dt;
      if (p.headerTimer > 0) p.headerTimer = Math.max(0, p.headerTimer - dt);
      if (p.dribbleTimer > 0) p.dribbleTimer = Math.max(0, p.dribbleTimer - dt);
      if (p.diveTimer > 0) p.diveTimer = Math.max(0, p.diveTimer - dt);

      const hasBall = ms.ownerPlayerId === p.id;
      const frame = this.input.sample(dt, this.cameraMode, ms.possessionTeam === 'home');

      // Switch player (Q/E)
      if (frame.switchPressed) {
        let bestIdx = ms.activeHomeIndex;
        let bestDist = Infinity;
        ms.players.forEach((cand, idx) => {
          if (cand.team !== 'home' || cand.role === 'GK' || idx === ms.activeHomeIndex) return;
          const d = Math.hypot(cand.x - ms.ball.x, cand.z - ms.ball.z);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
          }
        });
        ms.activeHomeIndex = bestIdx;
      }

      // Slide tackle burst
      if (p.tackleTimer > 0) {
        p.tackleTimer -= dt;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        return;
      }

      const moveMag = Math.hypot(frame.moveX, frame.moveZ);
      const canSprint = frame.sprint && p.stamina > 0.1;
      if (moveMag > 0.08) {
        const maxSpeed = p.speed * (canSprint ? 1.28 : 0.96);
        p.vx = (frame.moveX / moveMag) * maxSpeed;
        p.vz = (frame.moveZ / moveMag) * maxSpeed;
        p.rotY = Math.atan2(frame.moveX, frame.moveZ);
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        if (canSprint) p.stamina = Math.max(0, p.stamina - dt * 0.25);
        else p.stamina = Math.min(1, p.stamina + dt * 0.14);
      } else {
        p.vx *= 0.72;
        p.vz *= 0.72;
        p.stamina = Math.min(1, p.stamina + dt * 0.22);
      }

      // Update power bar UI
      const powerBar = document.getElementById('hud-power-fill');
      if (powerBar) {
        powerBar.style.width = `${Math.round(frame.shootCharge * 100)}%`;
      }

      // Attacking actions (if this player owns the ball)
      if (hasBall) {
        const dirX = moveMag > 0.1 ? frame.moveX / moveMag : Math.sin(p.rotY);
        const dirZ = moveMag > 0.1 ? frame.moveZ / moveMag : Math.cos(p.rotY);

        if (frame.throughPassPressed) {
          if (this.playerMeshes[ms.activeHomeIndex]) this.playerMeshes[ms.activeHomeIndex].kickTimer = 0.28;
          const target = this.ai.findPassTarget(p, ms.players, dirX, dirZ);
          this.ai.executePass(ms, p, target, false, true);
          if (target && target.team === 'home') {
            ms.activeHomeIndex = ms.players.indexOf(target);
          }
        } else if (frame.passPressed) {
          if (this.playerMeshes[ms.activeHomeIndex]) this.playerMeshes[ms.activeHomeIndex].kickTimer = 0.25;
          const target = this.ai.findPassTarget(p, ms.players, dirX, dirZ);
          this.ai.executePass(ms, p, target, false, false);
          if (target && target.team === 'home') {
            ms.activeHomeIndex = ms.players.indexOf(target);
          }
        } else if (frame.lobPressed) {
          if (this.playerMeshes[ms.activeHomeIndex]) this.playerMeshes[ms.activeHomeIndex].kickTimer = 0.28;
          const target = this.ai.findPassTarget(p, ms.players, dirX, dirZ);
          this.ai.executePass(ms, p, target, true, false);
          if (target && target.team === 'home') {
            ms.activeHomeIndex = ms.players.indexOf(target);
          }
        } else if (frame.shootTriggered) {
          if (this.playerMeshes[ms.activeHomeIndex]) this.playerMeshes[ms.activeHomeIndex].kickTimer = 0.34;
          p.kickPower = frame.shootPower;
          let aimX = Math.max(-3.2, Math.min(3.2, dirX * 3.1));
          if (this.assistMode === 'easy') {
            // Kid/family assist: steer shot gently away from the opposing GK toward the open corner!
            const oppGK = ms.players.find((pl) => pl.team === 'away' && pl.role === 'GK');
            const openCorner = oppGK && oppGK.x >= 0 ? -2.45 : 2.45;
            aimX = aimX * 0.45 + openCorner * 0.55;
          }
          const dx = aimX - ms.ball.x;
          const dz = -52.5 - ms.ball.z;
          const dist = Math.max(1, Math.hypot(dx, dz));
          const speed = 19.5 + frame.shootPower * 15.5;
          const vy = this.assistMode === 'easy'
            ? (1.3 + frame.shootPower * 3.6)
            : (1.6 + frame.shootPower * 5.2);
          ms.ball.spinY = dirX * frame.shootPower * 1.45;
          this.physics.kickBall(ms, p, (dx / dist) * speed, vy, (dz / dist) * speed, true);
          if (frame.shootPower > 0.72 && !this.reduceMotion) {
            this.hitStopTimer = 0.036;
            this._triggerMicroShake(0.24);
          }
          ms.stats.homeShots += 1;
          if (Math.abs(aimX) < 3.66) ms.stats.homeShotsOnTarget += 1;
        } else if (frame.dribblePressed && p.stamina > 0.12 && p.dribbleTimer <= 0) {
          p.dribbleTimer = 0.34;
          const sideSign = ((Math.floor(performance.now() / 300) % 2) === 0 ? 1 : -1);
          const feintX = dirX * 0.88 - dirZ * 0.42 * sideSign;
          const feintZ = dirZ * 0.88 + dirX * 0.42 * sideSign;
          const fMag = Math.max(0.01, Math.hypot(feintX, feintZ));
          p.vx = (feintX / fMag) * p.speed * 1.48;
          p.vz = (feintZ / fMag) * p.speed * 1.48;
          p.x += p.vx * dt * 1.65;
          p.z += p.vz * dt * 1.65;
          p.stealCooldown = Math.max(p.stealCooldown || 0, 0.42);
          p.stamina = Math.max(0, p.stamina - 0.09);
          if (this.audio && this.audio.playDribbleWhoosh) this.audio.playDribbleWhoosh();
          // Briefly ankle-break closest opponent within 2.6m
          ms.players.forEach((opp) => {
            if (opp.team !== p.team && Math.hypot(opp.x - p.x, opp.z - p.z) < 2.6) {
              opp.aiDecisionTimer = Math.max(opp.aiDecisionTimer || 0, 0.45);
              opp.pickupCooldown = Math.max(opp.pickupCooldown || 0, 0.38);
            }
          });
        }
      } else {
        // Jumping Header / Volley when loose ball is airborne near active player!
        const distToAirBall = Math.hypot(ms.ball.x - p.x, ms.ball.z - p.z);
        if (ms.ownerPlayerId === null && ms.ball.y >= 0.95 && ms.ball.y <= 2.55 && distToAirBall < 2.6 && (frame.shootTriggered || frame.tacklePressed || frame.passPressed)) {
          p.headerTimer = 0.40;
          const aimX = Math.max(-3.1, Math.min(3.1, (moveMag > 0.1 ? frame.moveX : 0) * 3.0));
          const dx = aimX - ms.ball.x;
          const dz = -52.5 - ms.ball.z;
          const dist = Math.max(1, Math.hypot(dx, dz));
          p.rotY = Math.atan2(dx, dz);
          this.physics.kickBall(ms, p, (dx / dist) * 23.5, 1.4, (dz / dist) * 23.5, true);
          ms.stats.homeShots += 1;
          if (Math.abs(aimX) < 3.66) ms.stats.homeShotsOnTarget += 1;
          if (!this.reduceMotion) this._triggerMicroShake(0.20);
          return;
        }

        // Defensive actions
        if (frame.passPressed) {
          const distToBall = Math.hypot(ms.ball.x - p.x, ms.ball.z - p.z);
          if (distToBall > 7.5) {
            // Auto-switch to closest Gimnasia player to the ball
            let bestIdx = ms.activeHomeIndex;
            let bestDist = Infinity;
            ms.players.forEach((cand, idx) => {
              if (cand.team !== 'home' || cand.role === 'GK') return;
              const d = Math.hypot(cand.x - ms.ball.x, cand.z - ms.ball.z);
              if (d < bestDist) { bestDist = d; bestIdx = idx; }
            });
            ms.activeHomeIndex = bestIdx;
          } else if (distToBall > 0.2) {
            // Press / lunge toward ball
            const dx = ms.ball.x - p.x;
            const dz = ms.ball.z - p.z;
            p.x += (dx / distToBall) * 12 * dt;
            p.z += (dz / distToBall) * 12 * dt;
            p.rotY = Math.atan2(dx, dz);
          }
        }
        if (frame.tacklePressed && p.tackleCooldown <= 0) {
          const dx = Math.sin(p.rotY);
          const dz = Math.cos(p.rotY);
          p.vx = dx * 15.5;
          p.vz = dz * 15.5;
          p.tackleTimer = 0.28;
          p.tackleCooldown = 1.8;
        }
      }
    }

    _resolveBallOwnership() {
      const ms = this.matchState;
      const b = ms.ball;
      if (b.y > 2.55) return; // Ball above even GK diving reach

      const currentOwner = ms.ownerPlayerId !== null
        ? ms.players.find((p) => p.id === ms.ownerPlayerId)
        : null;

      for (let i = 0; i < ms.players.length; i++) {
        const p = ms.players[i];
        if (p.pickupCooldown > 0) continue;
        if (currentOwner && currentOwner.id === p.id) continue;
        // Outfielders cannot trap balls above 1.45m; GKs can leap/dive up to 2.55m!
        if (p.role !== 'GK' && b.y > 1.45) continue;

        const reach = p.role === 'GK' ? (p.diveTimer > 0 ? 1.85 : 1.55) : (p.tackleTimer > 0 ? 1.55 : 1.05);
        const dist = Math.hypot(p.x - b.x, p.z - b.z);
        if (dist < reach) {
          // Rule of football: nobody can steal the ball from a GK holding it in their hands!
          if (currentOwner && currentOwner.role === 'GK') continue;
          // Grace window right off a GK punt so opponents cannot magnet-block it point-blank
          if (!currentOwner && b.gkPuntGraceTimer > 0 && p.team !== ms.lastTouchTeam) continue;

          // Steal if opponent owns it (respect stealCooldown unless slide tackling)
          if (currentOwner && currentOwner.team === p.team) continue;
          if (currentOwner && currentOwner.team !== p.team) {
            if (currentOwner.stealCooldown > 0 && p.tackleTimer <= 0) continue;
            if (dist > 0.68 && p.tackleTimer <= 0) continue;
          }

          if (currentOwner) {
            currentOwner.pickupCooldown = 0.45;
          }

          // Pass completion credit
          if (!currentOwner && ms.lastTouchTeam === p.team && ms.lastTouchPlayerId !== p.id) {
            if (p.team === 'home') ms.stats.homePassesCompleted += 1;
            else ms.stats.awayPassesCompleted += 1;
          }

          if (p.role === 'GK' && !currentOwner && Math.hypot(b.vx, b.vz) > 13 && ms.lastTouchTeam && ms.lastTouchTeam !== p.team) {
            this.audio.playSave();
            p.saveCelebrateTimer = 1.1;
            const shooter = ms.players.find((pl) => pl.id === ms.lastTouchPlayerId);
            if (shooter) shooter.frustratedTimer = 1.4;
          }

          ms.ownerPlayerId = p.id;
          ms.possessionTeam = p.team;
          ms.lastTouchTeam = p.team;
          ms.lastTouchPlayerId = p.id;
          p.stealCooldown = p.role === 'GK' ? 1.5 : 0.55;
          p.aiDecisionTimer = p.role === 'GK' ? 0.72 : 0.22;

          if (p.team === 'home' && p.role !== 'GK') {
            ms.activeHomeIndex = i;
          }
          break;
        }
      }
    }

    // =========================================================================
    // PENALTY SHOOTOUT
    // =========================================================================
    startPenalties() {
      const ms = this.matchState;
      ms.phase = 'PENALTIES';
      ms.penalties = {
        active: true,
        round: 1,
        turn: 'home',
        homeScore: 0,
        awayScore: 0,
        homeHistory: [],
        awayHistory: [],
        phase: 'AIMING',
        timer: 0,
        aimX: 0,
        power: 0.78,
        goalScored: false,
        saved: false,
        currentKickerIndex: null
      };
      this._setupPenaltyKick();
      this._hideAllModals();
      document.getElementById('match-hud').classList.add('hidden');
      document.getElementById('penalty-hud').classList.remove('hidden');
      const awayShortEl = document.getElementById('pen-away-short');
      if (awayShortEl && this.currentFixture) awayShortEl.textContent = this.currentFixture.opponent.shortName;
      this._updatePenaltyHUD();
    }

    _setupPenaltyKick() {
      const ms = this.matchState;
      ms.ownerPlayerId = null;
      ms.ball = { x: 0, y: 0.34, z: -41.5, vx: 0, vy: 0, vz: 0, spinY: 0 };
      ms.penalties.phase = 'AIMING';
      ms.penalties.aimX = 0;
      ms.penalties.goalScored = false;
      ms.penalties.saved = false;

      // Rotate outfield kickers by round at North goal (-52.5)
      const outfield = ms.players.filter((p) => p.team === ms.penalties.turn && p.role !== 'GK');
      const kicker = outfield[(ms.penalties.round - 1) % outfield.length] || ms.players[9];
      ms.penalties.currentKickerIndex = ms.players.indexOf(kicker);
      const gkTeam = ms.penalties.turn === 'home' ? 'away' : 'home';
      const gk = ms.players.find((p) => p.team === gkTeam && p.role === 'GK');

      ms.players.forEach((p) => {
        p.x = (p.id % 7 - 3) * 2.4;
        p.z = -12;
        p.vx = 0;
        p.vz = 0;
        p.diveTimer = 0;
        p.kickAnimTimer = 0;
        p.saveCelebrateTimer = 0;
        p.rotY = Math.PI;
      });
      if (kicker) {
        kicker.x = 0;
        kicker.z = -38.6;
        kicker.rotY = Math.PI;
      }
      if (gk) {
        gk.x = 0;
        gk.z = -51.8;
        gk.rotY = 0;
      }
      const hintEl = document.getElementById('pen-turn-hint');
      const homeShort = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().homeClub.shortName : 'ALC';
      if (hintEl) {
        hintEl.textContent = ms.penalties.turn === 'home'
          ? `Ronda ${ms.penalties.round} • Patea ${homeShort} (${kicker ? kicker.name : 'Delantero'})`
          : `Ronda ${ms.penalties.round} • Ataja ${homeShort} (Elegí adónde tirarte)`;
      }
    }

    shootPenalty(dirChoice = null) {
      const ms = this.matchState;
      const pen = ms.penalties;
      if (ms.phase !== 'PENALTIES' || pen.phase !== 'AIMING') return;

      pen.phase = 'FLIGHT';
      pen.timer = 1.85;
      pen.goalScored = false;
      pen.saved = false;

      const kicker = ms.players[pen.currentKickerIndex] || ms.players[9];
      const gkTeam = pen.turn === 'home' ? 'away' : 'home';
      const gk = ms.players.find((p) => p.team === gkTeam && p.role === 'GK');

      let aimX = 0;
      let gkDiveX = 0;

      if (pen.turn === 'home') {
        aimX = dirChoice !== null ? dirChoice : pen.aimX;
        const choices = [-2.6, 0, 2.6];
        gkDiveX = choices[Math.floor(Math.random() * 3)];
      } else {
        const choices = [-2.6, 0, 2.6];
        aimX = choices[Math.floor(Math.random() * 3)];
        gkDiveX = dirChoice !== null ? dirChoice : 0;
      }

      if (kicker) {
        kicker.rotY = Math.atan2(aimX - kicker.x, -52.5 - kicker.z);
        const kickerFig = this.playerMeshes[pen.currentKickerIndex];
        if (kickerFig) kickerFig.kickTimer = 0.30;
        kicker.kickAnimTimer = 0.30;
      }

      if (gk) {
        gk.vx = gkDiveX * 2.55;
        gk.diveTimer = 0.72;
        gk.diveDir = gkDiveX < -0.5 ? -1 : gkDiveX > 0.5 ? 1 : 0;
      }

      const dx = aimX - ms.ball.x;
      const dz = -52.5 - ms.ball.z;
      const d = Math.hypot(dx, dz);
      const speed = 26;
      this.physics.kickBall(ms, kicker || ms.players[0], (dx / d) * speed, 2.55, (dz / d) * speed, true);
      this.audio.playWhistle('short');
    }

    _stepPenalties(dt) {
      const ms = this.matchState;
      const pen = ms.penalties;
      const frame = this.input.sample(dt, 'pro', true);

      if (pen.phase === 'AIMING') {
        if (pen.turn === 'home') {
          pen.aimX = Math.max(-3.1, Math.min(3.1, pen.aimX + frame.moveX * 4.5 * dt));
          if (frame.passPressed || frame.shootTriggered) {
            this.shootPenalty(pen.aimX);
          }
        } else {
          if (Math.abs(frame.moveX) > 0.35 || frame.passPressed) {
            const dive = frame.moveX < -0.3 ? -2.7 : frame.moveX > 0.3 ? 2.7 : 0;
            this.shootPenalty(dive);
          }
        }
        return;
      }

      if (pen.phase === 'FLIGHT') {
        this.physics.stepBall(ms, dt);
        const gkTeam = pen.turn === 'home' ? 'away' : 'home';
        const gk = ms.players.find((p) => p.team === gkTeam && p.role === 'GK');
        if (gk) {
          if (gk.diveTimer > 0) gk.diveTimer = Math.max(0, gk.diveTimer - dt);
          gk.x = Math.max(-3.35, Math.min(3.35, gk.x + gk.vx * dt));
          if (!pen.goalScored && !pen.saved && Math.hypot(gk.x - ms.ball.x, gk.z - ms.ball.z) < 1.35 && ms.ball.z < -50.2) {
            pen.saved = true;
            ms.ball.vx *= -0.4;
            ms.ball.vz = 5.5;
            gk.saveCelebrateTimer = 1.1;
            this.audio.playSave();
          }
        }

        // Latch goal immediately when ball crosses North goal line inside posts & under bar
        if (!pen.saved && !pen.goalScored && ms.ball.z < -52.52 && Math.abs(ms.ball.x) < 3.60 && ms.ball.y < 2.42) {
          pen.goalScored = true;
          ms.ball.vx *= 0.25;
          ms.ball.vz *= 0.20;
          if (pen.turn === 'home') this.audio.playGoalRoar();
          this._triggerMicroShake(0.28);
        }

        pen.timer -= dt;
        if (pen.timer <= 0) {
          const scored = !!pen.goalScored;
          if (pen.turn === 'home') {
            pen.homeHistory.push(scored ? 'G' : 'M');
            if (scored) pen.homeScore += 1;
          } else {
            pen.awayHistory.push(scored ? 'G' : 'M');
            if (scored) pen.awayScore += 1;
          }

          this._updatePenaltyHUD();

          const hCount = pen.homeHistory.length;
          const aCount = pen.awayHistory.length;
          const bothDoneRound = hCount === aCount;
          const homeRem = Math.max(0, 5 - hCount);
          const awayRem = Math.max(0, 5 - aCount);
          const clinchedEarly = (hCount <= 5 && aCount <= 5) && (
            pen.homeScore - pen.awayScore > awayRem ||
            pen.awayScore - pen.homeScore > homeRem
          );
          const suddenDeathWin = bothDoneRound && hCount >= 5 && pen.homeScore !== pen.awayScore;

          if (clinchedEarly || suddenDeathWin) {
            ms.phase = 'FULLTIME';
            document.getElementById('penalty-hud').classList.add('hidden');
            const homeName = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().homeClub.name.toUpperCase() : 'SAN SALVADOR CELESTE';
            this._showOverlayModal('fulltime', pen.homeScore > pen.awayScore ? `¡GANÓ ${homeName} POR PENALES!` : `Ganó ${this.currentFixture.opponent.name} por penales`);
            return;
          }

          pen.turn = pen.turn === 'home' ? 'away' : 'home';
          if (pen.turn === 'home') pen.round += 1;
          this._setupPenaltyKick();
          this._updatePenaltyHUD();
        }
      }
    }

    _updatePenaltyHUD() {
      const pen = this.matchState.penalties;
      document.getElementById('pen-score-home').textContent = String(pen.homeScore);
      document.getElementById('pen-score-away').textContent = String(pen.awayScore);
      document.getElementById('pen-dots-home').innerHTML = pen.homeHistory
        .map((r) => `<span class="w-3 h-3 rounded-full inline-block ${r === 'G' ? 'bg-emerald-400' : 'bg-rose-500'}"></span>`)
        .join('');
      document.getElementById('pen-dots-away').innerHTML = pen.awayHistory
        .map((r) => `<span class="w-3 h-3 rounded-full inline-block ${r === 'G' ? 'bg-emerald-400' : 'bg-rose-500'}"></span>`)
        .join('');
    }

    // =========================================================================
    // RENDER & CAMERA LOOP
    // =========================================================================
    _startLoop() {
      const tick = (now) => {
        requestAnimationFrame(tick);
        if (this.contextLost) return;
        const rawDt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
        this.lastFrameTime = now;
        const elapsed = now * 0.001;

        // FPS telemetry
        this.fpsCounter.frames += 1;
        if (now - this.fpsCounter.lastTime >= 1000) {
          this.fpsCounter.fps = this.fpsCounter.frames;
          this.fpsCounter.frames = 0;
          this.fpsCounter.lastTime = now;
          if (this.showPerfHud) {
            const perfEl = document.getElementById('hud-perf-badge');
            if (perfEl) {
              const s = this.getPerfStats();
              perfEl.textContent = `${s.fps} FPS • ${s.calls} DC • ${Math.round(s.triangles / 1000)}k tri (${s.quality})`;
            }
          }
        }

        // Celebration Director slow-motion, choreography & VFX
        if (this.matchState.phase === 'GOAL_CELEBRATION' && this.celebrationDirector) {
          const scorer = this.matchState.players.find((p) => p.id === this.celebrationScorerId)
            || this.matchState.players.find((p) => p.id === this.matchState.lastTouchPlayerId)
            || this.matchState.players[9];
          const goalPos = { x: 0, y: 1.2, z: this.matchState.lastGoalTeam === 'home' ? -52.5 : 52.5 };
          this.lastCelebrationResult = this.celebrationDirector.update(rawDt, elapsed, scorer, goalPos);
        } else {
          this.lastCelebrationResult = { done: true, timeScale: 1, shakeOffset: { x: 0, y: 0 }, wave: false };
        }

        // Respectful non-strobing screen flash overlay
        const flashEl = document.getElementById('goal-flash-overlay');
        if (flashEl) {
          const alpha = (this.lastCelebrationResult && this.lastCelebrationResult.flashAlpha) || 0;
          flashEl.style.opacity = alpha > 0.005 ? alpha.toFixed(3) : '0';
        }
        const replayBadge = document.getElementById('goal-replay-badge');
        if (replayBadge) {
          const showRep = !!(this.lastCelebrationResult && this.lastCelebrationResult.replayActive && this.activeReplayFrames.length > 15);
          replayBadge.classList.toggle('hidden', !showRep);
        }

        const simDt = rawDt * (this.lastCelebrationResult.timeScale || 1);
        if (this.hitStopTimer > 0) {
          this.hitStopTimer -= rawDt;
        } else {
          this.simAccum += simDt;
          while (this.simAccum >= FIXED_DT) {
            this._stepSimulation(FIXED_DT);
            this.simAccum -= FIXED_DT;
          }
        }

        this._syncVisuals(rawDt, elapsed);
        this._updateCamera(rawDt, elapsed);
        this._updateHUD();
        this.renderer.render(this.scene, this.camera);
        this.goalClips?.frame(this, now);
      };
      requestAnimationFrame(tick);
    }

    _syncVisuals(dt, elapsed) {
      const ms = this.matchState;

      // LED board scroll
      if (this.stadiumRefs.ledBoardTexture) {
        this.stadiumRefs.ledBoardTexture.offset.x += dt * 0.08;
      }

      // Crowd GPU shader update (excitement + Ola Celeste wave + team-specific goal reaction)
      const isGoal = ms.phase === 'GOAL_CELEBRATION';
      const isHomeGoal = isGoal && ms.lastGoalTeam === 'home';
      const goalTeam = isGoal ? (ms.lastGoalTeam === 'home' ? 1 : -1) : 0;
      const distToAnyGoal = Math.min(Math.abs(ms.ball.z + 52.5), Math.abs(ms.ball.z - 52.5));
      const excitement = ms.phase === 'PLAYING' ? Math.max(0.1, 1 - distToAnyGoal / 36) : 0.15;
      if (this.crowdFrustrationTimer > 0) this.crowdFrustrationTimer = Math.max(0, this.crowdFrustrationTimer - dt);
      if (this.crowdSystem) {
        const waveOn = (isHomeGoal && !!this.lastCelebrationResult.wave) || !!(this.mascotDirector && this.mascotDirector.active && this.mascotDirector.active.wave);
        this.crowdSystem.update(elapsed, excitement, isGoal, waveOn, this.crowdFrustrationTimer > 0 ? 1.0 : 0.0, goalTeam);
      }

      // Use the director's clock so the dancers always start on the same pickup.
      const danceBeat = (this.lastCelebrationResult.elapsedInCel || 0) / MURGA_BEAT;
      if (this.mascotController) {
        const wasDancing = this.mascotController.currentPose === 'goalDuet';
        const duet = isHomeGoal && this.lastCelebrationResult.cameraStyle === 'wolf_duet'
          && !this.reduceMotion && this.mascotDirector?.getFrequency() !== 'off';
        if (wasDancing && !duet && this.mascotDirector?.active?.id === 'murguero') {
          this.mascotDirector.cancel();
        }
        const mEvt = this.mascotDirector ? this.mascotDirector.active : null;
        if (mEvt && mEvt.id !== this._lastMascotEventId) {
          this._lastMascotEventId = mEvt.id;
          this._mascotEventsSeen += 1;
          if (this._mascotEventsSeen >= 3 && this.arcadeChallenge) {
            this.arcadeChallenge.unlockMedal('lobito_friend');
          }
          if (this.audio) {
            if (mEvt.audioCue === 'murga' && this.audio.playMurgaRhythm) this.audio.playMurgaRhythm(2.6);
            else if (mEvt.audioCue === 'carnavalito' && this.audio.playCarnavalitoMotif) this.audio.playCarnavalitoMotif(2.6);
            else if (mEvt.audioCue === 'torpe' && this.audio.playLobitoReaction) this.audio.playLobitoReaction('torpe');
            else if (this.audio.playLobitoReaction) this.audio.playLobitoReaction('happy');
          }
        } else if (!mEvt) {
          this._lastMascotEventId = null;
        }

        const pill = document.getElementById('lobito-event-pill');
        if (pill) {
          if (mEvt && ms.phase !== 'GOAL_CELEBRATION' && ms.phase !== 'LOBBY') {
            pill.textContent = `🐺 ${mEvt.title} — ${mEvt.subtitle}`;
            pill.classList.remove('hidden');
          } else {
            pill.classList.add('hidden');
          }
        }

        let mascotPose = 'idle';
        let targetX = -35.8;
        let targetZ = Math.max(-42, Math.min(42, ms.ball.z * 0.72));
        let targetRot = Math.atan2(ms.ball.x - targetX, ms.ball.z - targetZ);

        if (this.challengeModeActive) {
          mascotPose = this.arcadeChallenge && !this.reduceMotion && this.mascotDirector?.getFrequency() !== 'off'
            ? this.arcadeChallenge.wolfReaction() : 'arquero';
          targetX = 4.6;
          targetZ = -50.8;
          targetRot = -0.35;
        } else if (duet) {
          // Stage beside the stationary scorer, outside the teammates' huddle.
          const scorer = ms.players.find((p) => p.id === this.celebrationScorerId);
          if (scorer) {
            mascotPose = 'goalDuet';
            targetX = scorer.x + 3.1;
            targetZ = Math.max(-50, scorer.z - 0.9);
            targetRot = -0.16;
          }
        } else if (isHomeGoal && this.lastCelebrationResult.cameraStyle !== 'wolf_duet') {
          mascotPose = (this.lastCelebrationResult && this.lastCelebrationResult.lobitoPose) || 'celebrate';
          if (this.lastCelebrationResult && this.lastCelebrationResult.cameraStyle === 'mascot_closeup') {
            targetX = 0;
            targetZ = -54.5;
            targetRot = 0;
          } else {
            const scorer = ms.players.find((p) => p.id === this.celebrationScorerId);
            if (scorer) {
              targetX = Math.max(-29, Math.min(29, scorer.x + 2.2));
              targetZ = Math.max(-49, Math.min(45, scorer.z - 1.6));
              targetRot = Math.atan2(-targetX * 0.15, 1);
            }
          }
        } else if (isGoal && !isHomeGoal) {
          mascotPose = 'frustrated';
        } else if (this.crowdFrustrationTimer > 0) {
          mascotPose = 'shock';
        } else if (mEvt && mEvt.allowPitchEntry && ms.phase !== 'PLAYING') {
          mascotPose = mEvt.pose || 'murga';
          targetX = 0;
          targetZ = ms.phase === 'LOBBY' ? -8.0 : 0.0;
          targetRot = 0;
        } else {
          // Non-intrusive sideline cheers during active match (never invades pitch!)
          mascotPose = excitement > 0.65 ? 'clap' : (excitement > 0.4 ? 'celebrate' : 'idle');
        }

        const curPos = this.mascotController.group.position;
        const dxM = targetX - curPos.x;
        const dzM = targetZ - curPos.z;
        const distM = Math.hypot(dxM, dzM);
        const cut = ms.phase === 'KICKOFF' || (distM > 14.0 && (isHomeGoal || ms.phase === 'LOBBY'));
        if (this.challengeModeActive || duet || wasDancing || cut) {
          this.mascotController.moveTo(targetX, targetZ, targetRot);
          curPos.x = targetX;
          curPos.z = targetZ;
        } else if (distM > 0.35) {
          const moveSpd = Math.min(11.0, distM * 3.0);
          this.mascotController.moveTo(
            curPos.x + (dxM / distM) * moveSpd * dt,
            curPos.z + (dzM / distM) * moveSpd * dt,
            Math.atan2(dxM, dzM)
          );
          if (distM > 2.2) mascotPose = 'run';
        } else {
          this.mascotController.moveTo(targetX, targetZ, targetRot);
        }
        this.mascotController.update(dt, elapsed, { pose: mascotPose, danceBeat });
      }

      // Challenge HUD update
      if (this.challengeModeActive && this.arcadeChallenge && ms.phase === 'PLAYING') {
        const ch = this.arcadeChallenge.update(dt, elapsed);
        const cScore = document.getElementById('ch-score');
        const cCombo = document.getElementById('ch-combo');
        const cTime = document.getElementById('ch-time');
        const cBest = document.getElementById('ch-best');
        const meter = document.getElementById('ch-meter-fill');
        if (meter) meter.style.transform = `translateX(${this.input.shootCharge * 100}%)`;
        if (cScore) cScore.textContent = String(ch.score);
        if (cCombo) cCombo.textContent = `x${ch.combo}`;
        if (cTime) cTime.textContent = `${Math.ceil(ch.timeLeft)}s`;
        if (cBest) cBest.textContent = String(ch.best);
        if (ch.done) {
          this.challengeModeActive = false;
          this.matchState.phase = 'PAUSED';
          const endModal = document.getElementById('modal-challenge-end');
          const endBest = document.getElementById('ch-end-best');
          if (endBest) endBest.textContent = String(ch.best);
          this.onChallengeEnd?.({ mode: this.arcadeChallenge.mode, score: ch.score, hits: ch.hits });
          if (endModal) endModal.classList.remove('hidden');
          document.getElementById('ch-end-retry')?.focus();
          if (this.audio) this.audio.playWhistle('fulltime');
        }
      }
      if (global.StadiumBuilder && global.StadiumBuilder.relaxGoalNets) {
        global.StadiumBuilder.relaxGoalNets(dt);
      }

      // Smoke & confetti (celeste burst only on home goals, scaled by celebration)
      const smokeBoost = (this.lastCelebrationResult && this.lastCelebrationResult.smokeBoost) || 1.0;
      if (this.stadiumRefs.smokeSystem) {
        const sAttr = this.stadiumRefs.smokeSystem.geometry.attributes.position;
        for (let i = 0; i < sAttr.count; i++) {
          let sy = sAttr.getY(i) + dt * (isHomeGoal ? 3.5 * smokeBoost : 1.1);
          if (sy > 22) sy = 4;
          sAttr.setY(i, sy);
        }
        sAttr.needsUpdate = true;
        this.stadiumRefs.smokeSystem.material.opacity = isHomeGoal ? Math.min(0.65, 0.36 * smokeBoost) : 0.14;
      }
      if (this.stadiumRefs.confettiSystem) {
        const confInt = (this.lastCelebrationResult && this.lastCelebrationResult.confettiIntensity !== undefined)
          ? this.lastCelebrationResult.confettiIntensity : 0.7;
        if (isHomeGoal && confInt > 0.05) {
          this.stadiumRefs.confettiSystem.material.opacity = Math.min(0.95, 0.72 * confInt);
          this.stadiumRefs.confettiSystem.rotation.y += dt * 0.45;
          const posAttr = this.stadiumRefs.confettiSystem.geometry.attributes.position;
          for (let i = 0; i < posAttr.count; i++) {
            let py = posAttr.getY(i) - dt * 5.8;
            if (py < 1) py = 28;
            posAttr.setY(i, py);
          }
          posAttr.needsUpdate = true;
        } else {
          this.stadiumRefs.confettiSystem.material.opacity = 0.0;
        }
      }

      // Flags, corner flags, bench players, assistant refs, photographers & highway cars
      const flagSpeed = isGoal ? 9.5 : 3.8;
      this.stadiumRefs.crowdFlags.forEach((f) => {
        f.pivot.rotation.z = Math.sin(elapsed * flagSpeed + f.phase) * 0.25;
      });
      if (this.stadiumRefs.cornerFlags) {
        this.stadiumRefs.cornerFlags.forEach((cf) => {
          if (cf && cf.cloth) {
            cf.cloth.rotation.y = Math.sin(elapsed * (isGoal ? 8.5 : 4.2) + cf.phase) * 0.34;
          }
        });
      }
      if (this.stadiumRefs.benchPlayers) {
        const benchJump = isHomeGoal && !!(this.lastCelebrationResult && this.lastCelebrationResult.benchJump);
        this.stadiumRefs.benchPlayers.forEach((bp) => {
          if (!bp || !bp.group) return;
          if (benchJump && bp.team === 'home') {
            bp.group.position.y = bp.baseY + Math.abs(Math.sin(elapsed * 9.5 + bp.phase)) * 0.58;
          } else if (isHomeGoal && bp.team === 'home') {
            bp.group.position.y = bp.baseY + Math.abs(Math.sin(elapsed * 6.5 + bp.phase)) * 0.22;
          } else {
            bp.group.position.y += (bp.baseY - bp.group.position.y) * Math.min(1, dt * 8);
          }
        });
      }
      if (this.stadiumRefs.assistantRefs) {
        this.stadiumRefs.assistantRefs.forEach((ar) => {
          if (!ar || !ar.group) return;
          const targetZ = ar.side < 0
            ? Math.max(-50, Math.min(-2, ms.ball.z))
            : Math.max(2, Math.min(50, ms.ball.z));
          ar.group.position.z += (targetZ - ar.group.position.z) * Math.min(1, dt * 4.5);
          if (ar.flagPivot) {
            ar.flagPivot.rotation.x = isGoal ? -1.1 : Math.sin(elapsed * 3.0) * 0.15;
          }
        });
      }
      if (this.stadiumRefs.photographers) {
        this.stadiumRefs.photographers.forEach((ph, idx) => {
          if (!ph || !ph.flashMesh) return;
          const showFlash = isHomeGoal && !this.noFlash && !this.reduceMotion && (Math.sin(elapsed * 14 + idx * 2.1) > 0.88);
          ph.flashMesh.visible = showFlash;
        });
      }
      this.stadiumRefs.highwayCars.forEach((c) => {
        c.mesh.position.z += c.speed * dt;
        if (c.mesh.position.z > 155) c.mesh.position.z = -155;
        if (c.mesh.position.z < -155) c.mesh.position.z = 155;
      });

      if (this.penaltyAimMesh) {
        const showAim = ms.phase === 'PENALTIES' && ms.penalties.phase === 'AIMING' && ms.penalties.turn === 'home';
        this.penaltyAimMesh.visible = showAim;
        if (showAim) {
          this.penaltyAimMesh.position.set(ms.penalties.aimX, 1.15, -52.2);
        }
      }

      // Check if we are actively playing back the slow-mo Goal Replay ring buffer!
      const isReplaying = !!(isGoal && this.lastCelebrationResult && this.lastCelebrationResult.replayActive && this.activeReplayFrames.length > 15);
      const replayFrame = isReplaying
        ? this.activeReplayFrames[Math.min(this.activeReplayFrames.length - 1, Math.floor((this.lastCelebrationResult.replayProgress || 0) * (this.activeReplayFrames.length - 1)))]
        : null;
      const renderBall = replayFrame ? replayFrame.ball : ms.ball;

      // Ball & shadow & aerial drop indicator
      this.ballMesh.position.set(renderBall.x, renderBall.y, renderBall.z);
      this.ballMesh.rotation.x += (ms.ball.vz || 4) * dt * (isReplaying ? 0.5 : 1.4);
      this.ballMesh.rotation.z -= (ms.ball.vx || 0) * dt * (isReplaying ? 0.5 : 1.4);
      this.ballShadowMesh.position.set(renderBall.x, 0.04, renderBall.z);
      const shadowScale = Math.max(0.45, 1 - (renderBall.y - 0.34) * 0.08);
      this.ballShadowMesh.scale.set(shadowScale, shadowScale, 1);

      const drop = this.physics.predictDropPoint(ms.ball);
      this.dropRingMesh.visible = !isReplaying && drop.visible;
      if (this.dropRingMesh.visible) {
        this.dropRingMesh.position.set(drop.x, 0.05, drop.z);
      }

      // Ball trail VFX on fast shots (also visible during replay!)
      const ballSpeed = Math.hypot(ms.ball.vx, ms.ball.vy, ms.ball.vz);
      if (this.ballTrailPoints) {
        const showTrail = (ballSpeed > 16.5 || isReplaying) && !this.reduceMotion;
        this.ballTrailPoints.forEach((dot, idx) => {
          dot.visible = showTrail;
          if (showTrail) {
            if (isReplaying && replayFrame) {
              const rIdx = Math.max(0, Math.floor((this.lastCelebrationResult.replayProgress || 0) * (this.activeReplayFrames.length - 1)) - (idx + 1) * 2);
              const prevB = this.activeReplayFrames[rIdx].ball;
              dot.position.set(prevB.x, Math.max(0.25, prevB.y), prevB.z);
            } else {
              const backT = (idx + 1) * 0.022;
              dot.position.set(
                ms.ball.x - ms.ball.vx * backT,
                Math.max(0.25, ms.ball.y - ms.ball.vy * backT),
                ms.ball.z - ms.ball.vz * backT
              );
            }
          }
        });
      }

      // Players & active cursor (PlayerRenderer animated poses with smooth blending)
      const celStyle = (this.lastCelebrationResult && this.lastCelebrationResult.scorerStyle)
        || (this.celebrationDirector && this.celebrationDirector.current && this.celebrationDirector.current.style)
        || 'grito';
      ms.players.forEach((p, idx) => {
        const fig = this.playerMeshes[idx];
        if (!fig) return;
        const rSnap = replayFrame && replayFrame.players[idx];
        if (rSnap) {
          fig.group.position.set(rSnap.x, 0, rSnap.z);
          fig.group.rotation.y = rSnap.rotY;
          global.PlayerRenderer.updatePose(fig, { ...p, ...rSnap }, dt, elapsed, 'PLAYING', celStyle);
        } else {
          fig.group.position.set(p.x, 0, p.z);
          fig.group.rotation.y = p.rotY;
          const isScorer = p.id === this.celebrationScorerId;
          const joinDance = isHomeGoal && danceBeat >= 1 && this.mascotController?.currentPose === 'goalDuet'
            && (isScorer || this.celebrationTeammateIds.includes(p.id));
          const pStyle = isScorer || celStyle === 'dance' ? celStyle : 'grito';
          // PlayerRenderer's dance uses 7.8 rad/s. One half-cycle per drum beat.
          const clock = joinDance ? (danceBeat - 1) * Math.PI / 7.8 : elapsed;
          global.PlayerRenderer.updatePose(fig, p, dt, clock, ms.phase, joinDance ? 'dance' : pStyle);
        }

        if (idx === ms.activeHomeIndex) {
          this.activeRingMesh.position.set(p.x, 0.05, p.z);
          this.activeRingMesh.rotation.y = p.rotY;
          this.activeRingMesh.visible = ms.phase !== 'GOAL_CELEBRATION';
        }

        if (this.minimapDots[idx]) {
          // Horizontal minimap: Left = -Z (away goal), Right = +Z (home goal)
          this.minimapDots[idx].setAttribute('cx', (105 + p.z * 1.82).toFixed(1));
          this.minimapDots[idx].setAttribute('cy', (65 + p.x * 1.65).toFixed(1));
          const isAct = idx === ms.activeHomeIndex;
          this.minimapDots[idx].setAttribute('stroke', isAct ? '#ffffff' : '#0f172a');
          this.minimapDots[idx].setAttribute('stroke-width', isAct ? '1.8' : '0.8');
        }
      });

      // Animate center referee jogging with the play
      if (this.refMesh) {
        const targetRX = ms.ball.x * 0.35 + 6;
        const targetRZ = ms.ball.z * 0.45;
        const dx = targetRX - this._refState.x;
        const dz = targetRZ - this._refState.z;
        this._refState.vx = dx * 2.5;
        this._refState.vz = dz * 2.5;
        this._refState.x += this._refState.vx * dt;
        this._refState.z += this._refState.vz * dt;
        this.refMesh.group.position.set(this._refState.x, 0, this._refState.z);
        this.refMesh.group.lookAt(ms.ball.x, 0.8, ms.ball.z);
        global.PlayerRenderer.updatePose(this.refMesh, this._refState, dt, elapsed, 'PLAYING', 'grito');
      }

      const ballDot = document.getElementById('minimap-ball-dot');
      if (ballDot) {
        ballDot.setAttribute('cx', (105 + ms.ball.z * 1.82).toFixed(1));
        ballDot.setAttribute('cy', (65 + ms.ball.x * 1.65).toFixed(1));
      }

      this.scoreboardTimer += dt;
      if (this.scoreboardTimer >= 1.0 && ms.phase === 'PLAYING') {
        this.scoreboardTimer = 0;
        this._updateScoreboard(false);
      }
    }

    _getSectorCameraPos(sec) {
      if (!sec || !sec.rows || !sec.rows.mid) return { x: 0, y: 12, z: -60 };
      const r = sec.rows.mid;
      const x = Number.isFinite(r.x) ? r.x : 0;
      const y = Number.isFinite(r.y) ? r.y : 10;
      const z = Number.isFinite(r.z) ? r.z : 0;
      return { x, y, z };
    }

    _updateCamera(dt, elapsed) {
      const ms = this.matchState;
      const targetPos = new THREE.Vector3();
      const targetLook = new THREE.Vector3();

      if (ms.phase === 'LOBBY') {
        // Gentle scenic orbit over Estadio de los Cerros
        const ang = elapsed * 0.08;
        targetPos.set(Math.cos(ang) * 60, 26, Math.sin(ang) * 60);
        targetLook.set(0, 2, -6);
      } else if (ms.phase === 'HALFTIME') {
        // Halftime show spotlighting Lobito in the center circle
        const ang = elapsed * 0.35;
        targetPos.set(Math.sin(ang) * 7.5, 3.0, Math.cos(ang) * 7.5);
        targetLook.set(0, 1.5, 0);
      } else if (ms.phase === 'PENALTIES') {
        targetPos.set(0, 3.1, -33.8);
        targetLook.set(0, 1.35, -52.5);
      } else if (ms.phase === 'GOAL_CELEBRATION') {
        const scorer = ms.players.find((p) => p.id === this.celebrationScorerId)
          || ms.players.find((p) => p.name === ms.lastScorerName)
          || ms.players.find((p) => p.team === ms.lastGoalTeam && p.role === 'FW')
          || ms.players[9];
        const res = this.lastCelebrationResult || {};
        const camStyle = res.cameraStyle || 'hero_orbit';
        const goalZ = ms.lastGoalTeam === 'home' ? -52.5 : 52.5;
        const dir = ms.lastGoalTeam === 'home' ? 1 : -1;

        if (res.replayActive && this.activeReplayFrames.length > 15) {
          // Dramatic low-angle slow-mo replay tracking the actual recorded shot into the net
          const rIdx = Math.min(this.activeReplayFrames.length - 1, Math.floor((res.replayProgress || 0) * (this.activeReplayFrames.length - 1)));
          const rBall = this.activeReplayFrames[rIdx].ball;
          targetPos.set(rBall.x * 0.35 + 8.5, 2.3, goalZ + dir * 10.5);
          targetLook.set(rBall.x, Math.max(0.8, rBall.y), rBall.z);
        } else if (camStyle === 'gk_incredulous' && (res.elapsedInCel || 0) < 1.85) {
          // Cut to devastated rival goalkeeper on knees next to the ball in the net!
          const rivalGK = ms.players.find((p) => p.team !== ms.lastGoalTeam && p.role === 'GK');
          const gx = rivalGK ? rivalGK.x : 0;
          const gz = rivalGK ? rivalGK.z : goalZ + dir * 1.5;
          targetPos.set(gx + 3.6, 1.9, gz + dir * 4.2);
          targetLook.set(gx, 0.9, gz);
        } else if (camStyle === 'stadium_wave') {
          // Sweeping panoramic camera showcasing La Ola Celeste across the stands
          const sweep = (res.elapsedInCel || 0) * 0.45 - 0.6;
          targetPos.set(Math.sin(sweep) * 26, 14.5, -18 + Math.cos(sweep) * 14);
          targetLook.set(0, 6.5, -56);
        } else if (camStyle === 'mascot_closeup') {
          // Frame the leaping sculpted 3D Wolf Mascot & Wolf Hologram behind North goal
          targetPos.set(9.5, 4.2, -41.0);
          targetLook.set(0, 3.6, -55.5);
        } else if (camStyle === 'bench_cam') {
          // Swing toward the home dugout to show leaping substitutes & scorer
          targetPos.set(-24.0, 3.2, 18.0);
          targetLook.set(-36.0, 1.6, 11.0);
        } else if (camStyle === 'corner_run' && scorer) {
          // Track scorer & teammates swarming the corner flag
          const cx = this.celebrationTarget.x;
          const cz = this.celebrationTarget.z;
          targetPos.set(cx - Math.sign(cx) * 7.2, 2.7, cz + 6.5);
          targetLook.set(scorer.x, 1.25, scorer.z);
        } else if (camStyle === 'wolf_duet' && this.mascotController?.currentPose === 'goalDuet' && scorer) {
          // Leave headroom below the score banner and widen the two-shot in portrait.
          const center = scorer.x + 1.55;
          const distance = Math.max(9.2, 5.6 / this.camera.aspect);
          targetPos.set(center, 2.3, scorer.z + distance);
          targetLook.set(center, 3.9, scorer.z);
        } else if (camStyle === 'low_dutch' && scorer) {
          // Heroic low-angle framing scorer with the exploding stands behind!
          const a = (res.elapsedInCel || 0) * 0.42;
          targetPos.set(
            Math.max(-32, Math.min(32, scorer.x + Math.sin(a) * 5.2)),
            1.75,
            Math.max(-49, Math.min(49, scorer.z + 5.6))
          );
          targetLook.set(scorer.x, 1.45, scorer.z - 2.0);
        } else if (scorer) {
          // Close-up dynamic hero orbit around the celebrating goal scorer & teammates
          const orbitAng = elapsed * 0.65;
          const radius = 5.6;
          const clampedX = Math.max(-32, Math.min(32, scorer.x + Math.cos(orbitAng) * radius));
          const clampedZ = Math.max(-50, Math.min(50, scorer.z + Math.sin(orbitAng) * radius));
          targetPos.set(clampedX, 2.35, clampedZ);
          targetLook.set(scorer.x, 1.25, scorer.z);
        } else {
          const celebSec = ms.lastGoalTeam === 'away'
            ? global.StadiumBuilder.STADIUM_SECTORS.popular_sur
            : global.StadiumBuilder.STADIUM_SECTORS.popular_norte;
          const secPos = this._getSectorCameraPos(celebSec);
          targetPos.set(secPos.x, secPos.y + 3, secPos.z);
          targetLook.set(ms.ball.x, 1.5, ms.ball.z);
        }
      } else if (this.cameraMode === 'broadcast') {
        // TV Broadcast with smooth look-ahead along ball velocity
        const nearBox = Math.max(0, (Math.abs(ms.ball.z) - 24) / 28);
        const lookAheadZ = Math.max(-5, Math.min(5, (ms.ball.vz || 0) * 0.16));
        const camX = -51 + nearBox * 8 + ms.ball.x * 0.14;
        const camY = 25.5 - nearBox * 4.5;
        const camZ = ms.ball.z * 0.64 + lookAheadZ * 0.4;
        targetPos.set(camX, camY, camZ);
        targetLook.set(ms.ball.x * 0.30 + 3.5, 0.8, ms.ball.z * 0.88 + lookAheadZ);
      } else if (this.cameraMode === 'tactical') {
        targetPos.set(-48, 38, ms.ball.z * 0.35);
        targetLook.set(0, 0.5, ms.ball.z * 0.45);
      } else if (this.cameraMode === 'pro') {
        const active = ms.players[ms.activeHomeIndex] || { x: 0, z: 0 };
        targetPos.set(
          Math.max(-32, Math.min(32, active.x * 0.85)),
          7.8,
          Math.min(54, active.z + 14.5)
        );
        targetLook.set(active.x * 0.7, 1.2, Math.max(-52.5, active.z - 20));
      } else if (this.cameraMode === 'free') {
        const yaw = this.input && this.input.freeUserControlled ? this.input.freeYaw : elapsed * 0.22;
        const pitch = this.input ? this.input.freePitch : 0.45;
        const dist = this.input ? this.input.freeDistance : 28;
        targetPos.set(
          ms.ball.x + Math.cos(yaw) * Math.cos(pitch) * dist,
          Math.max(2.5, Math.sin(pitch) * dist),
          ms.ball.z + Math.sin(yaw) * Math.cos(pitch) * dist
        );
        targetLook.set(ms.ball.x, 1.0, ms.ball.z);
      } else {
        // Tribuna spectator mode
        const key = this.tribunaKeys[this.tribunaSectorIndex % this.tribunaKeys.length];
        const sec = global.StadiumBuilder.STADIUM_SECTORS[key] || global.StadiumBuilder.STADIUM_SECTORS.platea_alta;
        const secPos = this._getSectorCameraPos(sec);
        targetPos.set(secPos.x, secPos.y, secPos.z);
        targetLook.set(ms.ball.x, 1.0, ms.ball.z);
      }

      if (!Number.isFinite(this.camPos.x) || !Number.isFinite(this.camPos.y) || !Number.isFinite(this.camPos.z)) {
        this.camPos.set(-51, 25.5, 0);
      }
      if (Number.isFinite(targetPos.x) && Number.isFinite(targetPos.y) && Number.isFinite(targetPos.z)) {
        this.camPos.lerp(targetPos, Math.min(1, dt * 5.2));
      }
      if (Number.isFinite(targetLook.x) && Number.isFinite(targetLook.y) && Number.isFinite(targetLook.z)) {
        this.camLook.lerp(targetLook, Math.min(1, dt * 6.0));
      }
      this.camera.position.copy(this.camPos);
      if (!this.reduceMotion) {
        if (this.microShakeTimer > 0) {
          this.microShakeTimer -= dt;
          this.camera.position.x += (Math.random() - 0.5) * this.microShakeAmp;
          this.camera.position.y += (Math.random() - 0.5) * this.microShakeAmp;
        }
        if (this.lastCelebrationResult && this.lastCelebrationResult.shakeOffset) {
          this.camera.position.x += this.lastCelebrationResult.shakeOffset.x;
          this.camera.position.y += this.lastCelebrationResult.shakeOffset.y;
        }
      }
      this.camera.lookAt(this.camLook);
    }

    _updateHUD() {
      const ms = this.matchState;
      const clk = ms.getDisplayClock();

      const elHome = document.getElementById('hud-score-home');
      const elAway = document.getElementById('hud-score-away');
      const elClock = document.getElementById('hud-clock');
      const elHalf = document.getElementById('hud-half');
      if (elHome) elHome.textContent = String(ms.scoreHome);
      if (elAway) elAway.textContent = String(ms.scoreAway);
      if (elClock) elClock.textContent = clk.text;
      if (elHalf) elHalf.textContent = clk.halfLabel;

      const active = ms.players[ms.activeHomeIndex];
      if (active) {
        const nameEl = document.getElementById('hud-player-name');
        const numEl = document.getElementById('hud-player-num');
        const stamEl = document.getElementById('hud-stamina-fill');
        if (nameEl) nameEl.textContent = active.name;
        if (numEl) numEl.textContent = `#${active.number}`;
        if (stamEl) stamEl.style.width = `${Math.round(active.stamina * 100)}%`;
      }

      const inAttack = ms.possessionTeam === 'home';
      const modeEl = document.getElementById('hud-ctrl-mode');
      const atkEl = document.getElementById('hud-ctrl-attack');
      const defEl = document.getElementById('hud-ctrl-defense');
      const dirEl = document.getElementById('hud-attack-dir');
      if (modeEl && atkEl && defEl) {
        modeEl.textContent = inAttack ? 'EN ATAQUE • CON PELOTA' : 'EN DEFENSA • SIN PELOTA';
        modeEl.className = inAttack
          ? 'text-[10px] font-extrabold uppercase tracking-wider text-emerald-400'
          : 'text-[10px] font-extrabold uppercase tracking-wider text-amber-300';
        atkEl.classList.toggle('hidden', !inAttack);
        defEl.classList.toggle('hidden', inAttack);
      }
      const tPass = document.getElementById('touch-btn-pass');
      const tShoot = document.getElementById('touch-btn-shoot');
      if (tPass) tPass.textContent = inAttack ? 'PASE' : 'QUITAR';
      if (tShoot) tShoot.textContent = inAttack ? 'REMATE' : 'BARRIDA';
      if (dirEl) {
        dirEl.textContent = this.cameraMode === 'pro' ? 'Arco ↑ Adelante' : 'Arco ← Izq';
      }
    }

    _updateScoreboard(isGoalBanner) {
      const ms = this.matchState;
      const clk = ms.getDisplayClock();
      const opp = this.currentFixture ? this.currentFixture.opponent : { shortName: 'GNF', name: 'Golfo Nuevo FC' };
      global.StadiumBuilder.updateScoreboardCanvas(isGoalBanner, {
        scoreHome: ms.scoreHome,
        scoreAway: ms.scoreAway,
        matchSeconds: clk.mins * 60 + clk.secs,
        awayShort: opp.shortName,
        awayName: opp.name.toUpperCase(),
        awayHex: this.kitInfo ? this.kitInfo.hex : '#facc15',
        halfLabel: clk.halfLabel,
        goalTeam: ms.lastGoalTeam
      });
    }

    _setCommentary(text) {
      const el = document.getElementById('hud-commentary');
      if (el) el.textContent = text;
    }

    _showHudForMatch() {
      document.getElementById('lobby-overlay').classList.add('hidden');
      document.getElementById('match-hud').classList.remove('hidden');
      document.getElementById('penalty-hud').classList.add('hidden');
      this._hideAllModals();

      const opp = this.currentFixture.opponent;
      document.getElementById('hud-away-short').textContent = opp.shortName;
      const homeId = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().homeClub.id : 'alc';
      const homeBadge = document.getElementById('hud-home-badge');
      if (homeBadge && global.ClubBadges) {
        homeBadge.innerHTML = global.ClubBadges.getSvg(homeId, null, 24);
      }
      const awayBadge = document.getElementById('hud-away-badge');
      if (awayBadge && global.ClubBadges) {
        awayBadge.innerHTML = global.ClubBadges.getSvg(opp.id, this.kitInfo.hex, 24);
      }
    }

    _hideAllModals() {
      document.getElementById('modal-pause').classList.add('hidden');
      document.getElementById('modal-stats').classList.add('hidden');
    }

    _showOverlayModal(type, customHeadline = null) {
      const modal = document.getElementById('modal-stats');
      modal.classList.remove('hidden');

      const ms = this.matchState;
      const poss = ms.getPossessionPercent();
      const homeAcc = ms.stats.homePasses > 0 ? Math.round((ms.stats.homePassesCompleted / ms.stats.homePasses) * 100) : 100;
      const awayAcc = ms.stats.awayPasses > 0 ? Math.round((ms.stats.awayPassesCompleted / ms.stats.awayPasses) * 100) : 100;

      const homeBrand = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().homeClub : { id: 'alc', shortName: 'ALC' };
      document.getElementById('stats-title').textContent =
        customHeadline || (type === 'halftime' ? 'ENTRETIEMPO' : 'FINAL DEL PARTIDO');
      document.getElementById('stats-score-line').textContent =
        `${homeBrand.shortName} ${ms.scoreHome} - ${ms.scoreAway} ${this.currentFixture.opponent.shortName}`;
      const shBadge = document.getElementById('stats-home-badge');
      const saBadge = document.getElementById('stats-away-badge');
      if (shBadge && global.ClubBadges) shBadge.innerHTML = global.ClubBadges.getSvg(homeBrand.id, null, 34);
      if (saBadge && global.ClubBadges) saBadge.innerHTML = global.ClubBadges.getSvg(this.currentFixture.opponent.id, this.kitInfo ? this.kitInfo.hex : null, 34);

      document.getElementById('stat-poss-home').textContent = `${poss.home}%`;
      document.getElementById('stat-poss-away').textContent = `${poss.away}%`;
      document.getElementById('stat-shots-home').textContent = `${ms.stats.homeShots} (${ms.stats.homeShotsOnTarget})`;
      document.getElementById('stat-shots-away').textContent = `${ms.stats.awayShots} (${ms.stats.awayShotsOnTarget})`;
      document.getElementById('stat-pass-home').textContent = `${homeAcc}%`;
      document.getElementById('stat-pass-away').textContent = `${awayAcc}%`;

      const btnResume2nd = document.getElementById('btn-start-second-half');
      const btnPenalties = document.getElementById('btn-start-penalties');
      const btnRematch = document.getElementById('btn-rematch');
      const supportCard = document.getElementById('stats-support-card');

      if (type === 'halftime') {
        btnResume2nd.classList.remove('hidden');
        btnPenalties.classList.add('hidden');
        btnRematch.classList.add('hidden');
        if (supportCard) supportCard.classList.add('hidden');
      } else {
        btnResume2nd.classList.add('hidden');
        btnRematch.classList.remove('hidden');
        if (ms.scoreHome === ms.scoreAway && !customHeadline) {
          btnPenalties.classList.remove('hidden');
        } else {
          btnPenalties.classList.add('hidden');
        }
        if (supportCard && global.CreatorConfig) {
          supportCard.classList.toggle('hidden', !global.CreatorConfig.recordFulltimeAndShouldShow());
        }
      }
    }

    startSecondHalf() {
      const ms = this.matchState;
      ms.half = 2;
      ms.elapsedRealSec = 0;
      this._hideAllModals();
      this._setupKickoff('away');
      this.audio.playWhistle('double');
      const stad = global.BrandRegistry ? global.BrandRegistry.getActiveBrand().stadiumName : 'Estadio de los Cerros';
      this._setCommentary(`¡Comienza el segundo tiempo en el ${stad}!`);
    }

    togglePause() {
      const results = document.getElementById('modal-challenge-end');
      if (results && !results.classList.contains('hidden')) return;
      const ms = this.matchState;
      const pauseModal = document.getElementById('modal-pause');
      if (ms.phase === 'PAUSED') {
        ms.phase = this._phaseBeforePause || 'PLAYING';
        pauseModal.classList.add('hidden');
      } else if (ms.phase === 'PLAYING' || ms.phase === 'KICKOFF' || ms.phase === 'SET_PIECE') {
        this._phaseBeforePause = ms.phase;
        ms.phase = 'PAUSED';
        pauseModal.classList.remove('hidden');
      }
    }

    returnToLobby() {
      this.goalClips?.reset();
      this.stopChallenge();
      if (this.mascotDirector) this.mascotDirector.cancel();
      const pill = document.getElementById('lobito-event-pill');
      if (pill) pill.classList.add('hidden');
      this.matchState.phase = 'LOBBY';
      this._hideAllModals();
      document.getElementById('match-hud').classList.add('hidden');
      document.getElementById('penalty-hud').classList.add('hidden');
      document.getElementById('lobby-overlay').classList.remove('hidden');
    }

    cycleCameraMode() {
      const order = ['broadcast', 'tactical', 'pro', 'free', 'tribuna'];
      if (this.cameraMode === 'tribuna') {
        this.tribunaSectorIndex += 1;
        if (this.tribunaSectorIndex < this.tribunaKeys.length) {
          this._updateCameraLabel();
          return;
        }
        this.tribunaSectorIndex = 0;
      }
      const nextIdx = (order.indexOf(this.cameraMode) + 1) % order.length;
      this.cameraMode = order[nextIdx];
      this._updateCameraLabel();
    }

    _updateCameraLabel() {
      const el = document.getElementById('hud-cam-label');
      if (!el) return;
      if (this.cameraMode === 'broadcast') el.textContent = 'TV Broadcast';
      else if (this.cameraMode === 'tactical') el.textContent = 'Táctica';
      else if (this.cameraMode === 'pro') el.textContent = '3ra Persona';
      else if (this.cameraMode === 'free') el.textContent = 'Libre 360°';
      else {
        const key = this.tribunaKeys[this.tribunaSectorIndex % this.tribunaKeys.length];
        const sec = global.StadiumBuilder.STADIUM_SECTORS[key];
        el.textContent = `Tribuna: ${sec ? sec.shortName : 'Estadio'}`;
      }
    }

    toggleAudio() {
      this.audio.toggle();
      this._syncAudioIcon();
    }

    _syncAudioIcon() {
      const on = this.audio.enabled;
      const svgOn = document.getElementById('hud-audio-on');
      const svgOff = document.getElementById('hud-audio-off');
      if (svgOn && svgOff) {
        svgOn.classList.toggle('hidden', !on);
        svgOff.classList.toggle('hidden', on);
      }
    }
  }

  global.GameEngine = GameEngine;
})(window);
