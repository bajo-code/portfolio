# Seguimiento de las revisiones nativas

Non-blocking findings left by the approved native reviews, to fix as separate later work. None
reopens its review. Approved so far: the four cleanup slices (c46c57e, 2dbc8a2, e56f856, 3e53de1).

## Specs

- S1. Every advisory finding below is either fixed, or answered with why it stays, in a later
  commit that names its id.

## Tasks

| ID | Finding | Where | Status |
|---|---|---|---|
| F1 | c46c57e R2-002: a bare `false` stood for the removed listen flag | src/main.tsx | resolved by 2dbc8a2 (parameter removed) |
| F2 | c46c57e R2-003 / R3-002: `syncClone` lost its identity guard (`original !== source`); a different control with the same text could update the clone in place | src/main.tsx (bubble cursor) | open |
| F3 | 2dbc8a2 R2-001: the ambient-light comment says it rises as the gallery lights go; it fades with them, so `viewAmbient` only acts briefly | src/scene.ts (setLens, ambientLight) | open |
| F4 | 2dbc8a2 R2-002: spin blur keys and path dead | src/scene.ts | resolved by e56f856 (disc removed) |
| F5 | 2dbc8a2 R3-001: `overBooklet` no longer gated by a disc hit | src/scene.ts | resolved by e56f856 (disc removed) |
| F6 | 2dbc8a2 R3-002: no check pins updateViewPan/setLens equivalence | scripts or a unit check | open |
| F7 | e56f856 R2-001 / R3-002: grain size in two places (`paperGrain(size)` vs `GRAIN_SIZE`) | src/procedural.ts, src/scene.ts | open |
| F8 | e56f856 R2-002: the case-layers comment drops the insert, but CASE still reserves its depth, which sets the flight surface | src/scene.ts (CASE) | open |
| F9 | e56f856 R3-001: applyArt relies on inFrame resolving after its callback; a cover still queued at load timeout could miss its fallback | src/scene.ts (applyArt, inFrame, prepare) | open |
| F10 | 3e53de1 R2-001 / R3-001: README says check-booklet/check-album run on Surrender, Mutter, Citizen of Glass; they are stale until rewritten | README.md, scripts/ | open |
| F11 | 3e53de1 R2-002: DECISIONS routes paragraph mixes the hash model with the path model; collection.ts row says hash helpers | specs/DECISIONS.md, README.md | open |
| F12 | 3e53de1 R2-003: DECISIONS still says "The ten albums are final" | specs/DECISIONS.md | open |
| F13 | 3e53de1 R3-002: deleting check-case-transition dropped the only checks of the lens reaching 1, its reversal and the 2.4 s / 1.9 s tweens | scripts/, specs/BOOKLET_ANIMATION.md | open |
| F14 | 3e53de1 R3-003: check-booklet opens via scene.openBooklet(), bypassing click/Enter/route entry points | scripts/check-booklet.mjs | open |

## Log

- L1 (parent): findings copied from the review receipts of review-22cf0240320a5635,
  review-7d9a482fb4915d5a, review-3cc3e7ca2f65a5a1 and review-e83fe26b78f7cb05.
