# assets/brand — provenance

Page art, not runtime art. Nothing here is loaded by `render.js` or listed in
`assets/pixel/manifest.js`; these files exist only for the browser tab and for
link previews, so they sit outside the sprite pipeline and its manifest.

Both were generated with PixelLab's `create_image_pixflux`, reviewed, and
committed as-is. Regenerating either one means replacing the row below too.

| File | Size | Tool | Job id | Seed | Prompt |
|---|---|---|---|---|---|
| `icon-64.png` | 64×64, transparent | create_image_pixflux | `45ac0a46-3a8b-4660-8eed-35d68c55a05c` | 7 | game icon: a human skull facing forward, bone cream white, dark empty eye sockets with a small amber ember glowing inside each socket, bold thick chunky silhouette, centered, dark dungeon fantasy |
| `social-card.png` | 400×224, opaque | create_image_pixflux | `90aa7e57-87ee-4917-ab3e-6915b24346ff` | 404 | wide key art, straight-on front view of a stone dungeon cell block, warm amber torchlight pooling on a sandstone floor, deep black shadows in the corners, two iron-barred cell doors along the back wall, a hunched brown hyena-headed gnoll standing on a dull red circle in the middle of the floor, a sword on a wooden rack at the left, a brass key hanging on a hook at the right, burning wall torches, gloomy PS1 survival horror mood, brown gold and black palette, no blue |

`icon-64.png` is the favicon and the apple-touch-icon. `social-card.png` is the
`og:image`, and its 16:9 shape is what makes it a `summary_large_image` card.
