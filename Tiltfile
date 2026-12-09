# Roviq Development Environment
# Infra runs in Docker, apps run locally for fast iteration
# Resources ordered so dev pipeline appears first in Tilt UI

load('ext://dotenv', 'dotenv')

# Auto-create .env from .env.example on first run
if not os.path.exists('.env'):
  local('cp .env.example .env', command_bat='copy .env.example .env')
  print('Created .env from .env.example')

# Load .env vars so all resources can access them
dotenv('./.env')

# Re-evaluate Tiltfile when .env changes
watch_file('.env')

# Parallel dev instances (docs/infrastructure.md): ports and the compose project come
# from .env, written by `pnpm instance:new`. Defaults are instance 0.
def port(name, default):
  return os.getenv(name, default)

def local_url(port_name, default, path=''):
  return 'http://localhost:%s%s' % (port(port_name, default), path)

def compose(path):
  project = os.getenv('ROVIQ_COMPOSE_PROJECT', '')
  if project:
    docker_compose(path, project_name=project)
  else:
    docker_compose(path)

# ─── Dev (startup pipeline + apps) ───────────────────────────────────────────

# Package manager — auto-runs on dependency changes
local_resource(
  'pnpm-install',
  cmd='pnpm install',
  deps=['package.json'],
  labels=['dev'],
)

# Migrations — builds an empty database, then applies whatever is pending; re-runs when a
# migration is added. Retries until postgres is ready. Still named db-push: other resources
# and the docs depend on the name.
local_resource(
  'db-push',
  cmd='''
    log=$(mktemp)
    trap 'rm -f "$log"' EXIT
    for i in $(seq 1 30); do
      pnpm run db:reset --if-empty >"$log" 2>&1 && pnpm run db:migrate >>"$log" 2>&1 && {
        echo "Migrations applied"
        exit 0
      }
      # The database belongs to another migration chain: waiting will not help.
      if grep -q 'pnpm tilt trigger db-clean' "$log"; then
        break
      fi
      echo "Waiting for PostgreSQL... (attempt $i/30)"
      sleep 2
    done
    cat "$log"
    echo "Migrations failed"
    exit 1
  ''',
  deps=['libs/database/migrations'],
  resource_deps=['pnpm-install', 'postgres'],
  labels=['dev'],
)

# Database seed — auto-runs after schema push, skips if already seeded
local_resource(
  'db-seed',
  cmd='pnpm run db:seed:demo',
  resource_deps=['db-push'],
  labels=['dev'],
)

# Object storage buckets — idempotent, re-runs when the script changes
local_resource(
  'storage-init',
  cmd='pnpm run storage:init',
  deps=['scripts/storage-init.ts'],
  resource_deps=['pnpm-install', 'object-storage'],
  labels=['dev'],
)

# API Gateway (NestJS) — core backend, all frontends depend on this
# Runs from TypeScript source (SWC on load, no dist/); `node --watch` restarts it when any file
# it loaded changes, app or library. Type errors show in the `typecheck` resource.
local_resource(
  'api-gateway',
  labels=['dev'],
  serve_cmd='pnpm run dev:gateway',
  serve_dir='.',
  deps=[],
  resource_deps=['db-push', 'redis', 'nats', 'storage-init'],
  readiness_probe=probe(
    http_get=http_get_action(port=int(port('API_GATEWAY_PORT', '3005')), path='/api/health/ready'),
    period_secs=10,
  ),
  links=[local_url('API_GATEWAY_PORT', '3005', '/api/graphql')],
)

# GraphQL Codegen — watches schema introspection + document files, regenerates types
# Uses @parcel/watcher for efficient file monitoring. Waits for API to be healthy first.
local_resource(
  'codegen',
  labels=['dev'],
  serve_cmd='pnpm codegen --watch',
  serve_dir='.',
  deps=[],
  resource_deps=['api-gateway'],
)

# Web (Next.js) — merged admin + institute portal
local_resource(
  'web',
  labels=['dev'],
  serve_cmd='pnpm run dev:web',
  serve_dir='.',
  deps=['.env'],
  resource_deps=['pnpm-install'],
  links=[local_url('WEB_PORT', '4200')],
)

# Notification Service (NestJS) — async event processing via NATS; runs from source like api-gateway
local_resource(
  'notification-service',
  labels=['dev'],
  serve_cmd='pnpm run dev:notifications',
  serve_dir='.',
  deps=[],
  resource_deps=['db-push', 'nats', 'temporal', 'mailpit'],
  auto_init=False,
)

# ─── Infra ────────────────────────────────────────────────────────────────────

compose('./docker/compose.infra.yaml')

# Core infra — required for all dev work
dc_resource('postgres', labels=['infra'])
dc_resource('redis', labels=['infra'])
dc_resource('nats', labels=['infra'],
            links=[local_url('DEV_NATS_MONITOR_PORT', '8222')])
dc_resource('object-storage', labels=['infra'],
            links=[local_url('DEV_STORAGE_CONSOLE_PORT', '9003')])

# Temporal — workflow engine, only needed when working on async workflows
dc_resource('temporal', labels=['infra'], resource_deps=['postgres'])
dc_resource('temporal-ui', labels=['infra'], auto_init=False,
            links=[local_url('DEV_TEMPORAL_UI_PORT', '8233')])

# Mailpit — catches dev email from the notification service
dc_resource('mailpit', labels=['infra'],
            links=[local_url('DEV_MAILPIT_WEB_PORT', '8025')])

# ─── DB Utils ─────────────────────────────────────────────────────────────────

# Database cleanup — nukes DB and re-runs full pipeline
local_resource(
  'db-clean',
  cmd='pnpm run db:reset --seed',
  resource_deps=['postgres'],
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['dev-utils'],
)

# Drizzle Studio — visual database browser
local_resource(
  'database-gui',
  serve_cmd='pnpm run db:studio',
  resource_deps=['postgres'],
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['dev-utils'],
  links=['http://localhost:5555'],
)

# ─── Tests ────────────────────────────────────────────────────────────────────

local_resource(
  'unit-tests',
  cmd='pnpm run test',
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['tests'],
)

local_resource(
  'integration-tests',
  cmd='pnpm run test:int',
  resource_deps=['postgres'],
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['tests'],
)

local_resource(
  'e2e-gateway',
  cmd='pnpm run test:e2e:api',
  resource_deps=['api-gateway'],
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['tests'],
)

local_resource(
  'e2e-ui',
  cmd='pnpm run test:e2e:ui',
  resource_deps=['web', 'api-gateway'],
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['tests'],
)

local_resource(
  'test-all',
  cmd='pnpm run test:all',
  resource_deps=['postgres'],
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['tests'],
)

local_resource(
  'lint',
  cmd='pnpm run lint',
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['tests'],
)

# ─── NX ───────────────────────────────────────────────────────────────────────

# Type-checks api-gateway and notification-service (with the library sources they import) in
# watch mode, without emitting. The dev servers skip type-checking, so errors show up here.
# The full gate stays `pnpm typecheck` and the builds (build-all below).
local_resource(
  'typecheck',
  serve_cmd='pnpm run typecheck:watch',
  resource_deps=['pnpm-install'],
  labels=['nx'],
)

local_resource(
  'build-all',
  cmd='pnpm run build',
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['nx'],
)

local_resource(
  'nx-graph',
  serve_cmd='npx nx graph',
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['nx'],
  links=['http://localhost:4211'],
)

local_resource(
  'nx-reset',
  cmd='npx nx reset',
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  labels=['nx'],
)

# ─── Mobile app (manual) ─────────────────────────────────────────────────────
# The app is a private submodule (docs/infrastructure.md → "Mobile app"); a checkout without it
# has an empty folder and no resource.
if os.path.exists('mobile/package.json'):
  local_resource(
    'mobile',
    serve_cmd='cd mobile && pnpm exec expo start --port %s' % port('MOBILE_METRO_PORT', '8081'),
    trigger_mode=TRIGGER_MODE_MANUAL,
    auto_init=False,
    labels=['mobile'],
  )

# ─── Observability (manual) ──────────────────────────────────────────────────
# Off by default. `pnpm tilt trigger observability` starts OpenObserve, loads the dashboards and
# alerts, and restarts the backend dev servers, which export telemetry whenever this instance's
# OpenObserve answers at their start (scripts/dev-telemetry-env.sh).
# `pnpm tilt trigger observability-off` stops it and restarts them without telemetry.

dc_resource('openobserve', labels=['observability'], auto_init=False,
            links=[local_url('DEV_OPENOBSERVE_PORT', '5080')])

RESTART_BACKENDS = 'tilt trigger api-gateway && tilt trigger notification-service'

# allow_parallel: Tilt queues updates one at a time, and these commands wait on updates they trigger.
# OpenObserve is started only when it is not answering: triggering a running container restarts it.
local_resource(
  'observability',
  cmd='curl -sf -o /dev/null --max-time 2 %s/healthz || (tilt enable openobserve && tilt trigger openobserve); ' % local_url('DEV_OPENOBSERVE_PORT', '5080')
    + 'pnpm run observability:load && ' + RESTART_BACKENDS,
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  allow_parallel=True,
  labels=['observability'],
  links=[local_url('DEV_OPENOBSERVE_PORT', '5080')],
)

local_resource(
  'observability-off',
  cmd='tilt disable openobserve && ' + RESTART_BACKENDS,
  trigger_mode=TRIGGER_MODE_MANUAL,
  auto_init=False,
  allow_parallel=True,
  labels=['observability'],
)
