# Privacy

Promptly Dead collects nothing.

There is no server, no account, no analytics, no telemetry, no advertising, and
no third-party script. Nothing you type into a plan ever leaves your device.

## What is stored on your device

The game keeps two values in your browser's `localStorage`, so the tab can be
closed and reopened:

| Key | What it holds |
| --- | --- |
| `promptly-dead.session.v2` | Your progress and the plan for the current room. |
| `promptly-dead.audio-muted` | Whether you muted the sound. |

Both stay on your device. Clearing your browser's site data for the page removes
them, and the game starts over.

## Network

The page loads its own files — code, sprites, and the committed copy of
Three.js — from the same origin it was served from. Asset requests are made
with `mode: 'same-origin'` and redirects are refused. There are no other
requests.

## Hosting

If you play a copy hosted by someone else, that host may keep its own server
logs, such as your IP address and the time of your request. That is between you
and that host. This project does not run one.

## Questions

Open an issue at
<https://github.com/V-Songbird/promptly-dead/issues>.
