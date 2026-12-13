# Vertical goal clips
Local branch codex/vertical-goal-clips from 798c135 · ask-on-risk · estimate 320 authored lines.
Runner: Node scripts/test_goal_clip.mjs and existing checks; Safari simulator for encoded playback.

## Specs
S1. "continua" — accepted proposal: “clips verticales de golazos con el baile del Lobito”. Assumption: optional local silent video from the actual shot and celebration, available to save or share during breaks, no new publication.
S2. "No bloquear el juego." "No modifiques el motor físico, fixture AFA ni lógica de goles salvo necesidad demostrada." Check failure, cancellation and existing match tests.
S3. "No declares completada una mejora sin probarla." "No fabriques capturas de supuestas funcionalidades." Check actual recording and playback; distinguish controlled tests from ordinary matches.

## Tasks
- T1 S1–S3 · inline, single recorder integration, independent async verification (item 4) · verified, local work unit "feat(clips): save vertical home goal highlights".

## Log
L1. "haz commit y push y después continúa"
L2. 2026-12-12: "continua"
L3. 798c135 pushed to origin/develop. No further push authorized. Browser fallback: local Chromium launch failed. Engram mirror pending.
L4. RED missing module; second RED blocked canShare. GREEN node scripts/test_goal_clip.mjs, test_fun_systems.mjs, test_challenge_duel.mjs, validate_compliance.mjs and Vite build. Risk: item 4 (late recorder completion).
L5. Safari iOS 18.6 simulator, controlled shot fixture (striker, keeper and ball positions, touch input via game controller, real physics/scoring). MP4 playback 540×960, 4.51 s; reviewed frames at 0.09 and 1.91 s. No physical device, download dialog or share destination tested.
L6. S1–S3 independent checks passed. Retained regression probes for late callbacks, reverse completion and failed start. Restart removed the previous video in Safari. Native review status unavailable (gentle-ai blocked).
