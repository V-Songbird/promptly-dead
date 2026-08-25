# Security Policy

## Supported versions

Promptly Dead is a static browser game with no server and no accounts. Only the
current `main` branch is supported. Fixes land there and nowhere else.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub's
[Security Advisories](https://github.com/V-Songbird/promptly-dead/security/advisories/new)
form. You should get a first reply within seven days.

Useful things to include: what you found, how to reproduce it, and what an
attacker could do with it.

## Scope

The game runs entirely in the browser and talks to no server of ours. The things
worth reporting are:

- Cross-site scripting through anything the player types into a plan.
- Anything that escapes the same-origin asset loading in
  `src/pixel-billboards.ts`.
- A supply-chain problem in a dependency, or in the copy of Three.js committed
  under `vendor/three/`.

Out of scope: puzzle solutions, ways to skip a room, and anything about how a
third-party static host is configured.
