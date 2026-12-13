# Credits

## 3D models

Models in `public/models/` come from Kenney (www.kenney.nl) and are released under
**CC0 1.0** (public domain). Each pack folder keeps its original `License.txt`.

| Pack | Used for |
| --- | --- |
| Castle Kit | Medieval–Gunpowder cities (keep, towers, walls), catapult, trebuchet, ore rocks |
| Fantasy Town Kit | Ancient–Gunpowder houses and buildings, banners, stalls, fountain |
| City Kit (Suburban) | Enlightenment–Industrial town houses |
| City Kit (Commercial) | Modern–Information towers and blocks |
| City Kit (Industrial) | Factory, water tower, tanks |
| Pirate Kit | Galleon and frigate (team sails), cannon |
| Nature Kit | Forests, crops, log stacks |

The model list is `src/render/models.json`. To refresh the files from the
downloaded packs: `KENNEY_DIR=/path/to/packs node scripts/assets.mjs`.

Models are baked at load time into vertex colours. Accent colours (castle
roofs and flags, banners, sails) become the team colour.

### Quaternius (quaternius.com), CC0 1.0

| Pack | Used for |
| --- | --- |
| Ultimate Fantasy RTS | Ancient–Industrial buildings: wooden fortress and First Age set, stone castle and Second Age set (team-coloured roofs and banners) |
| Stylized Nature MegaKit | Forests (broadleaf and pine trees, textured leaves) |
| Ultimate Animated Animals | Deer, red deer, aurochs (bull), wild horses, guanaco (alpaca) |
| LowPoly Animated Animals | Boar (pig), zebra, wild sheep |
| Modular Character Outfits – Fantasy | Citizens (peasant outfits) and Ancient–Industrial soldiers (ranger outfit) |
| Universal Base Characters | Heads, hair and the Modern infantry body |
| Universal Animation Library | Idle, walk, attack, work and shooting animations (baked into poses at load) |
| Animated Tank Pack | Tanks and battle tanks (repainted olive) |

The Fantasy RTS, Ultimate Animated Animals and Animated Tank Pack files came
from Quaternius's bundles on Poly Pizza (poly.pizza), which re-host the CC0 packs.
Weapons, shields and hats on the soldiers are original procedural models.

Files live in `public/models/q/`. `scripts/quaternius.mjs` simplifies the trees
(no normal maps, 256 px WebP textures), copies the chosen buildings under game
names and trims the animals to the clips the game plays:
`QUAT_DIR=/path/to/unzipped/packs node scripts/quaternius.mjs`.
The original FBX files stay in the source pack. `scripts/wildlife.mjs`
converts the pig, sheep and zebra to GLB with vertex colours and four
skinning weights per vertex. The pig is recoloured as a wild boar.

### Zsky, CC BY 3.0 (attribution required)

"Low Poly Military Vehicles" by **Zsky**
(https://poly.pizza/bundle/Low-Poly-Military-Vehicles-lSgBuYh48X), licensed under
Creative Commons Attribution 3.0 (https://creativecommons.org/licenses/by/3.0/).
Used for the gunship and attack helicopter and the armoured car (scout car).
Changes: recoloured (olive bodywork, team-coloured trim) and rescaled.
The files and a licence note are in `public/models/zsky/`.

### Individual models from Poly Pizza, CC BY 3.0 (attribution required)

| Model | Author | Used for |
| --- | --- | --- |
| "plane 2" | Jake Blakeley | Biplane |
| "Aeroplane" | Gilang Romadhan | Fighter |
| "Jet" | jeremy | Jet fighter |
| "Low poly Fighter" | Stephen Graybill | Stealth bomber |
| "low poly battleship" | angelo raffaele Catalano | Cruiser |
| "Simple Battleship" | Thomas de Rivaz | Destroyer |
| "artileria" | Andreev Evgeny | Field gun |
| "CANON.LONG.FAR.AWAY" | Семён Хазам | Howitzer |
| "Gun Cannon Turret", "Missile Turret" | Zsky | AA gun, mobile SAM |
| "Drakkar" | Aimé Tribolet | War galley |
| "M939 Truck" | J-Toastie | Rocket artillery (with an added rocket rack) |
| "Jet" (two models) | Poly by Google | Bomber, heavy bomber |

All licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/); recoloured,
rotated and rescaled. Links to each model are in `public/models/pp/License.txt`.
The bombard is Quaternius's "Cannon", the galley his "Viking Boat" and the
transport his "Small Ship" (all CC0). Cavalry and scouts ride Quaternius's
animated horse with a seated rider baked from the character set.

No assets from 0 A.D. are included. Their art is CC BY-SA 3.0, so using it would
require attribution and share-alike terms on those files.

## Everything else

Code, procedural models, terrain, UI and sounds are original to Lycius.
Fonts: Inter, Barlow Condensed and Cinzel (SIL Open Font License) via Fontsource.

## Music

- **Menu theme:** 'Song Of The Forge' by Scott Buckley - released under CC-BY 4.0. www.scottbuckley.com.au
  (<https://www.scottbuckley.com.au/library/song-of-the-forge/>, re-encoded to 128 kbps MP3 for the web.)

