# agent-runtime

A Python FastAPI service that holds model keys and calls model providers for hub-api, and runs plot exports. hub-api calls it at `AGENT_RUNTIME_URL` (default `http://127.0.0.1:5055`). The desktop app and the CLI do not use it: they run the in-process adapters in `apps/hub-api/src/runtime/` instead.

Package name `@ensemble/agent-runtime` (a pnpm wrapper around the Python project `ensemble-agent-runtime`). Python 3.11 or newer.

## Run

```bash
pnpm dev:agent      # from the repo root, or `pnpm dev` for web, API and agent together
curl http://127.0.0.1:5055/health   # {"ok":true,"service":"agent-runtime"}
```

`scripts/agent-dev.sh` creates `.venv` on first run (it tries `python3.13`, `python3.12`, `python3.11`, Miniconda, then `python3`), installs the package with `pip install -e .`, and starts uvicorn with reload on 127.0.0.1. `AGENT_RUNTIME_PORT` changes the port. Only one process may run: a second one fails with a message saying `pnpm dev` already started it.

## Routes

`GET /health`; `POST /api/chat/tools` and `/api/chat/tools/stream` (a model turn with tools); `POST /api/search`; `POST /api/complete`; `GET /api/models`; `GET`/`PUT /api/credentials` and `DELETE /api/credentials/{provider}`; `POST /api/plots/parse` and `/api/plots/run`. All are defined in `ensemble_agent/main.py`.

## Layout

| Path | What |
|---|---|
| `ensemble_agent/main.py` | FastAPI app and server entry |
| `ensemble_agent/models.py` | Provider adapters (Gemini, OpenAI, Anthropic, GitHub Copilot, Mistral, OpenRouter, Ollama, Kimi, Qwen) and streaming |
| `ensemble_agent/credentials.py`, `vault.py` | Per-user encrypted keys |
| `ensemble_agent/included.py`, `hosted_access.py` | Included models and hosted access checks ([`docs/33`](../../docs/33_INCLUDED_AI.md)) |
| `ensemble_agent/plots/` | Matplotlib parse and run worker ([`docs/20`](../../docs/20_PLOTS_DESIGN.md)) |
| `ensemble_agent/orchestrator/`, `tools/`, `audit/` | Planner and executor, tool catalog and guarded writes, ledger writer; workspace assignment does not use the orchestrator |
| `tests/` | pytest suite |

Model policy and how hub-api chooses a caller: [`docs/01` §6](../../docs/01_TECH_STACK_AND_ENVIRONMENT.md#6-model-usage-policy).

## Test

```bash
cd apps/agent-runtime
.venv/bin/pip install pytest      # once; pytest is not a declared dependency
.venv/bin/python -m pytest tests
```

The version in `pyproject.toml` and `ensemble_agent/version.py` comes from the root `release.json` through `pnpm version:sync`.
