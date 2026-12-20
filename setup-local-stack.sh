#!/usr/bin/env bash
# BIGGEST — تشغيل الستاك كامل على جهاز واحد.
#
#   ./setup-local-stack.sh                 supabase + API + admin + store
#   ./setup-local-stack.sh --with-agents   ومعاهم برنامج الفرع وسيرفر الفرع
#   ./setup-local-stack.sh stop            يقفل اللي اتفتح
#   ./setup-local-stack.sh --no-build      يستخدم بناء موجود (أسرع، لو ماغيرتش كود)
#
# بيبني بـbuild مش dev: next dev بياكل رام، والجهاز بيتلخبط لما يبقى فيه أكتر من خدمة شغالة.
# اللوجات: .local-stack/logs/  ·  الحالة: .local-stack/pids
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE="$ROOT/.local-stack"
LOGS="$STATE/logs"
PIDS="$STATE/pids"
mkdir -p "$LOGS" "$PIDS"

WITH_AGENTS=0
DO_BUILD=1
for arg in "$@"; do
  case "$arg" in
    --with-agents) WITH_AGENTS=1 ;;
    --no-build) DO_BUILD=0 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
  esac
done

say() { printf '\033[36m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m%s\033[0m\n' "$*" >&2; }
die() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# The ports this stack owns. Anything already listening on them is a previous run, and leaving it there makes the
# next start fail with «المنفذ مشغول» instead of telling the truth about which copy is answering.
PORTS=(3000 3001 8787 4317 4399)

free_port() {
  local port="$1" pids
  pids="$(lsof -ti "tcp:$port" 2>/dev/null || true)"
  [ -z "$pids" ] && return 0
  warn "المنفذ $port كان مشغول — بقفل العملية القديمة ($pids)."
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null || true
  sleep 1
  # shellcheck disable=SC2086
  kill -9 $pids 2>/dev/null || true
}

stop_all() {
  for port in "${PORTS[@]}"; do free_port "$port"; done
  if [ -d "$PIDS" ]; then
    while read -r pidfile; do
      [ -f "$pidfile" ] || continue
      local pid; pid="$(cat "$pidfile")"
      kill "$pid" 2>/dev/null || true
      rm -f "$pidfile"
    done < <(find "$PIDS" -type f -name '*.pid' 2>/dev/null)
  fi
  if command -v supabase >/dev/null 2>&1; then supabase stop --no-backup >/dev/null 2>&1 || true; fi
  say 'اتقفل كله.'
}

if [ "${1:-}" = "stop" ]; then stop_all; exit 0; fi

command -v node >/dev/null 2>&1 || die 'Node.js مش متسطّب. سطّب Node 22 أولًا.'
command -v pnpm >/dev/null 2>&1 || die 'pnpm مش متسطّب. شغّل: corepack enable'
say "Node $(node -v) · pnpm $(pnpm -v)"

[ -f "$ROOT/pnpm-workspace.yaml" ] || die "مش لاقي pnpm-workspace.yaml — شغّل السكربت من جذر الريبو."

# ---- 1) إعدادات البيئة: بتتعمل من الأمثلة لو ناقصة، ومفيش سر بيتكتب من هنا ----
prepare_env() {
  local target="$1" template="$2"
  if [ -f "$target" ]; then say "موجود: ${target#$ROOT/}"; return 0; fi
  [ -f "$template" ] || { warn "مفيش قالب لـ${target#$ROOT/} — اعمله بنفسك."; return 0; }
  cp "$template" "$target"
  say "اتعمل من القالب: ${target#$ROOT/} — افتحه وظبّط القيم."
}

prepare_env "$ROOT/apps/admin/.env.local" "$ROOT/apps/admin/.env.local.example"
prepare_env "$ROOT/apps/store/.env.local" "$ROOT/apps/store/.env.local.example"
prepare_env "$ROOT/apps/api/.dev.vars" "$ROOT/apps/api/.dev.vars.example"

# A secret file still holding the template's placeholder starts the API fine and fails every request quietly, which is
# the worst of both: the screen says «خطأ» and nobody knows why.
if [ -f "$ROOT/apps/api/.dev.vars" ] && grep -q 'REPLACE_ME\|YOUR_PROJECT' "$ROOT/apps/api/.dev.vars"; then
  warn 'apps/api/.dev.vars لسه فيه قيم القالب (REPLACE_ME / YOUR_PROJECT).'
  warn 'الـAPI مش هيشتغل صح قبل ما تحط SUPABASE_URL و SUPABASE_SECRET_KEY و DEVICE_TOKEN_SECRET و R2_PUBLIC_URL.'
  API_READY=0
else
  API_READY=1
fi

# The admin app is the one place a service key would be a leak: it ships to the browser.
if [ -f "$ROOT/apps/admin/.env.local" ] && grep -Eq 'service_role|sb_secret_' "$ROOT/apps/admin/.env.local"; then
  die 'apps/admin/.env.local فيه مفتاح سري (service_role / sb_secret_). الأدمن بيتبعت للمتصفح — استخدم publishable key.'
fi

for port in "${PORTS[@]}"; do free_port "$port"; done

# ---- 2) قاعدة البيانات ----
if command -v supabase >/dev/null 2>&1; then
  say 'بشغّل Supabase محلي…'
  if ! supabase start >"$LOGS/supabase.log" 2>&1; then
    warn 'supabase start فشل — شوف .local-stack/logs/supabase.log (غالبًا Docker مش شغال).'
  fi
else
  warn 'Supabase CLI مش متسطّب — شغّل Postgres بنفسك وظبّط .env.local عليه.'
fi

# ---- 3) البناء ----
if [ "$DO_BUILD" = "1" ]; then
  say 'ببني الأدمن والمتجر (build مش dev)…'
  pnpm --filter @suite/admin build >"$LOGS/build-admin.log" 2>&1 || die 'بناء الأدمن فشل — شوف .local-stack/logs/build-admin.log'
  pnpm --filter @suite/store build >"$LOGS/build-store.log" 2>&1 || die 'بناء المتجر فشل — شوف .local-stack/logs/build-store.log'
fi

start() {
  local name="$1" port="$2"; shift 2
  say "بشغّل $name على المنفذ $port…"
  ( cd "$ROOT" && nohup "$@" >"$LOGS/$name.log" 2>&1 & echo $! >"$PIDS/$name.pid" )
  local pid; pid="$(cat "$PIDS/$name.pid")"
  for _ in $(seq 1 40); do
    if ! kill -0 "$pid" 2>/dev/null; then
      warn "$name وقع — شوف .local-stack/logs/$name.log"
      return 1
    fi
    if lsof -ti "tcp:$port" >/dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  warn "$name فتح العملية بس المنفذ $port مش بيسمع — شوف اللوج."
  return 1
}

start admin 3000 pnpm --filter @suite/admin start
start store 3001 pnpm --filter @suite/store start

if [ "$API_READY" = "1" ]; then
  start api 8787 pnpm --filter @suite/api dev
else
  warn 'الـAPI ماتشغّلش — ظبّط apps/api/.dev.vars الأول.'
fi

if [ "$WITH_AGENTS" = "1" ]; then
  start branch-agent 4317 pnpm --filter @suite/branch-agent dev || warn 'برنامج الفرع محتاج شاشة (Electron) — شغّله من طرفية لوحده.'
  start server-agent 4399 pnpm --filter @suite/server-agent dev
fi

cat <<BANNER

  الأدمن:      http://localhost:3000
  المتجر:      http://localhost:3001
  الـAPI:      http://localhost:8787
  Supabase:    http://localhost:54321  ·  Studio: http://localhost:54323

  اللوجات:     .local-stack/logs/
  القفل:       ./setup-local-stack.sh stop

BANNER
