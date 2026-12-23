# Infrastructure & Deployment

LifeOS runs its web/API backend on an Oracle Cloud Infrastructure (OCI) VM using Docker Compose and Caddy, paired with managed free-tier/cloud services for persistence, background jobs, LLMs, and mobile push delivery.

## Production Stack (`docker-compose.prod.yml`)

| Container | Role | Notes |
| --- | --- | --- |
| `lifeos-web` | Next.js standalone server (Node 22, port `3000`) | Built from `Dockerfile`, `4g` memory limit, `.env.production`, healthchecked at `/api/health`. |
| `lifeos-caddy` | Caddy 2 reverse proxy & automatic HTTPS | Terminates TLS for `$LIFEOS_DOMAIN` (DuckDNS). Configured in `Caddyfile`. |
| `lifeos-autoheal` | Unhealthy container watchdog | Restarts any container whose Docker healthcheck stays unhealthy. |

### Streaming Proxy Rules (`Caddyfile`)

SSE and streaming voice/chat endpoints bypass compression and response buffering (`flush_interval -1`, zero read/write timeout):

- `/api/conversation`
- `/api/conversations/*`
- `/api/voice/tts`
- `/api/surface/events`
- `/api/chat*`
- `/api/admin/observability/stream`

All other routes use `zstd` / `gzip` compression.

## External Services

| Service | Purpose |
| --- | --- |
| **MongoDB Atlas** | Primary database, Atlas `$vectorSearch` embeddings, and isolated `lifeos_simulation` DB. |
| **Inngest** | Durable background worker runtime for outbox event dispatch and memory processing (`/api/inngest`). |
| **Groq / Gemini** | Primary and fallback LLM providers for Aven reasoning and extraction. |
| **Google OAuth** | User authentication and optional Google Workspace integrations. |
| **Firebase Cloud Messaging (FCM)** | Background alarm sync and push notifications for the Android app. |
| **Cloudinary** | Optional media uploads (meal scans, attachments). |

## CI/CD Workflows (`.github/workflows/`)

- **`ci.yml` (`Semantic Architecture CI Enforcement`):** Runs on pushes and pull requests to `main`/`master`. Checks that the AST architecture scanner has not been weakened relative to the base branch, runs `verify:architecture`, `test:architecture`, `typecheck:all`, ESLint across packages, desktop/web builds, and core test suites.
- **`deploy-oci.yml` (`Deploy LifeOS to Oracle Cloud VM`):** Triggers on pushes to `master` touching web, kernel, Docker, Caddy, or workspace files. Typechecks `apps/web`, deploys over SSH via `scripts/deploy-oci.sh` using GitHub secrets (`OCI_HOST`, `OCI_USER`, `OCI_SSH_KEY`, optional `OCI_APP_DIR`), and verifies `https://life-os-app.duckdns.org/api/health`.

## Security Posture

| Area | Protection |
| --- | --- |
| **Tenant isolation** | Mandatory `userId` scoping on all queries, caches, vector indexes, and API routes. |
| **Prompt-injection defense** | LLMs only emit advisory `ActionProposal`s; unregistered actions are rejected by `KernelCapabilityService`. |
| **Memory firewall** | Stored memories are inert read-only context and can never execute actions directly. |
| **Approval integrity** | Sensitive mutations require HMAC-SHA256–signed `PendingApproval` records with timing-safe verification and nonces. |
| **Secrets & credentials** | Encrypted credential storage; `SecretScrubber` and `TracePrivacy` redact secrets before cloud LLM calls or trace persistence. |
| **Session & device limits** | Accounts cap active sessions at 5 devices; relogging from the same device replaces the prior session. |
| **Voice privacy** | Wake-word detection runs locally on-device with the native Rust daemon (`tools/aven-wake-detector`), and desktop settings persist wake-word opt-out across restarts. |
| **Simulation & replay safety** | Fail-closed capability blocklist and DB target checks prevent test or replay runs from mutating production or contacting external providers. |
