# Backend API Template (Express + Kubernetes)

A production-shaped Express/TypeScript API skeleton, built around the
specific requirements of running as a pod behind a Kubernetes Service.

## Acknowledgment

This project includes source code generated with the assistance of Claude Code, an AI coding agent developed by Anthropic.  
Please review and verify the code before use.  
⚠️This project is not affiliated with or endorsed by Anthropic. All trademarks are the property of their respective owners.

## Layout

```
src/
  config.ts              env var validation (fails fast on boot if misconfigured)
  app.ts                 pure Express app factory — no side effects, testable in isolation
  server.ts              entrypoint: creates the HTTP server, wires signals, listens
  lib/
    logger.ts            structured JSON logging (pino), dev pretty-printing
    shutdown.ts           graceful shutdown + cleanup task registry
  routes/
    health.ts             /live, /ready, and a verbose human-facing /health
  middleware/
    errorHandler.ts        central error handler + 404 handler
k8s/
  deployment.yaml         probes, resource limits, security context
  service.yaml            ClusterIP service in front of the pods
Dockerfile                multi-stage build, non-root user, small final image
```

## Key design decisions and why

**`app.ts` has no side effects.** Building the Express app is separated
from starting the server and wiring `process.on(...)`. This means you
can `createApp()` in a test with `supertest` without binding a real
port or triggering signal handlers.

**Liveness and readiness are different endpoints, on purpose.**
- `/api/health/live` — "is the process alive?" Kept trivially simple.
  A flaky liveness probe causes Kubernetes to restart the pod
  unnecessarily, which makes real problems harder to diagnose. This
  should basically never fail unless the process is truly wedged.
- `/api/health/ready` — "should traffic be routed here right now?"
  Returns 503 during shutdown so Kubernetes stops sending new traffic
  without killing the pod. This is what actually protects users during
  rolling deploys and shutdowns.

**Shutdown has a deliberate delay before closing the server, on k8s.**
There's a propagation lag between a pod being marked `NotReady` and
kube-proxy/ingress actually removing it from routable endpoints. The
shutdown sequence in `lib/shutdown.ts` pauses briefly (only when
`KUBERNETES_SERVICE_HOST` is present) before calling `server.close()`,
so `/ready` has already started failing before new connections stop
being accepted. Confirmed with a local test simulating that env var —
see the difference between the delay being 0 vs 3000ms if you trace
through `shutdown.ts`.

**A hard force-exit timer always backstops graceful shutdown.**
If a cleanup task registered via `registerCleanup()` hangs forever,
the process still exits after `SHUTDOWN_TIMEOUT_MS` rather than
lingering until Kubernetes SIGKILLs it. Verified this actually fires
under a genuinely hung cleanup task during development of this
template — worth keeping if you modify this file.

**`terminationGracePeriodSeconds` (k8s) must exceed `SHUTDOWN_TIMEOUT_MS`
+ the pre-shutdown delay, with headroom.** Deployment default here is
30s against a 10s timeout + 3s delay — if you raise the app's timeout,
raise the k8s grace period too, or Kubernetes will SIGKILL the pod
before your own force-exit logic gets a chance to run.

**`uncaughtException`/`unhandledRejection` attempt a best-effort
cleanup instead of immediately calling `process.exit()`.** Node's own
guidance is correct that process state may be inconsistent after an
uncaught exception — but skipping cleanup entirely means DB
connections, queues, etc. never get a chance to close. Since
`shutdown()` has its own force-exit timer, attempting cleanup here is
bounded and safe even if it hangs.

**Logging is structured JSON in production, human-readable in dev —
and doesn't crash if that distinction breaks.** `pino-pretty` is a
devDependency, intentionally excluded from the production image
(`npm ci --omit=dev` in the Dockerfile). The logger checks whether
`pino-pretty` actually resolves before trying to use it, rather than
trusting `NODE_ENV` alone — a misconfigured env var degrades to plain
JSON logs instead of crashing the app on boot. This was found by
testing the production Docker stage locally without `NODE_ENV` set;
worth keeping in mind if this logic changes.

**Health check log noise is filtered out.** By default, `pino-http`
logs every request, including `/ready` probes hit every few seconds by
Kubernetes. Both `/live` and `/ready` are excluded from request
logging, and non-2xx responses are logged at `warn`/`error` based on
actual severity rather than blanket `error` for anything non-2xx.

**Container runs as a non-root user with a read-only root filesystem.**
`securityContext.readOnlyRootFilesystem: true` in the deployment is
paired with an `emptyDir` volume mounted at `/tmp` — some npm packages
assume `os.tmpdir()` is writable even when your own code never touches
disk, and this avoids obscure `EROFS` errors surfacing from deep
inside a dependency.

## Before you deploy

- Replace `your-registry/backend-api:latest` in `k8s/deployment.yaml`
  with your actual image.
- Decide on `CORS_ORIGIN` once you know whether the frontend is served
  from this same app or a separate origin.
- Decide on `ENABLE_CSP` once a real frontend exists — Helmet's
  default CSP is strict and will need tuning to match whatever your
  frontend actually loads (inline scripts, CDN fonts, etc.).
- Add real cleanup tasks via `registerCleanup()` once you have actual
  resources to close (DB pool, Redis client, message queue connection).

## Local development

```bash
npm install
cp .env.example .env
npm run dev        # tsx watch, no build step needed
```

## Build & run like production

```bash
npm run build
npm start
```
