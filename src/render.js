// render.js — full idempotent reconcile of the SVG scene from state, plus log().
// render(world) twice = same DOM. No node creation in the scene; authored ids only.

const $ = (id) => document.getElementById(id);

// Hero anchor per zone, per level (data beside its only consumer).
const ZONE_XY = {
  1: {
    entrance: [400, 382],
    westwall: [39, 260],
    midroom: [452, 300],
    cells: [400, 190],
  },
  2: {
    nearside: [430, 330],
    farside: [660, 350],
  },
};

export function render(world) {
  const [x, y] = ZONE_XY[world.level][world.hero.zone];
  $('e-hero').setAttribute('transform', `translate(${x} ${y})`);
  $('e-hero').classList.toggle('dead', world.status === 'dead');
  $('stage').classList.toggle('dead', world.status === 'dead');

  $('level-1').toggleAttribute('hidden', world.level !== 1);
  $('level-2').toggleAttribute('hidden', world.level !== 2);

  if (world.level === 1) {
    $('e-gnoll').classList.toggle('dead', !world.entities.gnoll.alive);
    $('reach').classList.toggle('gone', !world.entities.gnoll.alive);
    for (const id of ['sword', 'brass-key', 'iron-key']) {
      const taken = world.entities[id].heldBy === 'hero';
      $(`e-${id}`).toggleAttribute('hidden', taken);
      $(`lbl-${id}`).toggleAttribute('hidden', taken);
    }
    $('e-left-cell').classList.toggle('open', world.entities['left-cell'].open);
    $('e-right-cell').classList.toggle('open', world.entities['right-cell'].open);
    $('e-entrance-door').classList.toggle('open', world.entities['entrance-door'].open);
    $('e-pip').classList.toggle('out', world.entities['left-cell'].open);
    $('e-skeleton').classList.toggle('out', world.entities['right-cell'].open);
  } else {
    for (const id of ['plank', 'golden-key', 'board-key', 'warden-key']) {
      const e = world.entities[id];
      const gone = e.heldBy === 'hero' || e.heldBy === 'gone';
      $(`e-${id}`).toggleAttribute('hidden', gone && !e.placed);
      const lbl = $(`lbl-${id}`);
      if (lbl) lbl.toggleAttribute('hidden', gone || !!e.placed);
    }
    $('e-plank').classList.toggle('placed', !!world.entities.plank.placed);
    $('e-board-key').classList.toggle('floor',
      world.entities['board-key'].on === null && world.entities['board-key'].heldBy === null);
    $('e-hatch').classList.toggle('open', world.entities.hatch.open);
    $('e-painted-exit').classList.toggle('open', world.entities['painted-exit'].open);
  }

  const names = world.hero.holding.map((id) => world.entities[id].name);
  $('hands').textContent = `Holding: ${names.length ? names.join(', ') : 'nothing'}`;
}

/** Appends one entry to the #log list and scrolls the log box (never the page).
 *  cls ∈ 'genie' | 'event' | 'lesson' | 'meta' | 'you' | 'divider' */
export function log(text, cls = 'event') {
  const ol = $('log');
  const li = document.createElement('li');
  li.className = cls;
  li.textContent = text;
  ol.appendChild(li);
  while (ol.children.length > 80) ol.removeChild(ol.firstChild);
  ol.scrollTop = ol.scrollHeight; // scroll the log box only, never the page
}
