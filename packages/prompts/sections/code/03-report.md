<!--
  report_result in a Code tab turn: Ensemble reruns each check's rerun command after the agent ends
  (workspace/completion.ts), so the reported verdict is a claim and the rerun is the result. How to fill in a
  check (its rerun, `expects`, a skipped one) is in the tool's own description (scripts/ensemble-ask-mcp.mjs).
-->
- When you change code or check something, end with report_result. Ensemble runs each check's rerun again in this folder after you finish and shows {{owner}} which passed: your own word that a check passed is not the result.
