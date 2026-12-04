# refs/

Reference images for the video: Dere's photos and the generated cast, props and places. Git ignores everything here
except this file and `.gitignore`. The same files are in `ugc-ciola/runs/demo-calibre/refs/`, where the `h3` and
`generate` jobs read them.

Every image is sRGB with no EXIF rotation. Phone photos come in Display P3 with a rotation tag, and video models read
both wrong: shifted skin tones and sideways faces.

## Dere

The originals are in `~/Downloads/Davide/`. `~/Downloads/Davide/reference/` holds the processed copies:

- `source/`: the six photos converted to sRGB, rotated upright, 2048 px on the long side.
- `crops/`: face crops from the photos in clean daylight or neutral light.
- `corrected/IMG_4396-grayworld.jpg`: the red elevator photo after gray-world white balance. The purple bathroom photo
  (`IMG_4871`) turned green when corrected, so it is not used.

| File                                                                | Use                                                                                        |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `dere-portrait.png`                                                 | Generated front portrait. The face reference (`<Picture N>`) for H3 and Seedance shots.    |
| `dere-character-sheet.png`                                          | Generated sheet: close-up, three-quarter, full body. For stills and as a second reference. |
| `face-front-daylight.jpg`, `face-front-cap.jpg`, `jacket-chest.jpg` | Real photo crops, for when a model must hold the real face.                                |

Wardrobe in every shot: khaki-olive chore jacket with a brown corduroy collar, open over a plain white tee, dark navy
trousers, white sneakers, thin red cord necklace. No cap, no glasses.

## Cast, props and places

Characters and props are on a neutral grey studio background in neutral light, so they carry their true colours. The
plates are in the film's pastel coastal light, because a place reference also sets the light of the shot.

| File                         | What it is                                                                                                                                                            | Scenes     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `mint-vendor-sheet.png`      | The mint vendor: early twenties, dark hair in a low bun, cream linen apron, sage tee                                                                                  | 1, 2, 8    |
| `pink-vendor-sheet.png`      | The pink vendor: mid thirties, reddish-brown beard, tan canvas apron, white tee                                                                                       | 1, 2, 8    |
| `mint-cart.png`              | Our cart: mint green, cream striped canopy, spoked wheels, chalkboard `$6`                                                                                            | 1, 2       |
| `mint-cart-bundle.png`       | The same cart after the change: chalkboard `3 for $15`, a three-scoop cup                                                                                             | 8          |
| `pink-cart.png`              | The rival cart: blush pink, white canopy, chalkboard `$6`                                                                                                             | 1          |
| `pink-cart-5.png`            | The same cart after the price drop: chalkboard `$5`                                                                                                                   | 2, 3, 8    |
| `walkway-plate.png`          | Chosen (2026-12-03): Ocean Beach promenade at golden hour, light haze, walkers, a queue at the mint cart, bench in front left. Same file as `walkway-plate-sunny.png` | 1, 2, 3, 8 |
| `walkway-plate-overcast.png` | Option B, not chosen: midday under bright soft cloud, busier, bench in front right                                                                                    | none       |
| `walkway-plate-fog.png`      | First version: thick fog, no people. Rejected as too liminal (2026-12-03)                                                                                             | none       |
| `parlour-plate.png`          | The pastel ice cream parlour: mint and cream tiles, counter, wall board `$6`, no people                                                                               | 4          |
