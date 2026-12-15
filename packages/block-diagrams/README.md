# `@ensemble/block-diagrams`

The text language behind Ensemble's diagrams and charts: parse, lay out, route arrows, draw SVG, print back to text and patch. The Hub's diagram editor and the API's diagram tools both use it.

Language reference: [docs/21_BLOCK_DIAGRAMS_DSL.md](../../docs/21_BLOCK_DIAGRAMS_DSL.md), [cheatsheet](../../docs/21_BLOCK_DIAGRAMS_CHEATSHEET.md), and [docs/22](../../docs/22_BLOCK_DIAGRAMS_FOR_AGENTS.md) for agents. The agent skill is `skills/diagrams`.

## Layout

| Path | What it does |
| --- | --- |
| `src/parse.ts`, `model.ts`, `kinds.ts` | Text to model; the diagram and chart kinds |
| `src/layout.ts`, `route.ts`, `avoid.ts`, `refine.ts` | Placement and arrow routing (also exported as `./layout`) |
| `src/svg.ts`, `shapes.ts`, `look.ts`, `palette.ts`, `highlight.ts` | Drawing |
| `src/print.ts`, `patch.ts`, `edit.ts` | Model back to text, and targeted edits |
| `src/charts.ts`, `gantt.ts`, `sankey.ts`, `radar.ts`, `venn.ts`, `sequence.ts` | Charts and special diagram kinds |
| `src/mermaid.ts` | Mermaid import and export |
| `src/explain.ts` | Plain-language explanation of a diagram |
| `src/templates.ts` | Starter diagrams (exported as `./templates`) |

## Test

```bash
pnpm --filter @ensemble/block-diagrams test        # every src/*.test.ts
pnpm --filter @ensemble/block-diagrams typecheck
```

`src/docs.test.ts` parses every diagram fence in docs/21, the cheatsheet, docs/22 and `skills/diagrams`. If you change the language, update those docs in the same change or this test fails.
