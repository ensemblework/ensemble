# `@ensemble/ide-theme`

Editor colour themes, used by `hub-web` and `hub-api`, for Code's window, plot code panes and the diagram editor: the built-in themes, VS Code theme conversion (JSON, JSONC and VSIX), Open VSX theme IDs and favourites. Product behaviour: [docs/16_CODE_TAB.md](../../docs/16_CODE_TAB.md) (theme picker).

## Layout

| Path | What it does |
| --- | --- |
| `src/convert.ts`, `color.ts`, `jsonc.ts` | Turn a VS Code theme into Ensemble's palette and token roles |
| `src/builtins.ts`, `themes/` | The included themes, as normalised JSON |
| `src/extension.ts` | Read a theme from a VSIX or Open VSX |
| `src/favourites.ts` | Favourites list and its limit |
| `src/attribution.ts` | Licence and author for each included theme |
| `scripts/normalize-themes.ts` | One-off tool that produced `themes/` from upstream theme files |

## Test

```bash
pnpm --filter @ensemble/ide-theme test
pnpm --filter @ensemble/ide-theme typecheck
```
