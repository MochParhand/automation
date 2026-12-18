# MASTER PRD — AI Command Center (Group Chat Edition)

## 1. Product Vision
A scalable, low-RAM (<50MB backend), Docker-ready **AI Command Center** built as a mobile-first Group Chat PWA. Users manage multiple AI divisions (e.g., IT, Content, Research), assign tasks manually or via cron, chain agents together, dynamically switch LLM providers (pay-as-you-go & flat-rate), track token costs (FinOps), and approve outputs from their phone.

## 2. Tech Stack & Monorepo Structure
- `backend/` (Rust Cargo Workspace — **Owned by Codex**):
  - `crates/shared`: SQLx PostgreSQL pool, domain models, Multi-Provider LLM Engine (`openai_compatible`, `gemini`, `claude`) with auto-fallback.
  - `crates/core-api`: Axum REST API + CORS + SQLx auto-migrations.
  - `crates/worker`: 24/7 background worker (DB task queue polling, cron scheduler, agent chaining, modular `trait Tool`).
- `frontend/` (React + Vite + TS + Tailwind + PWA — **Already built, DO NOT TOUCH**).
- Root: `docker-compose.yml` (PostgreSQL 16), `.env.example`, `prd.md`.

## 3. PostgreSQL Schema (6 Core Tables)
1. `divisions`:
   - `id` (UUID PK)
   - `name` (TEXT UNIQUE NOT NULL)
   - `monthly_budget_usd` (DOUBLE PRECISION DEFAULT 0)
   - `is_active` (BOOLEAN DEFAULT true)
   - `created_at` (TIMESTAMPTZ DEFAULT now())
2. `llm_providers`:
   - `id` (UUID PK)
   - `name` (TEXT UNIQUE NOT NULL)
   - `adapter_type` (TEXT NOT NULL — `openai_compatible` | `gemini` | `claude`)
   - `base_url` (TEXT NOT NULL)
   - `api_key_env_var` (TEXT NOT NULL — env var name like `GEMINI_API_KEY`, never raw key)
   - `model_name` (TEXT NOT NULL)
   - `input_cost_per_1m` (DOUBLE PRECISION DEFAULT 0)
   - `output_cost_per_1m` (DOUBLE PRECISION DEFAULT 0)
   - `is_flat_rate` (BOOLEAN DEFAULT false)
   - `is_active` (BOOLEAN DEFAULT true)
   - `created_at` (TIMESTAMPTZ DEFAULT now())
3. `agents`:
   - `id` (UUID PK)
   - `division_id` (UUID FK -> divisions)
   - `name` (TEXT NOT NULL)
   - `role` (TEXT NOT NULL)
   - `system_prompt` (TEXT NOT NULL)
   - `primary_provider_id` (UUID FK -> llm_providers)
   - `fallback_provider_id` (UUID NULLABLE FK -> llm_providers)
   - `next_agent_id` (UUID NULLABLE FK -> agents, for chaining)
   - `allowed_tools` (JSONB DEFAULT '[]')
   - `schedule_cron` (TEXT NULLABLE)
   - `is_active` (BOOLEAN DEFAULT true)
   - `created_at` (TIMESTAMPTZ DEFAULT now())
4. `tasks`:
   - `id` (UUID PK)
   - `division_id` (UUID FK -> divisions)
   - `agent_id` (UUID FK -> agents)
   - `parent_task_id` (UUID NULLABLE FK -> tasks)
   - `instruction` (TEXT NOT NULL)
   - `input_payload` (JSONB DEFAULT '{}')
   - `output_result` (JSONB NULLABLE)
   - `feedback` (TEXT NULLABLE)
   - `status` (TEXT NOT NULL DEFAULT 'queued' — `queued` | `running` | `waiting_approval` | `approved` | `rejected` | `failed`)
   - `created_at` (TIMESTAMPTZ DEFAULT now())
   - `updated_at` (TIMESTAMPTZ DEFAULT now())
5. `task_logs`:
   - `id` (UUID PK)
   - `task_id` (UUID FK -> tasks)
   - `level` (TEXT NOT NULL — `info` | `warn` | `error`)
   - `message` (TEXT NOT NULL)
   - `created_at` (TIMESTAMPTZ DEFAULT now())
6. `api_usage`:
   - `id` (UUID PK)
   - `division_id` (UUID FK -> divisions)
   - `agent_id` (UUID FK -> agents)
   - `task_id` (UUID NULLABLE FK -> tasks)
   - `provider_id` (UUID FK -> llm_providers)
   - `input_tokens` (INTEGER DEFAULT 0)
   - `output_tokens` (INTEGER DEFAULT 0)
   - `estimated_cost_usd` (DOUBLE PRECISION DEFAULT 0)
   - `latency_ms` (INTEGER DEFAULT 0)
   - `created_at` (TIMESTAMPTZ DEFAULT now())

## 4. API Contract (Base URL: `http://localhost:3001/api/v1`)
- `GET /health` -> `{ "status": "ok", "db": "connected" }`
- `GET /providers` | `POST /providers` | `DELETE /providers/:id`
- `POST /test-llm` -> Body: `{ "provider_id", "system_prompt", "prompt" }` -> Returns `{ "content", "input_tokens", "output_tokens", "estimated_cost_usd", "latency_ms" }`
- `GET /divisions` | `POST /divisions` -> Includes `pending_approvals_count` per division
- `GET /agents?division_id=<uuid>` | `POST /agents` | `PATCH /agents/:id`
- `GET /divisions/:division_id/messages` -> Chronological list of tasks + nested `logs[]`:
  `{ "task_id", "agent_id", "agent_name", "instruction", "output_result", "feedback", "status", "logs": [{ "level", "message", "created_at" }], "created_at" }`
- `POST /divisions/:division_id/commands` -> Body: `{ "agent_id", "instruction", "input_payload" }` -> Creates task (`status: "queued"`)
- `POST /tasks/:task_id/action` -> Body: `{ "action": "approve" | "revise" | "reject", "feedback": "optional" }`
  - `approve`: marks `approved`; if agent has `next_agent_id`, automatically queues a chained child task (`parent_task_id`) for `next_agent_id`.
  - `revise`: saves `feedback` and resets status to `queued` so worker re-runs it with the feedback.
  - `reject`: marks `rejected`.
- `GET /usage/summary` -> `{ "today_cost_usd", "month_cost_usd", "total_tokens", "by_division": [{ "division_id", "division_name", "cost_usd", "budget_usd" }] }`

## 5. Backend Implementation Checklist (For Codex)
- Create `docker-compose.yml` (PostgreSQL 16 Alpine, port 5432, healthcheck) and `.env.example`.
- Build Rust workspace in `backend/` (`shared`, `core-api`, `worker`) using runtime-checked `sqlx::query` / `sqlx::query_as`.
- Implement Multi-Provider LLM Engine (`openai_compatible`, `gemini`, `claude`) + auto-fallback (`primary_provider_id` -> `fallback_provider_id`).
- Enable CORS on `core-api` for `http://localhost:5173`.
- Build 24/7 `worker` polling `tasks` with `FOR UPDATE SKIP LOCKED`, `trait Tool` + 1 example tool (`http_get_summary`), and `tokio-cron-scheduler`.
- Run `cargo check --workspace` inside `backend/` until 0 errors.