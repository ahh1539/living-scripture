# Living Scripture · Astra visual audit, round 2

**V2 art direction approved. Release pending the fixes below.** Keep the directional oil paint, sculpted silhouettes, crowded shores, scale and color script. The remaining breaks in the illusion are most obvious in a nearby face, underfoot and while waiting on the bluff.

**One parallel wave · `astra#medium` · one writer per section, paths relative to `src/`.** A owns shared contracts; consumers use the names below. P0 = playability, grounding and frame cost; P1 = final visual pass in the same wave. Preserve locked copy, controls, reduced motion and deterministic chapter jumps.

## Visual sign-off · [13 WebGL plates, 1440 × 900](../qa-plates-v2/)

| Plates | Keep | Fix before sign-off |
|---|---|---|
| [00 hub](../qa-plates-v2/00-hub.png) · [01 first breath](../qa-plates-v2/01-first-breath.png) | Gold constellation miniatures, crescent, sea and legible Moses | Leave the hub art alone. Recover a little reflected firelight on the darkest nearby walkers. |
| [02 turn Egypt](../qa-plates-v2/02-turn-egypt.png) | Both camp margins, layered linen, lamps and ridge | Purple elder at right has ink brows and a smile stroke. Twin files hide camp life; ruler-straight torches betray the grid. |
| [03 staff](../qa-plates-v2/03-staff-wind.png) · [04 gates](../qa-plates-v2/04-gates-open.png) · [05 descent](../qa-plates-v2/05-first-descent.png) | Spirals, wind, carved staff, monumental opening | Turn the edge-on palm; seat shelf stones. Break the flat runway, parallel curbs and turquoise net across dry sand. |
| [06 turtle](../qa-plates-v2/06-smallness-turtle.png) · [07 cathedral](../qa-plates-v2/07-cathedral.png) · [08 whale](../qa-plates-v2/08-whale.png) | Deep teal, kelp, shoals, opal bells, mother and calf together | Thin black/silver creases cross both walls. Turtle near (670,460) and far-left ray disappear; surface strokes cut through the whale. |
| [09 gaze](../qa-plates-v2/09-deliverance-gaze.png) · [10 crash](../qa-plates-v2/10-closing-crash.png) · [11 peak](../qa-plates-v2/11-closing-peak.png) | Crown, lance, uninterrupted blue mass at contact | Beige band at y≈320–407, stacked acacia discs, tiny central puff, mirrored curtain and black oval across the crown. |
| [12 song](../qa-plates-v2/12-song-dawn.png) | Saffron/coral dawn, ultramarine shadows, nine held drums, quiet wick | Preserve the lit sand through the caption. Across 01–12, ease the stiff wrist away from the right edge. |

## P0 · Measured cost and hard budgets

Live 1440 × 900, one `renderer.info.reset()` before `postProcess.render`; measured `renderBufferDirect` triangle deltas by subsystem and material, including depth, marine capture and overlay. **10: 8,352,056 triangles / 279 calls; 09: 8,296,956; even 07: 5,151,544.** At 10 use `deliverance` with closing active at 5.5 s, pursuit inactive at the old 23 s.

| Owner | Observed submissions (different views; do not sum) | New all-pass ceiling |
|---|---|---:|
| B · procession, flock, camp | 10: 1,416,574 beauty + 867,336 shadow; 07: 2,161,868 combined | 125k |
| C · Moses + singers | 10: Moses 42,088 twice; singers 116,912 shadow alone | 75k |
| D · Egypt | 10: 988,316 beauty; 01: 563,688 shadow with zero beauty | 65k |
| E · lamp | Hand alone 38,756 | 60k |
| F · terrain, trees, reef | 10: 1,499,772 beauty + 58,914 shadow | 130k |
| G · reeds | 01/03/04: 1,017,104 | 35k |
| H · walls / effects | 645,120 every chapter view, even 02/12; effects 153,292 at 10 | 100k / 36k |
| I · marine interior | Kelp, shoals, jelly and fans alone 1,458,480 | 80k |
| J · remaining world, light, sky and passes | Reserve; measure separately | 24k |
| **Total** | **Peak needs >11.1× reduction** | **730k** |

These are proposed limits. Verify **<750,000 per whole frame**, including transitions. Keep resolution, shadow contact, density, hero contours and paint passes. Compact visible instance attributes and `.count`; zero scale, shader discard and merging alone leave submitted triangles. Use conservative moving bounds, 15% LOD hysteresis and shadow proxies only where shadows reach visible ground. Profile calls and frame time too.

## A · `core/worldContract.ts`, `core/glslCommon.ts`, `core/director.ts`, `controls/playerController.ts`, `actors/pillarOfFire.ts`, `audio/soundscape.ts`

- **P0 ground contract:** keep `bed(s)` as the sea datum. Add `bedRelief(x,s)` to `ground`, mirrored in GLSL: oblique rolling bars (18–32 m wavelength, 0.21 m amplitude), cross-swell (9–15 m, 0.11 m), eroded ripples (2.5–4 m, 0.03 m). Warp phases, bound total ±0.35 m, taper over 8 m at both ends and outside the walls. Keep shelf, shore grades and water at rest intact.
- Export `routeX(s)` (smooth ±0.8 m bends over 35–55 m, zero at mouths) and `rimX(side,s)` (positive distance, independent ±0.8 m scallops per bank). Mirror in GLSL. Use in `rimDistance`, `wetRim`, `dryAt`, player limits and F/H. Reserve ≥2.4 m clear centered on `routeX`; auto-pace tracks it gently. Share dry outer bounds with walkers, flock, wheels and outcrop placement.
- **P0 clearance:** sprint 3.2 m/s reaches `s=203` from −8 in ~66 s; the old rear needs ~143 s. When the player pulls ahead, ease march progress toward player progress from early crossing. At `s≥180`, gently accelerate rear families, flock and Moses over the ascent. Advance `state.walkTime` continuously for B and `getMosesBlocking`; keep story, wind and audio on real seconds. Match gait to distance. No teleport on turning back.
- At `s≥203`, count a west look within ±45° for 0.25 s, anywhere across the bluff. Buffer it while clearing; show Look back after 0.6 s, fallback after 1.8 s ready in either mode. Respect manual camera control. Let the Act III title finish concurrently. Reset readiness on retreat/restart.
- Gate launch on actual `lastRowS≥183` including flock and Moses settled at `s=204` (key 122). Remove `walkTime≥146` bypass and live `forceStartPursuit` writes to 145/188. Aim for launch within 1 s of a west-facing arrival. Test sprint, normal, auto, stops and backtracking.
- **One exported `PURSUIT` clock (seconds):** lift 0–2.7; crown reaches mouth 5, channel 9.4; gaze opens 9.4–10; chime 9.8; lance and first bind 10; halt 12.4; closing 12.5. Use for director, `computeDawn`, pillar peel/shaft, horns, gallop fade, wheel sound, close clamps and jumps. Preserve the separate 18 s parting and `closeTime` cue sheet.
- Once the rear clears the western mouth, stage the 12 charging teams continuously from the ridge toward `s≈−22` under cloud cover; leave the ridge host and six wings behind. `getEgyptLeadAxleS`: ease to ~10.3 m/s over 0.6 s, reach `s≈78` at 10, brake to `s≈90.4` by 12.4. No launch-frame position jump.
- Export `chariotPose(state,i)` for D/F: seeded x, s and heading per D, slope, roll, failure age, travel and both wheel contacts. Target the lead team’s actual axle x/s and `ground` in the pillar shaft and pool. `configurePlateState`: 09 at ~10.4, closing/song at 12.5; initialize march/staging consistently on all jumps.

## B · `actors/procession.ts`

- **P0** Replace the visible eight-by-26 grid with seeded families of 2–5, gaps and stragglers. Start with group offsets ±0.75 m across, ±1.6 m along; vary pace ±6% around the march clock with bounded regrouping. Offset individual starts, stride lengths and phases; derive `stridePhase` from distance traveled. Resolve overlaps, shelf bypass, yield and eastern fan-out after scatter.
- Keep the clear route through bodies and bundles. Sample `ground` at each planted foot. Publish the true rear including `animateFlock` even off camera; keep walker IDs, lantern slots, role colors and dust independent of compacted render indices.
- At 10, robes 208×1,440 and heads 208×1,372 each draw twice; grips 416×248 twice. Within ~6 m keep portrait detail; robe 20×36 → 12×24. At 6–18 m use 6×12 robe, 6×8 head, folded mitten grips; beyond use ≤110 triangles/person including shawl and load. Shadow only a simple robe/head hull. Cull camp and livestock in separate cells.
- **P1 `portrait()` shared with C:** remove separate dark brow sweeps, black eye beads and curved mouth tube. Model orbital recess, heavy upper lid, nose side, cheek and lower lip in the face surface. Glaze warm umber into sienna, leave a broken highlight and quiet closed lips. Frame jaw naturally with beard or scarf. Aim for *Loving Vincent*’s solemn expressions.
- 02 already shows both awnings. Open one oblique gap onto a brazier, pots and a loaded tent; keep the ridge visible. Lift shadow-side cheeks locally in 01.

## C · `actors/moses.ts`, `actors/miriamSong.ts`

- **P1** Use B’s neutral `portrait()` for singers in place of `portrait(true)`; convey joy through gaze, posture and rhythm. In Moses’ `face()` retain cheek/socket modeling, remove the drawn arc in `InsetEyesAndBrows` and lip strip in `EarsAndLids`; soften into beard shadow. Rotate `MosesOpenPalm` ~25° toward camera at extension, separate thumb and fingertips; preserve staff grip.
- **P0** Keep close Moses; simplify distant lofts by half per axis. Singer dresses/mantles 32×72 → 14×32, preserve drum rims and hand contact. Use low-detail shadow hulls for both; verify 12’s long dancing shadows and 03’s staff shadow.

## D · `actors/egyptChariots.ts`

- **P0** Use A’s pose for uneven echelons: individual offsets up to **±1.4 m lateral, ±3.5 m longitudinal, ±5° heading weave** before failure. Constrain by paired horse, yoke and ±0.88 m wheel envelopes; stagger neighbors to avoid collisions. Break up the 36 torch bearers and six stationary wings too.
- Replace fixed `+78` wheel travel with distance from staging; ground both wheels and hoof plants. Tie rearing, gallop, yaw, slip, torch drop, grit and flood cutoff to actual travel and local bind age; settle slip by halt. Check 09 at the lance and just before closing.
- `Ridge host` 116×3,572 → ≤80 each with distinct head, wrap, spear and flame. At viewing distance target ≤2,600/team: single 4×16 tyre, six tapered spokes, 4×10 kilts, 8×8 horse bodies, 5×6 necks, painted harness detail. Split wings, ridge and vanguard; exclude distant casters outside the receiving area.

## E · `actors/heldLamp.ts`

- **P1** Start `k=.40→.49`, wick anchor `.342→.295` view widths right and `−.646→−.70` half-heights down. Keep clay size physical; check flame, rim and knuckles at narrow and wide aspects. Recurve `cuff()` from bottom right diagonally into the wrist. Repose `cradlingHand()` with thumb resting on the rear rim near the handle, loose fingers supporting the belly, palm clear of hot oil. Refit nail masks and grid bounds.
- Spring the whole grip opposite wrapped heading/pitch changes (critically damped, ~0.25 s settle; cap ±12 mm, ±3°). Layer a soft 6/4 mm figure-eight at stride/double stride and 1–2 mm idle breath. Integrate elapsed time once; reset on jumps, freeze on pause/resize, suppress sway for reduced motion. Keep wick, flame and light together; preserve dawn dimming.

## F · `world/terrain.ts`

- **P0 04/05** Build real sandbar silhouettes from A’s `ground`. Tile `buildTerrainGeometry` (192,924 now); retain ≤0.5 m near the walk and 0.2 m locally on the shelf, 1/2/4 m farther out, stitch borders. Check mesh against planted contacts to ≤2 cm; refine locally where needed. Sink hovering shelf stones into their supporting slope.
- Replace continuous basalt rows with unequal clusters, long empty bites and occasional inward coral/boulder spurs outside swept travel bounds. Use `rimX` for anchors, pools and wet masks. Half-bury weathered flat slabs; break ochre with crushed shell-gravel patches, directional thick ridges and scuffed lee faces. Reduce `projectedLight` center gain .38→.08; retain moving aqua on wet shoulders.
- Upload A’s 24 wheel contacts and failure ages; remove shader `files[4]`, repeated rank math and 18/23 s gates. Mud must stay under each tilted wheel until local flood.
- **P1 09–11** Hiding `GroundAndSeabed` removes the tan band; hiding the sea leaves it. Break the distant western terrain silhouette beyond the ridge, blend its final fogged color into the painted rose-violet horizon by distance and elevation. Preserve near ochre and the readable host. Split acacia crowns into uneven, tilted sprays with sky holes.
- **P0** 09 trees cost 558,376 combined, basalt 201,240, Brain 116,640, Clam 90,720. Cull in ~12 m cells. Keep detailed near outcrops; beyond 15 m replace ten 36-row brain ridges with painted grooves, clam 7×36→4×12, basalt detail 0, palms ≤350 triangles/tree with split fronds. Beyond 40 m batch terrain-colored rock clusters and broken tree silhouettes.

## G · `world/reeds.ts`

- **P0** Replace six broad shore buckets with ~8 m cells padded for sway. Keep close papyrus; beyond 8 m change 532-triangle fans to seven folded bracts plus core (≤36), stems 11×5→3×3, leaves 7→3 segments. Beyond 22 m use grouped tapered silhouettes with seed-head highlights. Preserve density, wind and negative space around drums.

## H · `sea/seaWalls.ts`, `sea/seaEffects.ts`

- **P0** `strip`: 720×(64+96+64) → 360×(32+24+12) per side = 97,920 total. Remap the roof samples to retain 24 m near reach and the original horizon. Share lip vertices, retain near-camera curvature through nonuniform spacing, cull by displaced bounds. Keep one native-size interior capture across all visible strips; invalidate on resize/frozen repaints.
- Use A’s bank-specific `rimX` at the foot and blend `bedRelief` sampled at actual displaced x into the lower face and `FRINGE`. Preserve top datum, contact at x=0 and level resting water. Check opening and flood for daylight gaps.
- **P1 04–08** Isolate grazing Fresnel first. In a 520×380 crop of 06, flooring face `nv` at .35 cut strong narrow dark pixels 910→446; disabling oil made them worse. Ease the grazing response, soften high-frequency flutes and filter glints on steep folds. Inspect both moving walls and overhead diagonals; retain broad modeled folds and lip sparkle.
- Within valid animal coverage, ease scatter `.55→.38` and suppress intrusive glints by ~90%; keep depth, premultiplication, refraction boundaries and silhouette edges intact. Coordinate with I on 06–08.
- **P1 10/11** At `hitTimeAt(s)` throw a broken ivory fan outward and up. Try `FAN` half-spread ~12–15 m, lift 14–16 m, offset lobes by 0–0.25 s; trail torn droplets into mist. Keep the crown readable. At 5.5 and 6.5 s the advancing impacts must read from the bluff.
- **P0** `CREST` 720×7→300×3, `FRINGE` 480×3→216×2, `FAN` 20×12→8×5: 35,788 with current droplets/cards. Skip inactive bands by time and station. Preserve the existing wave travel and quiet sea after contact.

## I · `sea/wildlife.ts`

- **P0** Replace unconditional species-wide draws with per-bank ~15 m cells and swept bounds including shader travel, fins and tails. Compact `home/swim/form` together. Exclude unopened, submerged and invisible cells before submission; keep encounter clocks advancing offscreen.
- Kelp 300×2,230 → five twisted 6-segment ribbons at midrange; shoals 720×462 → 5×4 bodies plus forked tails; jelly 30×8,928 → 8×24 outer bell, painted ribs and six tapered streamers; gorgonians 60×3,150 → depth 3, 2×3 limbs. Beyond 35 m group shoals and vegetation by silhouette. Reserve most detail for the nearest encounter.
- **P1** Keep the mother/calf pair, turtle scutes, ray wing tips and animated flukes. Add selective honey light to shell planes, a pale ray leading edge and a cooler whale flank against darker water. Check `manta` and 06–08 through H’s final transmission; avoid halos.

## J · `main.ts`, `world/postProcess.ts`, `ui/minimalUI.ts`, `styles/main.css` · integration

- **P0** Observe `#app` via `ResizeObserver`; coalesce window resize, DPR and document `fullscreenchange` into one size update. Read nonzero container CSS size; update capped ratio, renderer, hub, world FOV/aspect and lamp. Keep composer ratio 1; use actual drawing-buffer dimensions once for color, depth, oil and H’s interior. Repaint while paused or QA-frozen without advancing time.
- Add a discreet, focusable Fullscreen / Exit fullscreen control in existing chrome. Request `#app` on activation so UI stays visible. Reflect `document.fullscreenElement`, handle Escape, refusal and unsupported browsers gracefully. Test repeated toggles and split-window changes, including frozen 08.
- **P1** `.ls-caption-slot::before`: replace −22.5% inset and stacked dark plateaus with a feathered indigo wash hugging wrapped text (~8 px vertical, ~16 px horizontal, peak .25–.32). Use a tight 1–2 px contact shadow and soft 5 px falloff. Keep gold type, timing and readable contrast over foam. In `updateUI`, protect the crown and moving spray through closing even after the shaft fades. Judge full opacity at 11/12; 10 is intentionally fading in.
- **P0 proof:** update `setPlate('closing_peak')` and crash overrides to A’s clock. Rebuild, repeat all 13 views plus `manta`, then walk both directions and sweep the camera across LOD changes. Compare at full size for lost detail, popping, sliding feet, floating stones, seams, caption collisions and clipping. Require zero console/WebGL warnings.
- Record worst all-pass triangles/calls and warmed M5 frame times at unchanged resolution, including sprint, pursuit, impact and fullscreen. Target 60–120 fps (16.7–8.3 ms); report median and p95 with device, browser, DPR and display refresh. **Performance and visual parity remain to be measured after implementation.**
