# Hybrid 2.5D PixelLab pipeline

## Fit decision

PixelLab is approved for the billboard pass. Its first-party MCP includes
persistent character creation and animation, 4/8-direction character views,
transparent map objects, palette/style references, inpainting and editing. The
API's 64–128 px character and animation sizes suit Promptly Dead's 640×360
pixelated internal render. See the official [MCP tool catalog](https://www.pixellab.ai/mcp),
[API capability matrix](https://www.pixellab.ai/pixellab-api), and
[animation limits](https://www.pixellab.ai/docs/tools/animate-with-text-new).

The global MCP registration uses native streamable HTTP and reads its bearer
token from `PIXELLAB_API_TOKEN`. No credential belongs in this repository.

## Visual contract

- Keep the fixed-camera Three.js rooms, depth, collision, lighting, labels and
  physical danger linkages. A generated image never becomes game truth.
- Replace characters and selected interactive props with camera-facing planes.
  Each plane may choose a directional frame while still facing the camera.
- Target 64×64 for ordinary characters and 96×96 or 128×128 for large actors.
  Use transparent PNG, crisp single-color outlines, no antialiasing, no baked
  text, no opaque background and no baked floor shadow.
- Use a low-top-down three-quarter view, restrained 16-bit console palette,
  chunky readable silhouettes and sparse one-pixel dithering. Preserve the
  room palettes: rust/torch Cell Block, blue-gray/gold Vault, umber/teal Stacks,
  burgundy/brass Gallery.
- Anchor characters at the midpoint of their bottom opaque pixel row. Keep a
  separate code-rendered contact shadow so animation frames do not wobble.
- Use `NearestFilter`, no mipmaps, sRGB color, alpha testing and fallback
  geometry when an asset is missing or fails to load.

## As built (2026-08-12)

All seven actors are PixelLab billboards: the hero in both inventory states,
the gnoll, Pip, Sir Reginald, Warden Moth, Librarian Wick and Curator Vale.
Everything else in every room stayed 3D, and that is a decision rather than a
remainder.

Props here are not decoration, they are the fairness contract, and most of
them make their point by moving: the chest lid breathes, the shelf lays across
the chasm, the latch pulls, the red cord drops the chandelier, a stamp lands on
a record. A camera-facing plane cannot show any of that, and the visual
contract above already reserves doors, the chasm and causal rigging for 3D. The
remaining props — keys, sword, scrolls — read cleanly as low-poly and share the
rooms' own geometry, so the finished look is a 3D world with pixel-art actors
rather than a half-flattened one.

`tools/build-pixel-sheets.mts` builds every runtime sheet from a downloaded
bundle and writes `assets/pixel/manifest.ts` in the same pass, copying each
prompt, character id and generation date out of the bundle's own
`metadata.json`. Sizes, anchors and frame counts are measured from the pixels.
Nothing in the manifest is typed by hand, so art and provenance cannot drift
apart, and `npm test` re-checks every declared sheet against the file on disk.

Each actor's frames are cropped to one union box covering every clip and
direction, which is why a swing or a fall never shifts the actor between clips
and why the whole reviewed set is under a quarter of a megabyte.

One clip is not template-derived. The `falling-back-death` template redrew the
gnoll as a different creature — a red humanoid with none of the standing
sprite's fur, club or horns — so the fall is the v3 custom clip
`gnoll-death-v3`, generated from the gnoll's own eight rotations and reviewed
frame by frame against the idle sheet. Template first is still the cheap default;
when a template loses the character, escalate rather than ship the mismatch.

## Production order

1. Pilot the shared hero and Level 1 gnoll. Generate one base character each,
   lock the palette/outline, then derive idle, walk, attack and gnoll-death
   animations from those saved character identities.
2. Integrate the pilot behind a manifest-driven loader and validate silhouette,
   alpha, feet anchoring, depth occlusion, clicks and reduced motion at 640×360
   and a narrow viewport.
3. Generate Pip and Sir Reginald, then the Vault's Warden Moth and mimic chest,
   the Stacks' Librarian Wick, and the Gallery's Curator Vale. Ghost opacity is
   applied at runtime, not baked into the PNG.
4. Generate high-value prop billboards: sword and keys; shelf/plank and chest;
   catalog, scrolls and bronze ear; precedent records, Verdict Frame, latch and
   red cord. Keep walls, floors, bars, doors, chasm and causal rigging in 3D.
5. Add only animations that communicate state: idle, walk, hero attack, gnoll
   death, ghost idle, mimic breath, accepted verdict and the two fatal verdict
   motions. Static props stay static.
6. Review every batch before expanding it. Premium generation capacity permits
   iteration; it is not a reason to propagate an unapproved style.

## Asset and provenance contract

Generated files live under `assets/pixel/<actor-or-prop>/`. Each approved asset
must have a manifest entry containing its runtime id, relative PNG path, frame
size/count, anchor, animation rate, PixelLab tool, character/job id when
available, seed, prompt, palette/style reference, generation date and review
status. Raw candidates stay outside the runtime manifest.

The renderer must treat manifest data as presentation metadata only. Exact
paths, entity ids, collision, review state, victory and deaths continue to come
from the deterministic world and engine.

## Acceptance checks

- Transparent edges contain no matte fringe and every frame has identical
  dimensions and anchor placement.
- Characters remain recognizable at 1× internal resolution and at CSS upscale.
- No billboard hides a required path plaque, hazard label or physical causal
  link in any room.
- Raycast/click targets remain at least as usable as their 3D predecessors.
- Missing textures produce no gameplay change, crash or invisible interactable.
- Motion honors reduced-motion mode; idle loops are quiet and bounded.
- The browser console is clean, textures dispose on teardown, and the full
  deterministic test suite remains unchanged by art availability.
