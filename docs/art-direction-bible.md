# Living Scripture · The passage of light

**Art direction & spatial choreography bible · Chapter I / Exodus 14–15**  
Production target: local Three.js / WebGL2, Brave and Chrome, Apple M5 MacBook. Chapters II and III exist in the observatory only. All dimensions, cue times and rendering budgets below are production decisions; the geography compresses a journey into a walkable painting.

## 0 · The painting we are making

At first the player can cover the brightest thing in the world with a thumb: the wick of a clay lamp. Watch that shape repeat, a hundred times taller, in the fire moving between the camp and the army. A third flame appears in the sea: a thin incision of warm light. Walk through it. At dawn the whole horizon takes the colour of that wick. Miriam lifts a drum through the same arc traced by the first moon. **The journey is from light you carry to light you can put down.**

**Interpretive key.** Follow the [scholarship brief, especially §§2–4](./biblical-scholarship-tim-mackie.md). Stage the passage from dark water (*tehom*) through wind (*ruach*) to dry earth (*yabbashah*) and song. The first and last reeds recall the basket of Moses; the path is a counterpart to Noah's floating refuge. The eastern light in the pillar becomes the light over Bethlehem in the hub. The only suggestion of a dragon is a coiling shadow beneath waves and the sinuous line of Pharaoh's torches. The solar shaft, colours, timing and marine encounters are visual interpretations. The captions are curated poetry, including their quotation marks, rather than a verbatim Bible translation.

Three marks bind the world together. A **hook** begins at the crook of the staff, turns in the sky and breaks over the water. A **broken gold line** connects the lanterns, stars and sunrise. A **quiet triangle** of bare earth opens between the people at the player's feet. Keep that triangle even at maximum crowd density. Preserve whole areas of shadow: the blue between two currents, the unlit side of a cheek, the sea after the last ripple.

Paint follows form. A stroke turns around a shoulder, runs along strata, bends up a wave or curls around a star. Spend the shortest strokes on the nearest hands. Reserve the longest ones for the oldest things in the frame: sky, rock and water. Every major scene must still tell its story at 240 pixels wide, in grayscale, with bloom off.

### Four integration boundaries

| Owner | Writes | Consumes |
|---|---|---|
| 1 · Direction / runtime | Shared constants and analytic queries below, story clock, collision, camera, hub, captions, accessibility, light interpolation and final composite | Arrival events, projected hero positions, emission and depth |
| 2 · Sky / land | Dome, wind, rays, ground meshes, rock ledge, shores, scatter, foot contact material and projected caustics | Shared height, palette, wind, opening, flooding and dawn functions |
| 3 · Sea | Continuous sea, moving walls, animal paths, crest, mist, contact spray, dawn reflection | Same height, progress, world clock, camera, sun and moon vectors |
| 4 · People / fire | Moses, procession, pursuit, lamp, pillar, flame emitters; publishes final row and lead axle positions | Same height, lane and cue functions, active light slots and wind |

One authoritative simulation snapshot per frame. Share `t` (unpaused seconds), `act`, `actTime`, `partingTime`, `walkTime`, `pursuitTime`, `closeTime`, `furthestS`, `dawn`, `wind`, `lampOn`, `lastRowS`, `leadAxleS`. Unstarted event clocks read zero **and** carry a separate active flag. CPU and shaders sample identical `bed(s)`, `ground(x,s)`, `open(s)`, `height(s)`, `halfWidth(s)` and `flood(s)`. The director advances clocks, actors publish transforms, then lights, render passes and UI read the result. No subsystem advances a private chapter timer. Seed scenery with `141414`, actors with `1422`, sky with `1401`; use independent streams indexed by object ID. Never reseed on resize.

## 1 · Survey and blocking contract

### 1.1 Axes, grades and eye height

Right-handed, metres, seconds, radians in shader math. Positions in parentheses are **world `(x,y,z)`**. Station `s = -z`, increasing **east** along the crossing. `+Y` up; `+X` right when facing east, **screen-left when looking back**. East wind travels **from** the east along `+Z`. Heading 0° faces `-Z`; positive heading looks toward `+X`. For heading `a`, elevation `e`, use `D(a,e) = (sin(a)cos(e), sin(e), -cos(a)cos(e))` after degree conversion. Actor roots are between soles; camera positions are eyes. Water at rest is `y=0`.

`S(a,b,v)` means `smoothstep(a,b,v)` with `a<b`; `sat` clamps to [0,1]. Use the following longitudinal section across the entire walkable ribbon. `bed` includes dry terrain. Mesh sample interval ≤0.5 m on ramps and ≤0.20 m on the ledge. Use the analytic surface for contacts, with separate visual normal noise.

```text
bed(s) =
  -0.15*s + 7*S(60,78,-s)                       s < 0
  -6*S(0,36,s)                                 0 ≤ s < 36
  -6                                            36 ≤ s ≤ 144
  -6*(1-S(144,180,s))                          144 < s ≤ 180
  0.25*min(s-180,30)                            s > 180

r = length((x+3.25, s+5))
ground(x,s) = bed(s) + 1.50*(1-S(0.68,1.62,r))   for |x| ≤ 14
eye = (x, ground(x,s)+1.62, -s)
```

Outside `|x|=14` continue the section continuously. West of the sea, add `S(14,31,abs(x))*(1.6+1.1*sin(0.13*s+0.4*x))` for broken banks; taper to zero in the last 5 m before the tide line. Keep the sea floor level across X. Continue the eastern plateau to `s=260`. Extend water to `|x|=400`, land to `|x|=430` and `s=-180`. Hide ends in horizon haze. No raised terrain noise inside the travel lanes. Bevel the *shading normals* across grade changes over 0.6 m.

| Station | World Z | Surface Y | What must read |
|---|---:|---:|---|
| −78 | +78 | 18.70 | Bronze axle line against smoke, far above shoulders |
| −54 | +54 | 8.10 | Foot of the pillar |
| −16 | +16 | 2.40 | Spawn `(0,4.02,16)`; staff against sea |
| −9 | +9 | 1.35 | Witness position `(0,2.97,9)` |
| −5 | +5 | 0.75 / 2.25 | Moses' shelf at `x=−3.25`, clear passage to his right |
| 0 | 0 | 0 | Western waterline; first wet sand |
| 18 / 36 | −18 / −36 | −3 / −6 | Descent / full depth |
| 90 | −90 | −6 | Midpoint; look up through two moving rims |
| 144 / 162 | −144 / −162 | −6 / −3 | Climb / first long dawn shadows |
| 180 | −180 | 0 | Eastern waterline; safety boundary |
| 204 / 210 | −204 / −210 | 6 / 7.50 | Moses' return gesture / witness bluff `(0,9.12,−210)` |

Camera: perspective 61° vertical at 16:10, 65° below 1.35 aspect, 58° above 2.0; interpolate between anchors. Near 0.055 m, far 650 m. Player collision radius 0.32 m. Maximum horizontal speed 2.65 m/s, auto 1.50 m/s, 0.35 s ease to cruise, braking distance ≤0.55 m. Use horizontal station for pacing; follow terrain exactly. Step bob 0.018 m vertical and 0.011 m lateral at 1.72 steps/s at cruise; fade out at rest, no roll. Free pitch ±86°. No collision bounce from cloth or crowds.

Before opening: `−24≤s≤−8`, `|x|≤9`, hold the seaward edge with clustered witnesses. During opening retain those limits. Released bounds: `−24≤s≤214`; centre limit `|x|≤min(9,halfWidth(s)−1.35)` in the sea, 9 elsewhere. Blend to `|x|≤4` from `s=193` to `206` on ascent with an arc of stones. Keep ledge `r<1.68` and hero radius 0.62 m impassable. Once pursuit starts, the procession fills the path behind the player: minimum station 203. Maintain free look throughout. Apply constraints to desired velocity before integration.

### 1.2 Water cross-section and timing

Open length 180 m. **Nominal floor width 22 m**, flared mouths 27 m, crest tips 18.2 m apart in the body. Height is measured **from the local bed**, never from sea level. Let `edge=min(s,180-s)`. Within `[0,180]`:

```text
E = S(0,27,edge)
halfWidth(s) = 11 + 2.5*(1-S(4,32,edge))
height(s) = E*(30 + 2.1*sin(2π*(s-90)/72) + 0.8*sin(2π*(s-90)/19))
arrival(s) = 3.0 + (180-s)/20
open(s) = S(arrival(s),arrival(s)+4.0,partingTime)
hit(s) = 4.5 + abs(s-90)/24
meet(s) = S(hit(s)-2.6,hit(s),closeTime)
flood(s) = S(hit(s),hit(s)+2.8,closeTime)
```

The split (*baqa*) travels from the eastern lip at second 3, through `s=90` at 7.5, to the western lip at 12. All sections are fully open at 16. Latch `open=1` after Act II. `meet=flood=0` before the closing cue. At `s=90` the feet are `(±11,−6,−90)` and still tips `(±9.10,24,−90)`. Full body height 27.1–32.9 m before small displacement. Collapse starts **in the middle**; two white fronts travel toward the shores. Keep `E` on all crest noise, spray height and foam so no waterfall runs across dry land.

### 1.3 Principal blocking

**Moses.** Face east, 18° toward the player's side of the route (heading +18°). West root `(-3.25,2.25,5)`. Plant staff on his outside at `(-3.78,ground(-3.78,-5),5)`. Keep projected tip separated from his head by ≥0.28 m in the witness view. In Act II seconds 0–2.0 lift the wooden staff with the left hand 0.48 m, 1.6–3.0 extend the open right hand horizontally over the sea. Hold the silhouette through 14.8; turn down the ramp at 16.0. Use a shallow stepping path across the ledge's bevel, sample `ground` every step.

| Clock | Root X | Station | Direction / action |
|---|---:|---:|---|
| Walk 0 / 2 / 5 s | −3.25 / −2.00 / −0.55 | −5 / −2.7 / 2 | Step down, enter centre aisle |
| Walk 5–105 s | −0.55 | `2+1.76*(walkTime−5)` | Lead procession; cloak aligned along +Z |
| Walk 105 / 117 / 122 s | −0.55 / +2.9 / +3.25 | 178 / 198 / 204 | Arc onto bluff, stop, turn to heading 180° |
| Closing 0–2.2 / 2.2–9 / 9–12 s | +3.25 | 204 | Extend hand toward `+Z`, hold, then lower; staff goes on outer `+X` edge |

Interpolate unspecified spans with monotone cubic curves, no overshoot. Last root `(3.25,6,−204)`. Allow a fast walker to pass. The wind carries the sightline onward even if Moses is behind the player.

**Procession.** 208 walking figures: eight files, 26 rows, paired households. File centres `x=±{1.70,3.30,4.90,6.50}`. `s_i=−9−1.45*row+0.16*sin(2.4*file+row)+1.62*max(0,walkTime−0.065*row)`; row index 0–25, file 0–7. At rest use the same coordinates with walk time zero. Add ≤0.15 m lateral drift, 6–11 s period; maintain 0.92 m minimum neighbour spacing. Around the ledge mix the negative files toward `−{1.26,5.25,6.85,8.45}` by `1−S(1.6,5,abs(s+5))`, suppress drift there. Keep `|x|<0.9` clear at all times. Give way to a free-moving visitor by slowing the nearest walker and offsetting away ≤0.42 m, recover phase over 4 s. Never push the camera.

At `s>180` fan outward by `sign(x)*7.6*S(180,199,s)`. Continue to `s=245`, then hide beyond the ridge or beyond view; keep a seated family vignette beyond each side of the bluff at `(±11,7.5,−215)`. Allow the procession to settle off the main path if the player lingers. Tail nominally clears `s=183` by walk second 143. **Verify the actual last sole**, including stragglers, before releasing Egypt.

**Pillar (Exod. 14:19–20, 24).** Start ahead of the camp, foot `(-9,0.30,2)`, 64 m visible height, luminous radius 3.6 m, smoke width 17 m. When the ridge torches crest, Act I seconds 6–14, move the foot along a cubic Bézier with controls `(-4,22,12)`, `(-3,29,39)` to `(-8,8.10,54)` using eased time. Pull its trailing hem clear of the crowd. Through Act II move to `(-5,8.70,58)` by `S(0,12,partingTime)`, then stay through the crossing. Camp sees the `−Z` face. Egypt sees `+Z`. At pursuit seconds 0–5 open a passage: peel the low cloud to `(-16,11,61)` and draw the bright base up into the crown. **Retain the crown.** Move its centre from `(-5,72.7,58)` through `(-3,66,0)` to `(0,48,−90)` over pursuit seconds 0 / 9 / 17, smoothstep each span. At 18.0 open the downward gaze (§5.4); dissolve the crown into rose cloud over closing seconds 4.5–12.

**Egypt.** Ridge crest `z=78`; opening tableau of 36 torch bearers at `x=−35+2*i`, station `−79+0.65*sin(i*1.7)` and 12 two-horse chariots. Four files `x={−6.15,−2.05,2.05,6.15}`, three ranks `s=−78−7.5*rank`. Extra outriders form two bronze wings at `|x|=11…29`, `s=−78`. Roll the ranks forward 2 m over Act I, stop at the cloud. For pursuit use lead axle `s=−76+9*max(0,pursuitTime−1)` through pursuit second 18, `s=77`; subtract 7.5 m per rank and 0.40 m per file from the leader throughout. Horse noses lead axles by 3.7 m. First second: rearing and pawing. At the gaze brake to a standstill: `v=clamp(pursuitTime−18,0,3)`, `leadAxleS=77+9*v−1.5*v*v`. Final lead station **90.5** at second 21. Show wheel failure and bewilderment for two more seconds before the return gesture. Spray occludes horses before their depth fades. No figures on the final surface.

### 1.4 Sightline plates

Frames are test cameras and optional guided views. Free look always owns the lens. A target is a world point. Angles for the sky use `D` above.

| Plate | Eye | Look at / composition |
|---|---|---|
| First breath | `(0,4.02,16)` | `(-0.9,3.86,5)`; Moses left of centre, moon upper right; two shoulders frame the lower corners |
| Turn toward Egypt | `(0,4.02,16)` | `(-2,17,64)`; fire to screen-right, unobstructed red line to left; tilt up to see its crown |
| Staff / wind | `(0,2.97,9)` | `(-1.25,3.6,4)`; hand upper left, bright incision to right; let the wind cross the lens |
| Gates open | `(0,2.97,9)` | `(0,7,−38)`; expose both feet of the water, moon still above the cut |
| First descent | `(0,−1.38,−18)` | `(1,1.3,−53)`; first ray overhead right |
| Smallness | `(0,−4.38,−64)` | `(-12,6.5,−76)`; turtle over two lit heads, gold in bottom fifth |
| Cathedral | `(0,−4.38,−90)` | `D(0,72°)`; see both tips bending into a double spiral; no lamp above the bottom edge |
| Whale | `(0,−4.38,−102)` | `(15,10,−119)`; preserve the notch of the fluke against pale green |
| First rose | `(0,−1.38,−162)` | `(0,3,−211)`; rim of eastern plateau, silhouettes of vessels |
| Deliverance | `(0,9.12,−210)` | `(0.7,−2.8,−92)`; outstretched hand at screen-left, axle line below centre |
| Silence | `(0,9.12,−210)` | `(0,0,−132)`; reflected rose clouds, one last circular ripple |
| Song | `(0,9.12,−210)` | `(-2.6,9.25,−222)`; Miriam at left, drum rim in sunrise, women forming a half-circle |

At the reverse plate the line to a driver at `(0,−4,−90)` crosses the eastern waterline at `y=5.84`, clearing the bank. Keep the central `|x|<2` view free of props and tall reeds. The sun is **behind the viewer** here: show a golden western cloud reflection, never a second sun.

## 2 · Colour and lighting score

Hex is an **sRGB swatch**, including fog, light colours and authored albedo. Decode once to linear sRGB before interpolation, light accumulation or shader multiplication. Masks, normal maps, heights and noise are linear data. Colour names describe the pigment seen under neutral light. All multipliers below act in linear light. Do not grade the DOM.

### 2.1 Five keys

| Key | Zenith / horizon | Dark mass / midtone / lit edge | Ground shadow / light | Gold core / secondary accent |
|---|---|---|---|---|
| Observatory | `#060D25` / `#203B68` | `#101C42` / `#244B93` / `#71ACDC` | `#10152E` / `#334C82` | `#FFE498` / `#B48B52` |
| I · Pi-hahiroth | `#081538` / `#315785` | `#091F3B` / `#16476B` / `#6CACC2` | `#3D3442` / `#B38762` | `#FFD278` / `#B43826` |
| II · East wind | `#0B2251` / `#588EA3` | `#0D2F51` / `#107A83` / `#AFE9DA` | `#3B4550` / `#C79867` | `#FFE7A3` / `#D2F6E6` |
| III · Yabbashah | `#081A45` / `#386883` | `#092C50` / `#107574` / `#70DCC9` | `#35404C` / `#B69468` | `#FFCB6F` / `#478CC2` |
| IV · Morning watch | `#526FAA` / `#FFCB83` | `#253F62` / `#377D88` / `#FFE5BD` | `#704C52` / `#E0AF76` | `#FFF1C5` / `#E48A76` |

Shared pigments: Prussian blue `#0B2951`, cobalt `#2854A5`, ultramarine `#263E89`, viridian `#177A70`, cadmium yellow `#FFCF43`, ochre `#C98C36`, bone `#E8D5AC`, burnt umber `#633929`, carbon `#111727`. Use the accent red only for Egypt, a thread in Moses' mantle and the extreme dawn cloud edge. Midnight frame area goal: 65% blue shadow, 23% mineral mids, 10% lit cloth or water, 2% luminous paint. Dawn retains blue in every contact shadow.

### 2.2 Photometric preset sheet

`Key` = directional colour × intensity at **source** heading/elevation. Put its target at the current ground focus and the light at `target + 80*D(a,e)`. `Hemi` = sky / ground × intensity, axis +Y. `ρ` = FogExp2 density in m⁻¹. `B` = UnrealBloomPass **threshold / strength / radius**, assigned by name. Exposure is the scalar before the output tone curve. Values are starting calibration targets for a linear HDR scene.

| Key | Directional key | Hemisphere | Fog colour · ρ | Exposure | B |
|---|---|---|---|---:|---|
| Hub | `#A4C8FF × 1.05` @ −32° / 42° | `#8CA8F5 / #392956 × 0.58` | `#101D40 · 0.0210` | 0.97 | 1.05 / 0.65 / 0.38 |
| I | `#ABCFFF × 1.36` @ +24° / 22° | `#8BAAF1 / #A86848 × 0.74` | `#243B59 · 0.0082` | 1.04 | 1.16 / 0.52 / 0.32 |
| II | `#C0EAFF × 1.85` @ +24° / 22° | `#92CBF0 / #AC785B × 0.88` | `#375D71 · 0.0065` | 1.02 | 1.22 / 0.66 / 0.40 |
| III | `#A3D6FF × 1.53` @ +24° / 22° | `#77B9CF / #BD865E × 0.92` | `#245063 · 0.0060` | 1.06 | 1.20 / 0.44 / 0.28 |
| IV | `#FFD399 × 3.35` @ −12° / 11° | `#B1CAEE / #E49B71 × 1.18` | `#D5A28A · 0.0062` | 0.91 | 1.45 / 0.49 / 0.36 |

Apply `fog=1−exp(−(ρ*max(0,−viewZ))²)` exactly once on world surfaces, including custom sea/people shaders; sky carries its own horizon haze, held lamp and UI are exempt. At 120 m the dawn fog leaves 57.5% contrast. Keep the chariot line legible through mist. One shadow-casting key: 2048² orthographic, 36 m square, near 1, far 152, focus 8 m ahead along ground, snap centre in light space to `36/2048` m. Start normal bias 0.026 m and depth bias −0.00018. Only near people, rocks and props cast. Use soft contact ellipses under distant feet, wheels and shells. Exclude sea sheets and clouds from this shadow map.

**Point lights.** Maximum four active slots, decay 2, no point shadows. Distances are finite cutoff metres. Fixed slot meanings prevent lighting changes when an actor changes detail level. All unlisted torches and lanterns are emissive geometry plus a ground pool.

| Key | Slot A | Slot B | Slots C and D |
|---|---|---|---|
| Hub | `#FFC468`, 9 cd, 6 m, 1.35 m in front of I | off | `#87B9FC`, 1.3 cd, 4 m each, 1 m in front of II / III |
| I | Held `#FFAF52`, 2.6 cd, 4.4 m | Fire `#FF8B32`, 1550 cd, 62 m | Nearest two lanterns `#FFB755`, 3.8 cd, 5.5 m |
| II | Held 2.1 cd, 4.4 m | Fire 1750 cd, 65 m | Nearest two lanterns 3.8 cd, 5.5 m |
| III | Held 2.4 cd, 4.4 m | Nearest lantern 3.8 cd, 5.5 m | Next two lanterns 3.1 cd, 5 m |
| IV | Held 0.45 cd, 2.5 m | off | Two lanterns 0.9 cd, 3 m; fade to zero at closure |

Repeated roles retain their colours. Position fire light at pillar foot + `(0,8,−3)`, lantern lights 0.10 m above wick. Gate the fire light per receiver by the same east-facing mask as the pillar (§5.4); exclude Egypt and ridge entirely. Held source is camera-local `(0.24,−0.27,−0.52)`; exclude the lamp mesh from its own direct light. Fade an old lantern slot down and the replacement up over 0.28 s only when the newcomer is 1.5 m closer. Beyond the local rig use a warm analytic wash on camp-facing normals with `exp(−distanceXZ/32)` and peak 0.42. The pillar stays luminous at distance. Moses' hand and staff have no emission or attached light.

### 2.3 Transitions and shafts

Blend I→II with `S(0,4,partingTime)`, II→III with `S(13,18,partingTime)`. The hub dissolves through a common star; switch scenes while the star covers the aperture. For dawn let `d = 0.12*S(110,150,furthestS) + 0.24*S(150,193,furthestS) + 0.12*S(0,18,pursuitTime) + 0.52*S(0,14,closeTime)`. Clamp and latch progress. Use `d` for III→IV lights, exposure, fog and bloom. Fade moon key strength out by `S(0.22,0.74,d)`; sun key rises by `S(0.38,1,d)`, heading −12°, elevation `mix(−5°,11°,S(0.42,1,d))`. Keep the solar disc below the horizon until the waters return. Use separate vectors so a migrating overhead shadow never sweeps the set. Switch shadow caster at `d=0.49`, feather shadow opacity to zero within ±0.04. Keep the asymmetric blue fill on faces.

Rays: six irregular translucent planes along the moon vector penetrating the upper water at `s=34,58,83,109,127,149`, alternate sides. Width 0.8–3.4 m, length 12–26 m, density `0.035*pow(1−v,2)` with two scrolling coarse channels. Depth fade over 0.55 m, fade edge-on, maximum summed opacity 0.12. At dawn replace with a quarter-resolution, 12-tap radial integration toward projected sun through a depth-tested sky visibility mask; decay 0.93, gain 0.018 per tap. Disable behind camera; fade within 12° of leaving the frustum. No shafts through Moses' head.

## 3 · The moving paint

### 3.1 Common stroke vocabulary

Use high precision world coordinates. Bake a seamless 512² RGBA data tile offline or on first load: R low-frequency periodic value noise, G/B central differences of the same scalar remapped to [0,1], A sparse bristle breaks. For a UV sample `q`, use `curl(q) = vec2(2*B−1,1−2*G)`; scale baked derivatives to the 95th percentile, clamp length to 1. The curl of a scalar gives continuous turning marks without summing expensive per-pixel noise derivatives. Mipmap and repeat. Build a second 1024² brush relief tile with 7–13 parallel dry streaks per tapered dab. Keep three stroke scales in roughly 1:4:16 ratio. Set the broad pigment first, break its edges with the middle scale, reserve fine ridges for grazing light.

Common dab in local coordinates `(u,v)` along and across the stroke, both in [−1,1]: `w=max(0.03,1−u*u)`, `m=(1−S(w−aa,w+aa,abs(v)))*(1−S(0.76,1,abs(u)))`. Use `aa=max(fwidth(v),0.015)` in fragment code. Multiply by `0.76+0.24*bristles`; ridge highlight on one flank only. Fade details over projected periods 2–4 physical pixels. No frame-index noise. Static paint remains attached to its subject when the player turns.

### 3.2 Firmament

An inward-facing radius-520 m dome centred on the eye, following translation only. Render first, depth writes off. Use normalized **world ray** `dRay`, horizon height `h=max(0,dRay.y)`. Base `mix(horizon,zenith,S(0,0.78,h))`; add a thin milky blue haze below 6°. All centres use the survey heading convention. Reuse the dome at the hub with yaw −16°, slower movement and its own palette.

| Spiral | Heading / elevation | Angular radius | Turns, signed | Drift rad/s | Role |
|---|---|---:|---:|---:|---|
| A | −24° / 29° | 27° | +1.20 | +0.021 | Great left hook above the staff |
| B | +16° / 58° | 21° | −0.86 | −0.016 | Countercurrent visible in the cut |
| C | −46° / 79° | 18° | +0.72 | +0.013 | Nearly overhead, off-centre |
| D | +143° / 35° | 32° | −1.08 | −0.018 | Behind the smoke; becomes a rose cloud |
| E | −114° / 21° | 24° | +0.68 | +0.012 | Side view above western hills |

For each centre `c` precompute tangent `R=normalize(cross(c,up))`, `U=cross(R,c)` and angular radius `α`. Skip if `dot(dRay,c)<cos(1.12*α)`. The tangent plane avoids a longitude seam and a polar pinwheel. For a clockwise reversal change the turn sign. The following is shader pseudocode; `rot(angle)` is a counterclockwise 2D rotation.

```glsl
vec2 p = vec2(dot(dRay,R),dot(dRay,U)) / (dot(dRay,c)*tan(alpha));
float r = length(p);
float falloff = 1.0 - smoothstep(0.55,1.06,r);
float phi = TAU*turns*pow(max(0.0,1.0-r),1.65) + drift*t;
vec2 q = rot(phi)*p;
q += 0.046*curl(1.8*q + vec2(0.004*t,0.0));
float phase = 46.0*q.y + 3.2*noiseR(2.7*q) - 0.09*t;
float band = pow(0.5+0.5*cos(phase),3.0);
float paint = brush(vec2(2.8*q.x,17.0*q.y));
float mark = falloff*(0.16+0.54*band)*(0.65+0.35*paint);
```

Accumulate bounded pigment coverage, `min(sum(mark),0.78)`, blending Prussian → cobalt → `#71A5CB` at the ridges. Let a pale ochre strand occupy only the outer 8% of A. Between vortices use two winding, broad, low-contrast streamlines in world space, sampling a seamless direction cube or triplanar noise. Preserve a quiet opening ±8° of the forward heading below 18° elevation. At midnight one full turn of drifting paint should take minutes.

**Starlight.** Seven deliberate stars at `(heading,elevation; core radius)` in degrees: `(−37,16;0.34)`, `(−12,25;0.48)`, `(6,13;0.28)`, `(37,34;0.42)`, `(−7,67;0.32)`, `(157,24;0.44)`, `(−156,42;0.27)`. Scatter 1,200 dim pinpricks above 4° in an instanced direction field; 0.6–1.6 px radius at 1800 px render height, no bloom. For each hero star use angular distance `a=2*asin(clamp(length(dRay−star)*0.5,0,1))`, `u=a/coreRadius`. Bone-yellow core ≤1 at 4.5×, cadmium haze `1.1*exp(−0.58*u)`, ochre broken rings `0.34*exp(−0.16*u)*(0.5+0.5*cos(5.4*u+2*noise))^3` to `u=11`. Interrupt rings with three swept brush gaps. Pulse halo strength ±3% over 7–13 s; cores fixed.

**Crescent.** Centre `D(+24°,22°)`, radius 2.65°, offset cutout centre `(+0.37,+0.17)` radii toward upper right, cutout radius 0.94. Antialias both circle edges; reveal the painted sky inside the cut. Core `#FFF2BB × 3.8`, two imperfect 4.3° and 6.8° ochre orbits. Keep the crescent's open side dark. No lens flare.

**Unpainting the night.** Use `d` from §2.3. At `S(0.04,0.50,d)` erase pinpricks; `S(0.18,0.68,d)` extinguishes great stars; `S(0.32,0.77,d)` dissolves crescent. Flatten vortex contrast to 32% and stretch the marks horizontally into cloud banks. Start rose `#D47775` at 0–9°, gold `#FFBD63` at 0–4°, then lift the gold band to 15°. Sun radius 1.9°, `#FFF1C5 × 6`, glow `2.2*exp(−angle/0.11)` with angle in radians. Add broad broken gold strokes on eastern clouds only; leave the west pale apricot under blue. Use the same ray function for water reflection.

### 3.3 A sea with thickness

The lit face, a dark interior and a surface rolling away over the crest must read as a single body. Build **two continuous strips**, one per side σ = ±1. Per side use 360 longitudinal intervals, 64 climbing the inner face, 48 across the roof with squared spacing out to `|x|=400`. Weld the shared crest row exactly. Reverse winding between sides. At rest the roof halves meet at `x=0` and are the unbroken sea. Use a shared centreline noise phase. Do not render a second intact sea across the opened channel.

Let `u∈[0,1]` climb the wall. Use `A=open(s)`, `M=meet(s)`, `F=flood(s)`, `P=A*(1−F)`, `W=halfWidth(s)`, `H=height(s)`, `b=bed(s)`. Quiet reference profile:

```text
inset(u) = 0.80*sin(π*u) + 1.90*S(0.76,1,u)
curlWeight = S(0.32,1,u)
X = σ * P * (W − E*inset(u)) * (1 − M*curlWeight)
Ytip = mix(0,b+H,P)
Y = mix(b,Ytip,u)
Z = −s
```

Draw the inner face only where `A>0.001` and before impact. The tip moves inward first and reaches the axis exactly at local `hit`; while `M` rises add `P*E*2.4*sin(π*M)*curlWeight` to Y. After contact the roof halves share the centre vertex and descend to sea level with `F`; hide inner faces under the impact plume. Disable interior visibility during this descent. At the two shores clip any submerged tip to the bed. The dry gap widens with the lifting face; flatten the floor's gloss over 1.6 s behind it.

Over the roof use distance `l=abs(x−Xtip)` from the moving edge; fade the edge height with `1−S(0,36,l)` to a normal ocean wave field. Tuck the first 1.4 m of roof through a rounded shoulder using matched tangents at the common row. Blend from pre-parting chop `0.25*sin(1.1*x+0.6*s−1.7*t)+0.12*sin(1.8*s−2.1*t)` into the raised roof; multiply chop by `S(0,7,edge)` and damp to 7% over 8 s after each local impact. Evaluate the exact same displaced crest on both strips. For perspective from shore add one broken foam fringe at each wet edge.

**Living displacement.** Outward, in metres: `δ=0.33*sin(0.31*s−1.4*t+7*u)+0.16*sin(0.78*s+0.9*t−13*u)+0.09*sin(1.6*s−2.3*t+4*u)`. Add `σ*δ*P*E*S(0,0.15,u)*(1−M)` to X. Add `0.52*sin(0.53*s−1.8*t)*P*E*S(0.81,1,u)` to Y. Keep Z monotonic. Compute normals from displaced neighbouring samples at `Δs=0.15`, `Δu=0.006`; orient toward the corridor, add brush relief after. Reuse displaced positions in foam and animal occlusion. During approach to contact damp independent noise to zero at the seam.

**Flowing impasto.** Work in metres `q=(s,worldY−b)`. Form a stream field with `q += 0.85*curl(0.057*q−vec2(0,0.018*t))`. Rotate the brush axis from 68° above horizontal at `u=0.1` toward 156° at the lip. Give left and right walls different seeds. Advect rising marks at 0.52 m/s low, 1.35 m/s high, 3.4 m/s during lift. Use two phase-offset samples 0.5 cycles apart, `phase=fract(t/6+offset)` weighted by `1−abs(2*phase−1)`; backtrace each by `velocity*6*phase`. This prevents stretched UVs. Layer long cobalt cuts 5.4 × 0.44 m, viridian scoops 1.6 × 0.18 m, pale dry glints 0.48 × 0.045 m. Normal perturbation 0.10 / 0.055 / 0.018 respectively. Let interiors rest between bands; glints cover <9% of a face.

**Compositing contract.** Prefer one explicit transmission composite to stacked alpha sheets. Render opaque scene colour and depth first. Render animals and interior painted depth into a separate linear water-interior target (half resolution, full resolution for near hero silhouettes if needed). Rasterize nearest visible water surface with depth test against opaque geometry, sample the separate captures, write a fully composed fragment and depth. Never sample the target being drawn into. Behind the face, procedural depth planes at 2.5 and 7 m carry broad, slow strokes at 45% and 16% contrast; no duplicate transparent shells crossing each other. Render foam, spray and airborne mist after water, depth-tested, premultiplied and sorted in coarse back-to-front slices.

```glsl
float nv = clamp(dot(N,V),0.0,1.0);  // V points to eye
float fres = 0.025 + 0.975*pow(1.0-nv,5.0);
float path = clamp(insideDepth/max(0.32,nv),0.2,12.0);
vec3 trans = exp(-vec3(0.30,0.085,0.065)*path);
vec3 scatter = mix(deepBlue,viridian,smoothstep(0.06,0.86,u));
scatter += mint * (0.19*pow(max(dot(-V,L),0.0),3.0) + 0.08*mark);
vec3 body = insideRGB*trans + scatter*(1.0-trans);
vec3 water = mix(body,skyReflection,0.08+0.70*fres);
water += rimRGB * (0.22*fres + 0.32*lipMask);
```

`insideDepth` is metres from face to the interior paint or silhouette; default 6 m. `L` points to key. `deepBlue=#082849`, `viridian=#168D84`, `mint=#70DCC9`, `rimRGB=#B7F5DF`. For intact sea use opaque capture for shallow bottom and replace interior with reflected sky at grazing angles. Keep face refraction offset ≤2.0 physical pixels, ≤0.5 px over fauna, reject samples crossing an opaque depth edge. Preserve silhouette value by reducing foreground strokes 70% within the animal mask and a 2 px feather. No fauna visible above the roof, beyond shore or between the walls.

**Wildlife blocking.** Place animals at `x=σ*(W+offset)`, `y=b+fraction*H`; enable only at `P>0.92`, `E>0.9`, before `M>0`. Swim primarily along Z, ribs lit from above, near-black indigo underside `#09233B`, jade contour `#569B97` covering ≤5% of body. Aim for 2.2:1 luminance separation from surrounding lit water. Body and tail have thickness; vary orientation ±12° to catch light.

| Encounter | Side, station | Offset / fraction | Size and motion |
|---|---|---|---|
| Silver shoals | Both, 32 / 55 / 96 / 139 | 1.8–4.5 m / 0.18–0.52 | 28 fish per shoal, 0.24–0.60 m; seeded schooling arcs, tails 2.1 Hz |
| Manta | +, 44 | 3.2 m / 0.46 | 4.8 m span, banks 26°, wing lag from root to tips 0.7 s, 0.24 Hz |
| Turtle | −, 76 | 2.3 m / 0.42 | 1.65 m shell, front flippers scull 0.31 Hz, one slow turn |
| Whale | +, 119 | 4.0 m / 0.54 | 14 m nose to fork, 3.4 m deep, vertical fluking 0.13 Hz, single pale throat line |

Trigger each hero once at player station 18 m before its anchor; over 24 s travel `anchor+6−12*S(0,24,elapsed)` with vertical excursion ≤0.8 m. Idle within ±2 m of the start and end points before and after, blending velocity over 0.8 s. The animal crosses the gaze even if the player stops. The whale moves soundlessly across one brighter band; keep its flank free of bubbles.

**Crest and collision.** Three connected foam ribbons follow `u=0.94,0.982,1`, widths 0.18 / 0.42 / 0.75 m with noise-cut holes and 0.9 m overhang. Base `#9BD8D1`, ridge `#E1F6E3`, isolated gold flecks at dawn. Seed 1,600 recycled droplets per wall in visible 45 m neighbourhoods; launch 1.4–4.5 m/s up, 0.3–1.2 m/s inward, gravity 7.8 m/s². Mist: 32 stretched soft cards per wall, 2–7 m, rise 0.65 m/s, opacity ≤0.075 each. At impact use a moving strip `abs(closeTime−hit(s))<1.4`, a white-gold fan up to `E*11 m` above the collapsing lip, 0.18 s bright edge, 2.8 s spray, 6 s residual mist. Keep the exposure fixed. Return to a mirror with two expanding low-amplitude rings launched at `s=90`, radii 2.4 and 3.1 m/s, amplitude ≤0.035 m. Reflect sky plus a vertically compressed, softly broken far-bank silhouette; no full scene rerender required.

### 3.4 One breath from the sky to the sand · *ruach*

Begin with two almost imperceptible blue-black ribbons bending under the midnight surface. Coil them with the same function as sky vortices A and B. At the gesture, follow a single gold fleck from the base of a spiral, down a long diagonal, into the white cut on the water. Everything it passes bends **west**. Let reeds and robe hems register the wind between visible gusts. This is the Genesis 1:2 → Genesis 8:1 → Exodus 14:21 connection in motion.

1. **Descent, parting seconds 0–3.** For each of A and B take a frozen witness eye `O=(0,2.97,9)`, vortex centre `c`, tangent `R` and elevation tangent `U`. Start at `O+225*c`; first Bézier control `start+42*sign(turns)*R−24*U`; second control `(±9,18,−201)`; end `(±2,0.6,−180)`. A uses negative X. Fade the upper 15% into the dome using the same phase, noise and colour as that spiral. Reveal along the curve with `S(0,3,partingTime)`. Reproject from world space as the visitor looks around. Match the sea branch tangent over its first 6 m.
2. **Sweep, seconds 3–12.** Front station `180−20*(partingTime−3)`. At any station use `q=vec2(x,s+20*(partingTime−3))*0.041`, `f=curl(q)`. Flow in world metres/s is `(2.3*f.x,0.65*f.y,+20)`. Add the same `f` to sea normals, wind strokes, mist and gusting hems; phase is stationary on the moving front. A cyan-green indentation 0.22 m deep precedes `arrival(s)` by 0.20 s. The thin gold line widens into the two wall feet in its wake. At each split branch turn a third of the ribbons upward using the climbing wall UVs; send the rest west over the exposed floor, `y=bed(s)+0.55+0.30*f.y`. Fade each at landfall. Keep the travelling front visible from shore with a narrow 2.5 m high spray fan.
3. **Drawing.** 14 tapered ribbon strips of 72 segments, width 0.08–0.44 m on sea, up to 1.5 m aloft. Parallel-transport the width vector along the spline. Sample broken brush alpha with 3–6 streaks per width; soften at scene depth over 0.16 m. Alternate `#87DACC` at 0.15 opacity with straw `#FFE19A` at 0.24, capped composite opacity 0.42. Only scattered flecks reach bloom. At seconds 1.6–4.4 two short eddies already in the camp spiral once around the extended forearm at a 0.19–0.32 m radius, then drift away to `+Z`. Leave the palm readable. No projectile leaves the staff.
4. **Sustain.** `wind` is 0.18 at rest, reaches 1 via `S(0,3,partingTime)`, settles to 0.42 via `S(12,18,partingTime)` and drops to 0.06 via `S(4,14,closeTime)`. Reduce the 20 m/s transport to 5 m/s after the sweep, integrating phase continuously. Retain two faint high ribbons on each side all the way through the walk. Cloth, flame and reeds sample a low-pass version with 0.18 s response; let heavier hems lag by another 0.23 s.

## 4 · What touches the feet

### 4.1 Paint and relief atlas

Per material family generate one seamless 1024² canvas tile representing 3.2 m at close range. Use a deterministic array of strokes for all channels. Draw each stroke across wrapped boundaries, including diagonals. Use sRGB pigment bytes for albedo, a scalar height buffer for normals and a linear roughness buffer. Generate once before entry; no per-frame canvas work.

| Layer | Dabs per tile | Length × width, texels | Orientation / pigment |
|---|---:|---|---|
| Ground | 310 | 88–230 × 28–72 | Earth along Z ±24°, stone along bedding ±12°; base ±8% value |
| Broken body | 1,600 | 22–94 × 5–19 | Follow low-frequency curl ±17°; one warm or cool neighbour per dab |
| Dry bristle | 4,800 | 6–31 × 1–4 | Same tangent; 12% intermittent air gaps, pale tips |
| Mineral | 2,100 | 1–5 × 1–3 | Sparse ochre, bone and umber inclusions; avoid pure white |

Give each dab a convex centre, raised outer ridge and three shallow longitudinal furrows. Accumulate up to 2.2 mm relief on earth, 4.6 mm on stone, 0.6 mm on cloth. With height in metres and `dx=3.2/1024`, encode `normalize(vec3((hL−hR)/(2*dx),(hD−hU)/(2*dx),1))*0.5+0.5`. Use tangent +Y upward consistently. Roughness varies ±0.045 by dab and drops 0.025 on polished ridges. Sample the tile again at 0.37 scale, rotated 29°, weight 0.22; a 15 m pigment wash breaks repeat. Use world XZ for floor and fourth-power triplanar weights for boulders, transforming blended normals into a common space.

### 4.2 Yabbashah and the wet edge

Define `rimDistance=halfWidth(s)−abs(x)`, `wetRim=1−S(0.55,2.45,rimDistance)`. In the sea `dry=open(s)*(1−wetRim)*(1−flood(s))`. Pre-opening submerged substrate stays dark. As each section opens uncover a pale, chalky **firm** centre, fully dry for `|x|≤8.55` in the main body. Use only local dry dust from human steps; no ankle splash, damp prints or puddle down the aisle. The world wetness exception for Egypt is defined in §5.3. Outside water, a 1.1 m tideline darkens the shore on the flanks only; continue dry ochre through both mouths.

| Surface | Pigment pair | Roughness / metalness | Shape |
|---|---|---|---|
| Firm limestone sand | `#DEBA80` / `#BF945F` | 0.87 / 0 | Low wind combs 0.17–0.31 m apart; relief via normal |
| Wet basalt | `#1E3141` / `#394755` | 0.24 / 0 | Rounded fractured shoulders, intermittent 0.04 m reflected lines |
| Western sandstone | `#754832` / `#BC8054` | 0.79 / 0 | Angular strata dipping 12°, bevel 0.03–0.14 m |
| Shell / old coral | `#D7C8AB` / `#A76551` | 0.44 / 0 | Broken scallops, cup coral, antler branches with thick roots |
| Kelp | `#234843` / `#766437` | 0.32 / 0 | Flattened 0.04–0.09 m ribbons adhering to stones |

Mask scatter against the analytic routes. At `rimDistance=0.1…2.3` distribute 1.8 basalt pebbles/m², 0.9 shells/m², 0.18 kelp clumps/m²; 2–5 shells grouped near one larger rock. Hero coral groups at `(x,s)=(−9.8,39),(+9.5,56),(−9.7,91),(+9.9,133)`; height 0.28–0.72 m. Between files only flat shell fragments below 0.025 m. Within `|x|<1` leave clear limestone. Build rocks from subdivided irregular convex masses, flatten bottom 18%, cut two or three facets against strata, share 12 seeded variants. Western headlands centred `(±31,bed(−14),14)` rise 16–23 m with 9–13 m footprints. Frame the night sky without blocking the ridge.

**Projected caustics.** On ground receivers only, `p=vec2(x,s)`. Sample a periodic distance-to-cell-edge texture twice: `a=edges(0.61*p+0.12*curl(0.21*p)+t*vec2(0.026,0.041))`, `b=edges(0.84*rot(0.62)*p−t*vec2(0.032,0.021))`. Distances expressed in cell widths. `net=pow(1−S(0.012,0.070,min(a,b)),2)`. Multiply by `open*(1−flood)*E*(0.055+0.27*S(4,10,abs(x)))*max(N.y,0)` and by directional visibility. Add diffuse irradiance in `#6CD9D3`, broken with 22% `#F5C16E` near lanterns. Keep the centre matte: moving light passes over stationary grains. No projected light on faces.

### 4.3 Yam Suph · the two banks rhyme

Instance 22 clumps per side per bank at `|x|=9.6…34`, west `s=−4.2…0.7`, east `s=179.3…184.2`. Exclude the pillar's initial foot by 4 m. Add short foreground tufts at `(x,s)=(+8,−5),(−7.8,−1.2),(±8.3,181.5)` outside the file envelopes, shifting outward if needed. Each clump has 17–39 tapered stems 0.65–2.45 m high, 3–5 sword leaves, one papyrus fan on every fifth stem. Use 4 vertical bend segments and a solid silhouette for seed heads. Group instances into 12 m culling cells. A smaller reed-filled hollow beyond the eastern lip frames Miriam at `s=223…226`, `x=−10…+6`.

At normalized stem height `v`, displace Z by `height*v²*(0.07+0.24*wind+0.043*sin(3.1*t+phase)+0.018*sin(8.4*t+phase))`; X sway uses 0.036 times height at 1.7 rad/s. Pin roots, vary phase coherently per clump. Midnight `#122E36` against cobalt, pale seed heads trembling before the gust. At dawn shift to `#735A34` with a `#FCD47D` transmitted rim on sunward edges. Hold a distinct dark gap between each drum and the nearest fan.

## 5 · People, fire and the weight of gesture

### 5.1 Moses and the households

**Moses** stands 1.86 m to crown, 0.52 m across the shoulders. Use a slightly forward neck, angular brow, broad nose plane, warm umber skin, cheek and temple highlights, swept grey hair and a 0.27 m silver beard in 11 irregular tapered locks. Keep a clear triangle of air below the raised elbow. A bone linen tunic `#D7BE91` shows through a split indigo under-robe `#273953`; the asymmetric madder cloak `#843E30` falls from left shoulder to right calf with a single ochre selvedge. Model its hem as two thick edges. Vary folds with 19 longitudinal ribs and 12 horizontal rings, pin shoulders and belt, gust at most 0.24 m at the free corner. Aim for 26k triangles within 12 m, 8k to 45 m, 1.8k beyond. Keep beard, staff, arm gap and cloak wedge at every level.

The 2.22 m shepherd's staff has a 28 mm grip radius tapering to 17 mm, nine uneven spine controls, an open 0.12 m hook, one healed knot, weathered `#64432B` wood and a thumb-polished band. Draw the grain along the spline. When raised, tilt 8° outboard; on return plant beyond the shoulder. The same pillar light that warms the ear catches the wood. Limit the gold rim to a broken 1–2 px strip at witness distance. **No inherent glow, lightning, runes, laser or striking motion.** Environmental wind passes around his hand. During the second gesture the palm opens a moment before the water moves.

**Crowd construction.** Sculpt heads as tapered crania with jaw, nose wedge, orbital shelf and separate scarf or hair mass. Use 7–9 torso rings and paired leg forms under 14-sided garments; suggest knees by pushing folds with the stride. Sandal straps, fingers bracing a vessel and a folded cloth edge matter more than repeated facial markings. Vary adult height 1.52–1.88 m, skin from `#603B2D` through `#AA6845` to `#C08C67`, cloth among flax `#D0B68A`, clay `#995642`, date `#6B4733`, lichen `#737753`, woad `#34546D`, plum `#654050`. Choose two related cloth colours and one muted stitch per household. Leave 35% of heads uncovered.

| Share | Silhouette | Motion cue |
|---:|---|---|
| 26% | Traveller with cross-body bread bundle | One hand holding knot; glances back at ridge |
| 21% | Water carrier, bulbous shoulder jar | Counter-lean 6°, free hand balances |
| 17% | Lantern bearer | Lamp at hip or sternum; swing ≤7° |
| 14% | Elder with walking stick | Incline 8°, shorter step, stick lands with opposite heel |
| 12% | Guardian and smaller child in adjacent slots | Look toward each other, shorten inner arm swing |
| 10% | Weaver with rolled rug or tied basket | Shoulder silhouette and contrasting warp stripes |

Give all figures a breathing phase and a weight-bearing leg. At the shore 30% look back, 45% toward Moses, the rest toward family. On movement use stride length 1.58 m per complete left-right cycle at 1.62 m/s, phase from distance, hips ±3°, shoulders counterrotate 5°, vertical rise 0.026 m twice per cycle. Plant the active sandal against `ground`; robe hem lags 0.14 s. Dust puffs 0.08–0.22 m high, lifetime 0.55 s, only when dry. Batch by silhouette and detail: nearest 14 at ≤6k triangles, next 54 at ≤1.4k, rest ≤360 each. Use instanced joint phase offsets for the two distant bands; change at 14/40 m with 2 m hysteresis, preserve phase. Keep the lamp-bearing hand solid against the water.

### 5.2 The held flame

Use a hand-pinched terracotta saucer 0.135 m long, 0.094 m wide, 0.052 m high. Offset its spout toward the centre of the picture, expose the charred flax wick, soot ring, black oil ellipse and thumb impression. Clay `#9C5032`, rim `#D38B54`, soot `#281D22`, oil roughness 0.16. A wrapped wrist and thumb enter from the lower right. Draw in a separate camera-local layer after world depth, before bloom; exclude it from world fog and shadows.

Pin flame base at screen UV `(0.842,0.823)` from top left, view depth `k=0.40 m`. Camera local `x=(2*u−1)*k*tan(fovY/2)*aspect`, `y=(1−2*v)*k*tan(fovY/2)`, `z=−k`. Scale rig to limit vessel width to 12–17% of the screen; keep all but flame below the lowest quarter. Two nested tapered flame meshes, 0.038–0.057 m tall: blue foot, ivory `#FFF1C2 × 4.6` heart and `#FF992E × 1.7` translucent sheath. Multiply light by `1+0.054*sin(13*t)+0.031*sin(21.7*t+1.2)+0.045*noiseSigned(t*3.7)`. Tip leans up to 12 mm downwind transformed into view coordinates. Low-pass wrist motion, 4 mm step amplitude; settle on idle. `L` lowers and extinguishes over 0.36 s; raising takes 0.48 s. Respect the toggle through every act. At dawn the remaining flame pales against the sun. Keep the player’s choice on replay.

### 5.3 Egypt and the stalled axle

Use a thin two-wheeled platform 1.55 m wide, curved rawhide rail, two 1.12 m diameter bronze-rimmed spoked wheels, bent yoke, taut reins, two horses and two standing figures per vehicle. Horse withers 1.52 m, high neck arch, separate lower legs and a flag of dark mane. Narrow linen kilt, ochre cuirass, single raised spear and vermilion pennant break the horizon. Bronze `#A5713F`, metalness 0.72, roughness 0.36; crimson `#8E2924` and ember tips `#FF5428 × 4`. The twelve readable vehicles lead a much larger implied army: repeat silhouettes and dust in five receding arcs on the ridge. Leave spaces between torch groups so the eye can count wheels.

Derive wheel rotation from distance / 0.56. Stagger the horses' 2.05 Hz gallop by a quarter-cycle and rig the trace straps to both anchors. At pursuit second `18+0.18*rank+0.07*file`, wobble the axle ±11° at 2.8 Hz, lose synchronization between wheels, sink the outer hub 0.24 m over 1.4 s, pitch the platform 6°, turn the team 9° and throw a brief fan of grit. Two foreground wheels cant out to 26°. Shake pennants and drop one torch. Hold until the water covers the silhouette.

Only now add **local wheel mud**: per wheel project a rotated ellipse with radii 0.44 × 1.20 m, feather 0.13 m, `#50382C`, roughness 0.19. Confine flecks and wet spray to 1.3 m from contact; 18 particles/wheel, 0.6 s lifetime. No global muddy material switch. Kill decals beneath the returning roof. The movement reads as a sudden loss of order. Avoid framing individual deaths.

### 5.4 The two faces and the Morning Watch gaze

Build a tapered vortex from 24 vertical rings × 40 sides, two nested helical flame sheets, 36 large smoke lobes and a broad rolling cap. Let `v` be normalized altitude. Radius `3.6*(1+0.20*sin(11*v−0.74*t)+0.8*S(0.74,1,v))`, local twist `9*v−0.48*t+0.55*noise`. Sample rising strips at `v−0.13*t` and `v−0.22*t` with 0.09 circumferential curl. Use the same brush relief as the dome. Give flame tips gaps through which a dark core can be seen.

Use world azimuth, never camera direction. `east=vec3(0,0,−1)`; at each shell point `m=S(−0.24,0.24,dot(normalize(radialXZ),east.xz)+0.07*noiseSigned)`. Use the corresponding normalized foot-to-receiver XZ vector on ground and people. On the **western** half, opaque rolling obsidian `#101528`, violet `#302C45`, slate `#474557`, ember cracks ≤0.08 linear. On the **eastern** half, broken amber `#E97221 × 1.8`, molten cadmium `#FFBF34 × 3.6`, ivory `#FFF0AE × 6.5`. Offset dark lobes sideways so they frame the core from camp. Use a depth-writing, coverage-cut cloud core to stop additive sheets shining through the west. Until the pillar leaves its leading position the player sees its dark reverse edged with gold. Turn across the camp and see the faces exchange places. Warm glints along the inner walls decay with station as `0.24*exp(−s/85)`.

**Gaze cue.** The crown above `s=90` parts in two lobes over pursuit seconds 17.4–18. A vertical opening 3.4 m across reveals pale `#FFF1BC × 5.2`. At 18.0 a sun shaft descends from `(0,48,−90)` toward `(0,−5.7,−leadAxleS)`; its widening foot spans the chariots. Use 8 crossed slices, soft radius 1.7 m at source / 9.5 m at ground, integrated opacity ≤0.30, feathered projected pool radius 10 m. Modulate with smoke shadows and floating sparks. Keep the core fixed to the crown while the pool follows the slowing lead axle; split a secondary pale band toward rank three. The wheels fail with the first contact. Peak for 0.38 s, settle to 40%, taper out over closing seconds 0–2. The viewer sees the crown, shaft and axle line in a single reverse view. No literal eye, global white flash or beam from Moses.

### 5.5 The Song of the Sea

Place Miriam at `(-5.6,7.5,−222)`, turned toward the witness. A deep mulberry shawl, silver temple strand and upright stance distinguish her. Arrange eight women in a shallow arc behind her: for `i=0…7`, `x=−8+1.55*i`, `s=224+1.6*sin(π*i/7)`, feet at 7.5. Keep passing files beyond `|x|=9`. Clear reeds within 0.65 m of every foot and leave a sky window behind the raised instruments. The eastern reed bed visually continues up the bank. At dawn the figures face away from the rising sun; keep faces in soft reflected light and silhouettes edged in gold.

Model a round *toph* with 0.42 m diameter, 0.065 m wood rim, taut warm hide, three ties, no modern jingles. Miriam raises hers from hip to 2.14 m above ground over closing seconds 18–20; tilt the face 14° to the viewer for a readable ellipse. Four women answer 1.4 s later, four more after another 1.4 s. Alternate heel lift, a half-step and a gentle turn over 3.2 s; let a struck drum rebound 4°. At the response, a light catches each rim in succession. If the visitor keeps looking at the sea, allow the song to begin behind them; the space remains explorable. End on people rejoicing among reeds.

## 6 · Observatory of three chapters

### 6.1 The first frame

A dark ultramarine vault fills the browser. A single wandering ochre stroke rises from a small ark on the left, opens into a magnificent double wave at centre, and becomes the long descending ray of a Bethlehem star at right. A few broken stars rest below it like reflections on water. Lettering sits directly in the quiet sky. No cards, frame chrome, locks, horizontal shelf, persistent cursor reticle or progress meter. The central opening is already alive before the first input.

Use a separate hub scene. Camera `(0,0,12)` looking at origin, 42° vertical FOV. For top-left normalized screen position `(u,v)` and world Z `z`, let `h=2*(12−z)*tan(21°)`, `x=(u−0.5)*h*aspect`, `y=(0.5−v)*h`. Recompute on resize. Make all stroke and star paths local to their portal root. The radii below are proportions of viewport **height**, capped so each emblem fits its column. Use real depth up to ±0.4 m within a portal; avoid flat pictograms.

| Place | Centre `(u,v,z)` | Radius | Constellation / painted sculpture |
|---|---|---:|---|
| I · centre | `(0.50,0.443,1.0)` | 0.184 | 14 stars. Two curling translucent azure waves, one palm-sized figure on a shelf, a winding warm path through the gap. One gold point becomes the opening wick. |
| II · left | `(0.195,0.485,−1.15)` | 0.124 | 9 stars. A broad dark cedar hull with a low roof and a single ochre window; a white bird above one receding crest. Three short dry dabs suggest an emerging ridge. |
| III · right | `(0.805,0.485,−1.15)` | 0.124 | 11 stars. A long eight-rayed star, a low shelter cut from midnight blue and three tiny pools of light on the ground. Carry the pillar's ivory centre down to the shelter. |

Build the central wave on the left in local radius units using `(−0.20,−0.74),(−0.82,−0.46),(−0.94,0.04),(−0.68,0.56),(−0.31,0.79),(−0.10,0.56),(−0.31,0.36)`; mirror X for the other bank, lower its top by 0.07. Join points with broken gold leaf lines 0.8–1.2 CSS px, leaving a gap around each star. Hide closed circles. Hand-paint a dark, unbroken interval below each emblem for its title. Preview stars are 42% as bright as I, their geometry equally sharp. I breathes ±2.2% over 7 s, II and III ±1.3% over 9 and 11 s. Pointer parallax: maximum 0.6° yaw and 0.3° pitch, 0.4 s response. Keep text stationary.

### 6.2 Locked hub copy

Header: **Living Scripture**  
Subtitle: *Through the Waters of Chaos into New Creation*

| Chapter | Citation and status | Title | Teaser |
|---|---|---|---|
| Chapter I — Moses & the Sea of Reeds | Exodus 14–15 · Playable Now | THE PARTING OF THE DEEP | A wind sweeps the dark sea all night. Dry ground rises. Slaves walk through death into dawn. |
| Chapter II — Noah & the Ark | Genesis 6–8 · Constellation Preview | THE VESSEL ABOVE THE FLOOD | When the fountains of the great deep break open, a wooden ark carries a remnant toward a new earth. |
| Chapter III — The Birth of Jesus | Matthew 1–2; Luke 2; John 1 · Constellation Preview | THE GLORY MADE FLESH | Under a star in Bethlehem, the fiery Presence enters the world—to lead all creation on its final Exodus home. |

Header centre at 10% viewport height, subtitle at 17%, chapter Roman numerals and titles at 65% and 69%. Show just the focused chapter's name, reference/status and teaser at 76–89% in a shared central text area, default I. Use a small unboxed **Enter** at 93% for I. With a preview focused, replace it with **Coming Soon**; keep the reference/status verbatim. Hover, focus or arrow keys draw the constellation over 0.65 s and move the emphasis. Click, tap or Enter on I starts the crossing; II/III expose the teaser and stay in the observatory. Make controls real focusable DOM elements with descriptive accessible names. Escape from a preview returns focus to I.

Below 1.25 aspect, move the central emblem to `(0.5,0.36)`, previews to `(0.22,0.55)` and `(0.78,0.55)`, scale radii to `min(0.145*hScreen,0.22*wScreen)` and `min(0.083*hScreen,0.14*wScreen)`. Display Roman numerals by the stars, one selected title and teaser below. At less than 620 CSS px height let hub copy flow vertically and scroll. Retain keyboard access and the full text at 200% zoom.

**Entry dissolve, 2.6 s.** First 0.8 s, let the two preview constellations sink into dark blue. Over the next 1.0 s expand the central painted cut until its stars align with the sea horizon. Match the brightest star to the lamp's wick through a soft ochre iris, opacity peak 0.72; reveal the western plate over 0.8 s. Render and warm the world offscreen before starting; hold the breathing hub until ready. Avoid blank frames, loading percentages and bright white transitions.

## 7 · Lettering, silence and the master cue sheet

### 7.1 Lettering

Use locally hosted **Cormorant Garamond** Medium / Medium Italic for the wordmark and poetry, **Source Sans 3** Regular / Semibold for controls, numerals and references. Fallback Georgia / system sans. Keep font licence files with bundled fonts. No dependency on network access. Wordmark `clamp(40px,5vw,84px)` with 0.02 em tracking; chapter titles in upright serif 19–27 px, 0.075 em tracking. Act title 18–24 px, 0.16 em. Poetic lines in italic `clamp(23px,2.1vw,36px)`, line-height 1.27, balanced wrap at 44 characters, max width `min(84vw,42rem)`. References and controls 14–16 px, 0.09 em tracking. Preserve ordinary punctuation, case and the capitalized LORD.

Use solid `#F7DEAA` at the body of the stroke, a fine upper bevel `#FFF0CA`, lower edge `#C99856`; a stationary, subtle gold-grain mask at ≤4% luminance variation. Set a dark 0 2px 8px shadow. Place act titles centred at 18% from top, poetry at 73%, never simultaneously. If the projected hand, drum or face overlaps the lower zone, choose the upper zone **before** fade-in. Against bright dawn apply a local feathered navy underpaint, radius 1.4× text bounds, just enough for 4.5:1 text contrast. Avoid hard-backed panels. Use DOM text above output conversion for crisp glyphs and accessibility.

### 7.2 Exact on-screen lines

These are the complete story captions from [Section 4 of the brief](./biblical-scholarship-tim-mackie.md#4-curated-minimalist-poetic-beat-captions). Render the text inside the code spans, including straight quotation marks where shown. Scripture references are metadata for captions and pause view. Editorial act titles follow the biblical beats; engine phases identify the location and active interaction. The title of the Morning Watch arrives at the **end** of the long crossing; the far-shore title follows the return of the sea.

| Editorial act / source | Type | Text |
|---|---|---|
| I · Exod. 14:9–14 | Title | `THE SEA OF REEDS` |
| I | 1 | `Behind them, Pharaoh's chariots. Before them, the deep.` |
| I | 2 | `"Do not fear. Stand firm, and see the deliverance of the LORD."` |
| II · Exod. 14:19–22 | Title | `WIND OVER THE DEEP` |
| II | 3 | `Darkness to the empire. Fire to the free.` |
| II | 4 | `All night His east wind swept the waters—and dry land rose from the abyss.` |
| III · Exod. 14:23–28 | Title | `THE MORNING WATCH` |
| III | 5 | `At first light, the Pillar looked down—and the deep reclaimed the dragon's pride.` |
| IV · Exod. 15:1–21 | Title | `THE FAR SHORE` |
| IV | 6 | `"The LORD has become my salvation—He will plant us on His holy mountain, and reign forever."` |

### 7.3 Engine sequence and triggers

Use a fixed 1/60 s simulation step; cap resumed frame deltas at 0.10 s, pause on focus loss. Freeze all clocks on pause. Reference times include fades: title 0.5 s in / 0.65 s out, poetry 0.65 s in / 0.85 s out. Hold the remaining interval fully visible. No typing effect. A cue fires once per run. Keep more than two minutes of the walk free of narrative text at auto pace.

| Engine phase / local clock | Blocking | Caption window |
|---|---|---|
| I · Shore, 0–6 s | Start after entry dissolve. See the flame and the waiting crowd. Torches appear behind from 3 s. | I title 0.2–2.9; beat 1 at 3.3–7.9 |
| I · 6–14 s | Pillar crosses overhead. Nearby witnesses turn, then fall still. Allow the visitor to follow the light. | Beat 2 at 8.6–13.7 |
| I · 14–22 s | Pillar holds behind them. Let the player come to the shelf. | II title 14.2–16.9; beat 3 at 17.3–21.6 |
| II · Parting, 0–18 s | Raise, extend, descend, split, settle per §§1 and 3. Last near-shore lift finishes at 16. Hold two seconds to read exposed earth. | Beat 4 at 11.2–17.5; no words during the first opening |
| III · Walk, 0 s onward | Release bounds, start rows and Moses. Wait for free exploration. Lanterns, then fauna, then dawn draw the eye. | No story copy until first reaching `s=193`; then III title for 3.2 s |
| IV · Bluff, pursuit 0–23 s | Turn toward the west. Army enters channel at 9.44 s, crown opens at 17.4, wheels fail from 18, halt at 21. | Let the audience watch the crown without lettering |
| IV · Return, closing 0–14 s | Extend hand; curl begins at 1.9 s; middle impact at 4.5, shore fronts at 8.25, last roof down at 11.05. | Beat 5 at 5.4–11.8, over the fading spray |
| IV · Song, closing 14 s onward | Morning light reaches full strength. Guided turn from the mirror to the women over seconds 11.1–17.9, 0.8 s acceleration and deceleration. First drum at 18. Leave sea and plateau open to contemplation. | IV title 14.3–17.3; beat 6 at 21.5–29 |

**I → II.** At or after shore second 22 require `s≥−12`, `|x|≤4`, horizontal speed <0.18 m/s and Moses' chest within 32° of view for 1.2 continuous seconds. Use chest target `(-3.25,3.59,5)`. Offer a single faint “Stand firm” action after 8 s without progress; Enter guides to the witness position and facing before triggering. In guided mode reach the witness plate by second 20. Hold shore boundaries until parting second 18; moving or looking away never rewinds an active miracle.

**III → IV.** At `s≥203` enter the bluff phase; maintain the walk clock and actor simulation, including if a visitor arrives early. Wait for the actual last heel to clear `s=183`, Moses to reach his return mark and the III title to finish. Cue the turn with a glance and the sound of bronze. Start pursuit when `s≥209`, `|x|≤1.5` and gaze is within 35° of the western axis for 0.7 s. Apply the return boundary only then. A small “Look back” hint may appear after 6 s. Auto-pace ends at `s=210`, then turns only in guided mode. In manual mode offer Enter to guide the visitor onto the mark and turn. At pursuit 23 s start closing exactly once. On replay reset scene seeds, all event latches and clocks. Preserve accessibility and lamp preferences.

**Input.** First play: one fading hint, “WASD to walk · Mouse to look · P to walk with the procession · L for lamp”, idle gap after beat 4, visible for 5 s or until input. `P` toggles **Walk with Procession**, adjusting station along the centreline without stealing the visitor's gaze. A movement key cancels auto-pace. Optional guided framing can be selected before entry or on pause; use the §1.4 plates with cubic easing, turn ≤32°/s, no roll, any look input releases the lens. `Esc` pauses and releases the pointer; offer Resume, Captions, Reduced motion, Guided framing, Restart and Constellations on a quiet dark wash. Keyboard focus is always visible. After the final line disappears, `Esc` remains available; no timed ejection or completion badge.

**Comfort.** Honour reduced motion: disable parallax, forced turns, head bob, wrist bob, rapid torch modulation and camera shake. Replace the iris with a 0.8 s crossfade. Keep wind and miracle timing intact, reduce spray count and halo pulses, use deliberate user-triggered orientation changes. Captions can remain until dismissed in reading mode; pause the simulation at the end of the cue's hold interval. Keep all spoken or written meaning accessible without sound or mouse input.

## 8 · Final image and M5 budgets

### 8.1 Frame order

1. **Linear base.** Use half-float HDR intermediates where renderable. Draw dome, opaque world, crowd and depth. Resolve a read-only colour/depth copy for water. Skip the interior pass when no open wall is visible. Composite the sea per §3.3. Add atmospheric shafts, foam and soft particles with depth rejection, then the held lamp. No per-material display conversion in intermediate targets.
2. **Selective radiance.** Tag only star cores, the crescent, true flame interiors, a few wind flecks, the solar aperture and isolated spray sparks. Sample their linear radiance into a half-width/half-height mask using the same visibility and depth as the beauty view. Exclude skin, white robes, stars behind rocks, reflected highlights, ordinary foam, captions and water rims. If isolating with an extra render, retain black depth occluders with identical deformation and alpha tests. Run `UnrealBloomPass` offscreen with §2 values. Preserve a copy of the unblurred mask; if the pass returns source plus bloom, composite `base + max(processedMask−originalMask,0)` to avoid adding the cores twice. Reduce lamp contribution to 45%. The halo may touch neighbouring stars, never connect the whole sky into a fog.
3. **Relief harmony.** Before bloom addition, on static opaque earth, distant sky paint and rock only, sample luma at ±1 physical pixel along the projected brush normal. Add `clamp(0.035*(Yplus−Yminus),−0.008,0.008)` to local luminance. Reject material boundaries, depth jumps above 1% and high-contrast silhouette edges. If the mask is unavailable, omit this pass. Faces, writing, flame, wildlife and the entire chariot line retain original samples. No full-frame oil filter, temporal smear, depth of field or chromatic aberration.
4. **Colour.** With linear luminance `Y=dot(rgb,vec3(0.2126,0.7152,0.0722))`, tint shadows by multiplying toward `(0.94,0.985,1.06)` with `1−S(0.025,0.24,Y)`, highlights toward `(1.045,1.01,0.94)` by `S(0.50,1.8,Y)`. Halve both for skin. With `r=length(2*uv−1)/sqrt(2)`, vignette `1−0.105*S(0.52,1,r)`; lower to 0.055 at dawn. Add the isolated bloom in linear light after relief, before the display transform. No auto-exposure pumping as the player turns.
5. **Output.** Use `ACESFilmicToneMapping`, preset exposure, sRGB output, one final `OutputPass` for the display transform. Apply the same grade to hub sculpture, never to UI. If HDR renderability fails at startup, use a bounded linear colour path, explicit normalized emissive mask and scaled bloom threshold. Preserve cues, silhouette separation and readable text before extra reflections.

### 8.2 Resolution and limits

Treat these as **targets for profiling**, not measured device results. Start at `pixelRatio=min(devicePixelRatio,2,sqrt(4200000/(cssWidth*cssHeight)))`. Resize every dependent target from actual drawing-buffer dimensions; keep DOM type native. Target 60 fps, 16.67 ms/frame, GPU ≤13.5 ms, CPU simulation/submission ≤5 ms in parallel. First try 2× multisampling on the opaque target when supported; budget its resolve. Preserve high-frequency detail with mipmaps, analytic stroke antialiasing and up to 8× anisotropy on the ground where available.

| Cost centre | GPU target | Limit at the busiest plate |
|---|---:|---|
| Sky, ground, people, shadow | 4.8 ms | 750k visible triangles, one shadow map |
| Sea, animals, reflection | 3.5 ms | Two continuous surfaces; no per-wall scene captures |
| Mist, wind, spray, shafts | 1.7 ms | 4,800 visible particle instances, 96 soft cards, quarter-size shafts |
| Bloom, grade, resolve | 3.5 ms | One half-size bloom chain, one combined full-size grade |

Aim for ≤190 draw submissions in the beauty view and ≤280 overall; atlas garments, merge static stones per cell and instance torches, shells, reed clumps and fish. Reuse scratch targets and release the hub targets on entry. Avoid synchronous pixel readback and shader compilation during the gesture or impact. Validate half-float renderability, actual sample counts and browser memory pressure at startup. Keep a reduced configuration for battery and dense Retina windows.

If the rolling 120-frame 90th percentile exceeds 18 ms for two windows, reduce shaft taps 12→8, halve off-centre spray and mist, lower bloom input to one-third linear dimensions, then reduce pixel ratio by 0.12 per window to a floor of `min(1,initialRatio)`. Restore one step at a time after 8 s below 14 ms. Never change quality in the middle of a caption fade or a major gesture. Preserve hero silhouette meshes, depth, sea profiles, reeds, animal timing, frame-drums and the axial path even at minimum quality.

### 8.3 Acceptance plates and sign-off

- **Geometry:** sample both shores, `s=18,36,90,144,162` and eastern bluff. Verify floor contacts ≤2 cm error, `s=90` crest Y=24 m with noise disabled, no sea under the dry centre during the walk, and no exposed centre seam at rest. Freeze opening at 3, 7.5, 12 and 16 s to check east-to-west propagation.
- **Light:** place one test camera on each side of the stationary pillar. At equal distance Egypt receives no fire key. From the witness plate see a raised wooden staff, open palm, two separate currents and a clear gold edge. Disable bloom and confirm the story still reads.
- **Traversal:** validate auto, fast manual arrival, a 60 s stop at the whale, walking back, pausing in mid-lift and replay. No chase until the actual tail is safe. No player snap, wet human footprint, buried foot, duplicate caption, orphan particle or time jump.
- **Reverse frame:** test `pursuitTime=18,21` and `closeTime=0,4.5,8.25,14,20`. See crown and bogging before impact; no gore, survivors in the sea or shaft after the close. From the same bluff, turn east for the first responsorial drum lift and back west for an undisturbed reflection.
- **Legibility:** inspect the moon, a nose profile, turtle flipper, wheel spokes and drum circle at 1440×900 and 1728×1117 CSS px on Retina, then a narrow 390×844 viewport. Check reduced motion, keyboard navigation, captions at 200% and all preview paths. Compare the hub and six lines character-for-character with scholarship §4.
- **Performance:** profile a complete traverse in both target browsers, including a fast pan across the fire, looking vertically between crests and the dawn impact. Record actual drawing-buffer dimensions, frame-time percentiles, peak submissions, thermal behaviour and quality changes before calling the budget proven.

Engineering references: Three.js [colour management](https://threejs.org/manual/en/color-management.html), [selective bloom example](https://github.com/mrdoob/three.js/blob/dev/examples/webgl_postprocessing_unreal_bloom_selective.html), [UnrealBloomPass](https://threejs.org/docs/#UnrealBloomPass), [OutputPass](https://threejs.org/docs/#OutputPass) and [fog equation](https://github.com/mrdoob/three.js/blob/dev/src/renderers/shaders/ShaderChunk/fog_fragment.glsl.js). Use the project's installed revision for integration. The numerical values, layouts and performance limits in this bible are project art direction.
