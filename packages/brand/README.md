# `@ensemble/brand`

Ensemble's mark (Woven Chorus in Satin Gold), its motion, the agent and assistant marks, the CLI's terminal mark and the shared icon list. Plain JavaScript with `.d.ts` files, so every app can use it without a build step. Rules for using the mark: [docs/BRAND.md](../../docs/BRAND.md).

## Exports

| Import | What it gives |
| --- | --- |
| `@ensemble/brand` | `svgBody` and `staticSVG` for the mark in each tone |
| `@ensemble/brand/motion`, `/motion.css` | The animated mark and its states |
| `@ensemble/brand/agent`, `/assistant` | The agent mark, and the assistant launcher's sizes and spots |
| `@ensemble/brand/web-activity`, `/web-activity.css` | The activity mark used in the web app |
| `@ensemble/brand/cli` | The terminal mark and its frames |
| `@ensemble/brand/icons` | Favicon and app icon list used by the Hub, landing and docs sites |

## Generated assets

`assets/woven-satin.svg` and `assets/woven-micro.svg` are the sources. `pnpm brand:build` (`scripts/build-ensemble-brand.mjs`) regenerates `artwork.json` and every shipped asset in the apps, including the desktop icons and `apps/desktop/ui/ensemble-morph.js`, and records their hashes in `assets/generated.json`. `pnpm brand:check` fails if any of them is out of date. Change the sources, then run `brand:build`; do not edit generated files.

## Test

```bash
pnpm --filter @ensemble/brand test   # *.test.cjs
pnpm brand:check
```
