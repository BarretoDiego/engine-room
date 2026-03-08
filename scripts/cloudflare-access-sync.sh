#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="/srv/homelab"
MANIFEST_PATH="${ROOT_DIR}/cloudflare/access-manifest.json"
CLOUDFLARED_CONFIG_PATH="${ROOT_DIR}/cloudflared/config.yml"
AUTH_FILE="${ROOT_DIR}/share/cloudflare.auth.json"
STATE_DIR="${ROOT_DIR}/data/cloudflare-access"
SERVICE_TOKENS_STATE_PATH="${STATE_DIR}/service_tokens.json"
API_BASE="https://api.cloudflare.com/client/v4"

MODE="${1:-}"
ROTATE_SERVICE_TOKENS="${ROTATE_SERVICE_TOKENS:-0}"

ACCESS_APPS_CACHE=""
HOSTNAME_ROUTES_CACHE=""
REUSABLE_POLICIES_CACHE=""
SERVICE_TOKENS_CACHE=""
DEVICE_INCLUDES_CACHE=""
DEVICE_EXCLUDES_CACHE=""
DEVICE_FALLBACKS_CACHE=""

ACTION_COUNT=0
FAIL_COUNT=0

usage() {
  cat <<'EOF'
Usage:
  cloudflare-access-sync.sh validate
  cloudflare-access-sync.sh plan
  cloudflare-access-sync.sh apply
  cloudflare-access-sync.sh verify

Runtime environment:
  CLOUDFLARE_API_TOKEN        Bearer API Token (preferred).
  CLOUDFLARE_API_KEY          Global API Key (alternative).
  CLOUDFLARE_API_EMAIL        Email for Global API Key auth.
  CLOUDFLARE_ACCOUNT_ID       Optional override for the account ID.
  CLOUDFLARE_TUNNEL_ID        Optional override for the tunnel ID.
  ROTATE_SERVICE_TOKENS=1     Recreate service tokens during apply.

  If neither CLOUDFLARE_API_TOKEN nor CLOUDFLARE_API_KEY is set,
  the script reads from /srv/homelab/share/cloudflare.auth.json.

Files:
  Manifest: /srv/homelab/cloudflare/access-manifest.json
  Auth:     /srv/homelab/share/cloudflare.auth.json
  Token state: /srv/homelab/data/cloudflare-access/service_tokens.json
EOF
}

log() {
  printf '%s\n' "$*" >&2
}

warn() {
  printf 'WARN: %s\n' "$*" >&2
}

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  FAIL_COUNT=$((FAIL_COUNT + 1))
}

record_action() {
  ACTION_COUNT=$((ACTION_COUNT + 1))
  if [[ "${MODE}" == "plan" ]]; then
    log "PLAN: $*"
  elif [[ "${MODE}" == "apply" ]]; then
    log "APPLY: $*"
  else
    log "$*"
  fi
}

require_cmd() {
  local cmd
  for cmd in "$@"; do
    if ! command -v "${cmd}" >/dev/null 2>&1; then
      fail "Missing required command: ${cmd}"
    fi
  done
}

require_manifest() {
  if [[ ! -f "${MANIFEST_PATH}" ]]; then
    fail "Manifest not found at ${MANIFEST_PATH}"
    return 1
  fi
  if [[ ! -f "${CLOUDFLARED_CONFIG_PATH}" ]]; then
    fail "Cloudflared config not found at ${CLOUDFLARED_CONFIG_PATH}"
    return 1
  fi
}

load_auth() {
  if [[ -n "${CLOUDFLARE_API_TOKEN:-}" ]]; then
    return 0
  fi
  if [[ -n "${CLOUDFLARE_API_KEY:-}" && -n "${CLOUDFLARE_API_EMAIL:-}" ]]; then
    return 0
  fi
  if [[ -f "${AUTH_FILE}" ]]; then
    local token
    token="$(jq -r '.apiToken // .apiKey // empty' "${AUTH_FILE}")"
    if [[ -n "${token}" ]]; then
      export CLOUDFLARE_API_TOKEN="${token}"
      return 0
    fi
  fi
  return 1
}

need_api_token() {
  if [[ "${MODE}" == "validate" ]]; then
    return 0
  fi
  if ! load_auth; then
    fail "No Cloudflare credentials found. Set CLOUDFLARE_API_TOKEN or CLOUDFLARE_API_KEY+CLOUDFLARE_API_EMAIL, or create ${AUTH_FILE}"
    return 1
  fi
}

manifest_jq() {
  jq -r "$1" "${MANIFEST_PATH}"
}

account_id() {
  if [[ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
    printf '%s' "${CLOUDFLARE_ACCOUNT_ID}"
    return 0
  fi
  manifest_jq '.organization.account_id'
}

tunnel_id() {
  if [[ -n "${CLOUDFLARE_TUNNEL_ID:-}" ]]; then
    printf '%s' "${CLOUDFLARE_TUNNEL_ID}"
    return 0
  fi
  manifest_jq '.organization.tunnel_id'
}

allowed_email() {
  manifest_jq '.organization.allowed_email'
}

session_duration() {
  manifest_jq '.organization.session_duration'
}

service_token_duration() {
  manifest_jq '.organization.service_token_duration'
}

policy_prefix() {
  manifest_jq '.organization.managed_policy_prefix'
}

public_config_domains() {
  awk '/^[[:space:]]*- hostname: / { print $3 }' "${CLOUDFLARED_CONFIG_PATH}" | sort -u
}

manifest_public_domains() {
  jq -r '
    [
      .public_browser_apps[].domain,
      .public_api_apps[].domain,
      .public_client_apps[].domain
    ]
    | unique[]
  ' "${MANIFEST_PATH}" | sort -u
}

manifest_private_hostnames() {
  jq -r '.private_apps[].hostname' "${MANIFEST_PATH}" | sort -u
}

slugify() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//'
}

cf_auth_headers() {
  if [[ -n "${CLOUDFLARE_API_TOKEN:-}" ]]; then
    printf '%s\n' "-H" "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}"
  elif [[ -n "${CLOUDFLARE_API_KEY:-}" ]]; then
    printf '%s\n' "-H" "X-Auth-Key: ${CLOUDFLARE_API_KEY}"
    if [[ -n "${CLOUDFLARE_API_EMAIL:-}" ]]; then
      printf '%s\n' "-H" "X-Auth-Email: ${CLOUDFLARE_API_EMAIL}"
    fi
  fi
}

cf_api_json() {
  local method="$1"
  local path="$2"
  local body="${3:-}"
  local response
  local -a auth_args
  mapfile -t auth_args < <(cf_auth_headers)

  if [[ -n "${body}" ]]; then
    response="$(
      curl -sS -X "${method}" \
        "${auth_args[@]}" \
        -H "Content-Type: application/json" \
        --data "${body}" \
        "${API_BASE}${path}"
    )"
  else
    response="$(
      curl -sS -X "${method}" \
        "${auth_args[@]}" \
        -H "Content-Type: application/json" \
        "${API_BASE}${path}"
    )"
  fi

  if ! jq -e '.success == true' >/dev/null <<<"${response}"; then
    printf '%s\n' "${response}" >&2
    fail "Cloudflare API request failed for ${method} ${path}"
    return 1
  fi

  printf '%s' "${response}"
}

reset_remote_caches() {
  ACCESS_APPS_CACHE=""
  HOSTNAME_ROUTES_CACHE=""
  REUSABLE_POLICIES_CACHE=""
  SERVICE_TOKENS_CACHE=""
  DEVICE_INCLUDES_CACHE=""
  DEVICE_EXCLUDES_CACHE=""
  DEVICE_FALLBACKS_CACHE=""
}

load_access_apps() {
  if [[ -z "${ACCESS_APPS_CACHE}" ]]; then
    ACCESS_APPS_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/access/apps?per_page=1000"
    )"
  fi
  printf '%s' "${ACCESS_APPS_CACHE}"
}

load_hostname_routes() {
  if [[ -z "${HOSTNAME_ROUTES_CACHE}" ]]; then
    HOSTNAME_ROUTES_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/zerotrust/routes/hostname?per_page=1000"
    )"
  fi
  printf '%s' "${HOSTNAME_ROUTES_CACHE}"
}

load_reusable_policies() {
  if [[ -z "${REUSABLE_POLICIES_CACHE}" ]]; then
    REUSABLE_POLICIES_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/access/policies?per_page=1000"
    )"
  fi
  printf '%s' "${REUSABLE_POLICIES_CACHE}"
}

load_service_tokens() {
  if [[ -z "${SERVICE_TOKENS_CACHE}" ]]; then
    SERVICE_TOKENS_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/access/service_tokens?per_page=1000"
    )"
  fi
  printf '%s' "${SERVICE_TOKENS_CACHE}"
}

load_device_includes() {
  if [[ -z "${DEVICE_INCLUDES_CACHE}" ]]; then
    DEVICE_INCLUDES_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/devices/policy/include"
    )"
  fi
  printf '%s' "${DEVICE_INCLUDES_CACHE}"
}

load_device_excludes() {
  if [[ -z "${DEVICE_EXCLUDES_CACHE}" ]]; then
    DEVICE_EXCLUDES_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/devices/policy/exclude"
    )"
  fi
  printf '%s' "${DEVICE_EXCLUDES_CACHE}"
}

load_device_fallbacks() {
  if [[ -z "${DEVICE_FALLBACKS_CACHE}" ]]; then
    DEVICE_FALLBACKS_CACHE="$(
      cf_api_json GET "/accounts/$(account_id)/devices/policy/fallback_domains"
    )"
  fi
  printf '%s' "${DEVICE_FALLBACKS_CACHE}"
}

find_public_app_by_domain() {
  local domain="$1"
  load_access_apps | jq -c --arg domain "${domain}" '
    .result[]
    | select((.domain // "") == $domain and (.type // "") == "self_hosted")
  ' | head -n 1
}

find_private_app_by_name() {
  local name="$1"
  load_access_apps | jq -c --arg name "${name}" '
    .result[]
    | select((.name // "") == $name and (.type // "") == "self_hosted" and (.destinations // []) | length > 0)
  ' | head -n 1
}

find_reusable_policy_by_name() {
  local name="$1"
  load_reusable_policies | jq -c --arg name "${name}" '
    .result[]
    | select((.name // "") == $name)
  ' | head -n 1
}

find_service_token_by_name() {
  local name="$1"
  load_service_tokens | jq -c --arg name "${name}" '
    .result[]
    | select((.name // "") == $name)
  ' | head -n 1
}

find_hostname_route_by_hostname() {
  local hostname="$1"
  load_hostname_routes | jq -c --arg hostname "${hostname}" '
    .result[]
    | select((.hostname // "") == $hostname)
  ' | head -n 1
}

load_app_policies() {
  local app_id="$1"
  cf_api_json GET "/accounts/$(account_id)/access/apps/${app_id}/policies?per_page=1000"
}

normalize_app_payload() {
  jq -cS '{
    name,
    type,
    domain: (.domain // null),
    destinations: (.destinations // []),
    allow_authenticate_via_warp: (.allow_authenticate_via_warp // false),
    app_launcher_visible: (.app_launcher_visible // false),
    session_duration: (.session_duration // null)
  }'
}

normalize_policy_payload() {
  jq -cS '{
    name,
    decision,
    include: (.include // []),
    exclude: (.exclude // []),
    require: (.require // []),
    precedence: (.precedence // null),
    session_duration: (.session_duration // null)
  }'
}

normalize_hostname_route_payload() {
  jq -cS '{
    hostname,
    tunnel_id,
    comment: (.comment // null)
  }'
}

ensure_state_dir() {
  mkdir -p "${STATE_DIR}"
  chmod 700 "${STATE_DIR}"
}

ensure_service_tokens_state_file() {
  ensure_state_dir
  if [[ ! -f "${SERVICE_TOKENS_STATE_PATH}" ]]; then
    umask 077
    printf '%s\n' '{"service_tokens":{}}' > "${SERVICE_TOKENS_STATE_PATH}"
  fi
}

service_token_secret_known() {
  local token_id="$1"
  if [[ ! -f "${SERVICE_TOKENS_STATE_PATH}" ]]; then
    return 1
  fi
  jq -e --arg token_id "${token_id}" '
    any(.service_tokens[]?; (.id // "") == $token_id and (.client_secret // "") != "")
  ' "${SERVICE_TOKENS_STATE_PATH}" >/dev/null
}

save_service_token_secret() {
  local token_name="$1"
  local domain="$2"
  local token_json="$3"
  local slug
  local tmpfile

  slug="$(slugify "${token_name}")"
  ensure_service_tokens_state_file
  tmpfile="$(mktemp)"

  jq \
    --arg key "${slug}" \
    --arg token_name "${token_name}" \
    --arg domain "${domain}" \
    --arg generated_at "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" \
    --argjson token "${token_json}" \
    '
      .service_tokens[$key] = {
        name: $token_name,
        domain: $domain,
        id: $token.id,
        client_id: $token.client_id,
        client_secret: $token.client_secret,
        created_at: ($token.created_at // null),
        updated_at: ($token.updated_at // null),
        duration: ($token.duration // null),
        generated_at: $generated_at
      }
    ' "${SERVICE_TOKENS_STATE_PATH}" > "${tmpfile}"

  mv "${tmpfile}" "${SERVICE_TOKENS_STATE_PATH}"
  chmod 600 "${SERVICE_TOKENS_STATE_PATH}"
}

public_app_payload() {
  local name="$1"
  local domain="$2"
  local launcher_visible="$3"

  jq -nc \
    --arg name "${name}" \
    --arg domain "${domain}" \
    --arg session "$(session_duration)" \
    --argjson launcher_visible "${launcher_visible}" \
    '{
      name: $name,
      type: "self_hosted",
      domain: $domain,
      app_launcher_visible: $launcher_visible,
      session_duration: $session
    }'
}

private_app_payload() {
  local name="$1"
  local hostname="$2"
  local l4_protocol="$3"
  local port_range="$4"

  jq -nc \
    --arg name "${name}" \
    --arg hostname "${hostname}" \
    --arg l4_protocol "${l4_protocol}" \
    --arg port_range "${port_range}" \
    --arg session "$(session_duration)" \
    '{
      name: $name,
      type: "self_hosted",
      allow_authenticate_via_warp: true,
      app_launcher_visible: false,
      session_duration: $session,
      destinations: [
        {
          type: "private",
          hostname: $hostname,
          l4_protocol: $l4_protocol,
          port_range: $port_range
        }
      ]
    }'
}

route_payload() {
  local hostname="$1"
  jq -nc \
    --arg hostname "${hostname}" \
    --arg tunnel_id "$(tunnel_id)" \
    '{
      hostname: $hostname,
      tunnel_id: $tunnel_id,
      comment: "Managed by /srv/homelab/scripts/cloudflare-access-sync.sh"
    }'
}

reusable_human_policy_payload() {
  jq -nc \
    --arg name "$(policy_prefix)reusable human allow template" \
    --arg email "$(allowed_email)" \
    --arg session "$(session_duration)" \
    '{
      name: $name,
      decision: "allow",
      include: [
        {
          email: {
            email: $email
          }
        }
      ],
      exclude: [],
      require: [],
      session_duration: $session
    }'
}

human_app_policy_payload() {
  jq -nc \
    --arg name "$(policy_prefix)human allow" \
    --arg email "$(allowed_email)" \
    --arg session "$(session_duration)" \
    '{
      name: $name,
      decision: "allow",
      include: [
        {
          email: {
            email: $email
          }
        }
      ],
      exclude: [],
      require: [],
      precedence: 1000,
      session_duration: $session
    }'
}

service_token_app_policy_payload() {
  local token_id="$1"
  jq -nc \
    --arg name "$(policy_prefix)service auth" \
    --arg token_id "${token_id}" \
    --arg session "$(session_duration)" \
    '{
      name: $name,
      decision: "allow",
      include: [
        {
          service_token: {
            token_id: $token_id
          }
        }
      ],
      exclude: [],
      require: [],
      precedence: 1010,
      session_duration: $session
    }'
}

ensure_public_app() {
  local name="$1"
  local domain="$2"
  local launcher_visible="$3"
  local current_json desired_json normalized_current normalized_desired app_id

  desired_json="$(public_app_payload "${name}" "${domain}" "${launcher_visible}")"
  current_json="$(find_public_app_by_domain "${domain}")"
  normalized_desired="$(normalize_app_payload <<<"${desired_json}")"

  if [[ -z "${current_json}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Missing public Access app for ${domain}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Create public Access app ${domain}" >&2
      printf '%s' "plan-dummy-app-id-${domain}"
      return 0
    fi

    app_id="$(
      cf_api_json POST "/accounts/$(account_id)/access/apps" "${desired_json}" | jq -r '.result.id'
    )"
    ACCESS_APPS_CACHE=""
    record_action "Created public Access app ${domain} (${app_id})"
    printf '%s' "${app_id}"
    return 0
  fi

  normalized_current="$(normalize_app_payload <<<"${current_json}")"
  app_id="$(jq -r '.id' <<<"${current_json}")"

  if [[ "${normalized_current}" != "${normalized_desired}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Public Access app drift detected for ${domain}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Update public Access app ${domain}" >&2
      printf '%s' "${app_id}"
      return 0
    fi

    cf_api_json PUT "/accounts/$(account_id)/access/apps/${app_id}" "${desired_json}" >/dev/null
    ACCESS_APPS_CACHE=""
    record_action "Updated public Access app ${domain} (${app_id})"
  fi

  printf '%s' "${app_id}"
}

ensure_private_app() {
  local name="$1"
  local hostname="$2"
  local l4_protocol="$3"
  local port_range="$4"
  local current_json desired_json normalized_current normalized_desired app_id

  desired_json="$(private_app_payload "${name}" "${hostname}" "${l4_protocol}" "${port_range}")"
  current_json="$(find_private_app_by_name "${name}")"
  normalized_desired="$(normalize_app_payload <<<"${desired_json}")"

  if [[ -z "${current_json}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Missing private Access app for ${name}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Create private Access app ${name}" >&2
      printf '%s' "plan-dummy-app-id-${name}"
      return 0
    fi

    app_id="$(
      cf_api_json POST "/accounts/$(account_id)/access/apps" "${desired_json}" | jq -r '.result.id'
    )"
    ACCESS_APPS_CACHE=""
    record_action "Created private Access app ${name} (${app_id})"
    printf '%s' "${app_id}"
    return 0
  fi

  normalized_current="$(normalize_app_payload <<<"${current_json}")"
  app_id="$(jq -r '.id' <<<"${current_json}")"

  if [[ "${normalized_current}" != "${normalized_desired}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Private Access app drift detected for ${name}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Update private Access app ${name}" >&2
      printf '%s' "${app_id}"
      return 0
    fi

    cf_api_json PUT "/accounts/$(account_id)/access/apps/${app_id}" "${desired_json}" >/dev/null
    ACCESS_APPS_CACHE=""
    record_action "Updated private Access app ${name} (${app_id})"
  fi

  printf '%s' "${app_id}"
}

ensure_reusable_human_policy() {
  local name desired_json current_json normalized_desired normalized_current policy_id

  name="$(policy_prefix)reusable human allow template"
  desired_json="$(reusable_human_policy_payload)"
  current_json="$(find_reusable_policy_by_name "${name}")"
  normalized_desired="$(normalize_policy_payload <<<"${desired_json}")"

  if [[ -z "${current_json}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Missing reusable Access policy ${name}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Create reusable Access policy ${name}"
      return 0
    fi

    policy_id="$(
      cf_api_json POST "/accounts/$(account_id)/access/policies" "${desired_json}" | jq -r '.result.id'
    )"
    REUSABLE_POLICIES_CACHE=""
    record_action "Created reusable Access policy ${name} (${policy_id})"
    return 0
  fi

  normalized_current="$(normalize_policy_payload <<<"${current_json}")"
  policy_id="$(jq -r '.id' <<<"${current_json}")"

  if [[ "${normalized_current}" != "${normalized_desired}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Reusable Access policy drift detected for ${name}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Update reusable Access policy ${name}"
      return 0
    fi

    cf_api_json PUT "/accounts/$(account_id)/access/policies/${policy_id}" "${desired_json}" >/dev/null
    REUSABLE_POLICIES_CACHE=""
    record_action "Updated reusable Access policy ${name} (${policy_id})"
  fi
}

ensure_app_policy() {
  local app_id="$1"
  local desired_json="$2"
  local app_policies_json current_json current_id normalized_current normalized_desired name

  name="$(jq -r '.name' <<<"${desired_json}")"
  normalized_desired="$(normalize_policy_payload <<<"${desired_json}")"
  app_policies_json="$(load_app_policies "${app_id}")"
  current_json="$(
    jq -c --arg name "${name}" '
      .result[]
      | select((.name // "") == $name)
    ' <<<"${app_policies_json}" | head -n 1
  )"

  if [[ -z "${current_json}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Missing app policy ${name} on app ${app_id}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Create app policy ${name} on app ${app_id}"
      return 0
    fi

    cf_api_json POST "/accounts/$(account_id)/access/apps/${app_id}/policies" "${desired_json}" >/dev/null
    record_action "Created app policy ${name} on app ${app_id}"
    return 0
  fi

  normalized_current="$(normalize_policy_payload <<<"${current_json}")"
  current_id="$(jq -r '.id' <<<"${current_json}")"

  if [[ "${normalized_current}" != "${normalized_desired}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "App policy drift detected for ${name} on app ${app_id}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Update app policy ${name} on app ${app_id}"
      return 0
    fi

    cf_api_json PUT "/accounts/$(account_id)/access/apps/${app_id}/policies/${current_id}" "${desired_json}" >/dev/null
    record_action "Updated app policy ${name} on app ${app_id}"
  fi
}

cleanup_managed_app_policies() {
  local app_id="$1"
  shift
  local keep_names=("$@")
  local app_policies_json
  local prefix
  local current_name current_id keep=0 desired_name

  prefix="$(policy_prefix)"
  app_policies_json="$(load_app_policies "${app_id}")"

  while IFS= read -r policy_json; do
    current_name="$(jq -r '.name' <<<"${policy_json}")"
    current_id="$(jq -r '.id' <<<"${policy_json}")"
    keep=0

    if [[ "${current_name}" != "${prefix}"* ]]; then
      continue
    fi

    for desired_name in "${keep_names[@]}"; do
      if [[ "${current_name}" == "${desired_name}" ]]; then
        keep=1
        break
      fi
    done

    if [[ "${keep}" -eq 1 ]]; then
      continue
    fi

    if [[ "${MODE}" == "verify" ]]; then
      fail "Unexpected managed app policy ${current_name} on app ${app_id}"
      continue
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Delete stale app policy ${current_name} on app ${app_id}"
      continue
    fi

    cf_api_json DELETE "/accounts/$(account_id)/access/apps/${app_id}/policies/${current_id}" >/dev/null
    record_action "Deleted stale app policy ${current_name} on app ${app_id}"
  done < <(jq -c '.result[]' <<<"${app_policies_json}")
}

sync_human_only_policies() {
  local app_id="$1"
  local human_policy_json human_policy_name

  human_policy_json="$(human_app_policy_payload)"
  human_policy_name="$(jq -r '.name' <<<"${human_policy_json}")"

  ensure_app_policy "${app_id}" "${human_policy_json}"
  cleanup_managed_app_policies "${app_id}" "${human_policy_name}"
}

sync_human_and_service_policies() {
  local app_id="$1"
  local token_id="$2"
  local human_policy_json service_policy_json human_policy_name service_policy_name

  human_policy_json="$(human_app_policy_payload)"
  service_policy_json="$(service_token_app_policy_payload "${token_id}")"
  human_policy_name="$(jq -r '.name' <<<"${human_policy_json}")"
  service_policy_name="$(jq -r '.name' <<<"${service_policy_json}")"

  ensure_app_policy "${app_id}" "${human_policy_json}"
  ensure_app_policy "${app_id}" "${service_policy_json}"
  cleanup_managed_app_policies "${app_id}" "${human_policy_name}" "${service_policy_name}"
}

service_token_name_for_domain() {
  local domain="$1"
  printf '%s' "$(policy_prefix)$(slugify "${domain}") service token"
}

ensure_service_token() {
  local domain="$1"
  local token_name current_json current_id created_json

  token_name="$(service_token_name_for_domain "${domain}")"
  current_json="$(find_service_token_by_name "${token_name}")"

  if [[ -n "${current_json}" && "${ROTATE_SERVICE_TOKENS}" != "1" ]]; then
    current_id="$(jq -r '.id' <<<"${current_json}")"
    if ! service_token_secret_known "${current_id}"; then
      warn "Service token ${token_name} exists remotely but its secret is not stored in ${SERVICE_TOKENS_STATE_PATH}"
    fi
    printf '%s' "${current_id}"
    return 0
  fi

  if [[ "${MODE}" == "verify" ]]; then
    fail "Missing or rotation-required service token ${token_name}"
    return 1
  fi

  if [[ "${MODE}" == "plan" ]]; then
    if [[ -n "${current_json}" && "${ROTATE_SERVICE_TOKENS}" == "1" ]]; then
      record_action "Rotate service token ${token_name}" >&2
    else
      record_action "Create service token ${token_name}" >&2
    fi
    printf '%s' "plan-dummy-token-id-${domain}"
    return 0
  fi

  if [[ -n "${current_json}" && "${ROTATE_SERVICE_TOKENS}" == "1" ]]; then
    current_id="$(jq -r '.id' <<<"${current_json}")"
    cf_api_json DELETE "/accounts/$(account_id)/access/service_tokens/${current_id}" >/dev/null
    SERVICE_TOKENS_CACHE=""
    record_action "Deleted existing service token ${token_name} (${current_id})"
  fi

  created_json="$(
    cf_api_json POST "/accounts/$(account_id)/access/service_tokens" "$(
      jq -nc \
        --arg name "${token_name}" \
        --arg duration "$(service_token_duration)" \
        '{name: $name, duration: $duration}'
    )" | jq -c '.result'
  )"
  SERVICE_TOKENS_CACHE=""
  save_service_token_secret "${token_name}" "${domain}" "${created_json}"
  record_action "Created service token ${token_name} ($(jq -r '.id' <<<"${created_json}"))"
  printf '%s' "$(jq -r '.id' <<<"${created_json}")"
}

ensure_hostname_route() {
  local hostname="$1"
  local desired_json current_json normalized_desired normalized_current current_id

  desired_json="$(route_payload "${hostname}")"
  current_json="$(find_hostname_route_by_hostname "${hostname}")"
  normalized_desired="$(normalize_hostname_route_payload <<<"${desired_json}")"

  if [[ -z "${current_json}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Missing hostname route for ${hostname}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Create hostname route ${hostname}"
      return 0
    fi

    cf_api_json POST "/accounts/$(account_id)/zerotrust/routes/hostname" "${desired_json}" >/dev/null
    HOSTNAME_ROUTES_CACHE=""
    record_action "Created hostname route ${hostname}"
    return 0
  fi

  normalized_current="$(normalize_hostname_route_payload <<<"${current_json}")"
  current_id="$(jq -r '.id' <<<"${current_json}")"

  if [[ "${normalized_current}" != "${normalized_desired}" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "Hostname route drift detected for ${hostname}"
      return 1
    fi
    if [[ "${MODE}" == "plan" ]]; then
      record_action "Update hostname route ${hostname}"
      return 0
    fi

    cf_api_json PATCH "/accounts/$(account_id)/zerotrust/routes/hostname/${current_id}" "${desired_json}" >/dev/null
    HOSTNAME_ROUTES_CACHE=""
    record_action "Updated hostname route ${hostname}"
  fi
}

sync_warp_defaults() {
  local current_includes current_excludes current_fallbacks desired_includes desired_excludes desired_fallbacks

  current_includes="$(load_device_includes | jq -c '.result')"
  current_excludes="$(load_device_excludes | jq -c '.result')"
  current_fallbacks="$(load_device_fallbacks | jq -c '.result')"

  desired_includes="$(
    jq -nc \
      --argjson current "${current_includes}" \
      --argjson required "$(jq '.warp.required_includes' "${MANIFEST_PATH}")" \
      '$current + $required | unique_by(.address) | sort_by(.address)'
  )"

  desired_excludes="$(
    jq -nc \
      --argjson current "${current_excludes}" \
      --argjson required "$(jq '.warp.required_includes' "${MANIFEST_PATH}")" \
      '
        $current
        | map(select(
            .address as $address
            | ($required | any(.address == $address)) | not
          ))
        | sort_by(.address)
      '
  )"

  desired_fallbacks="$(
    jq -nc \
      --argjson current "${current_fallbacks}" \
      --argjson disallowed "$(jq '.warp.remove_fallback_suffixes' "${MANIFEST_PATH}")" \
      '
        $current
        | map(select(
            .suffix as $suffix
            | ($disallowed | any(. == $suffix)) | not
          ))
        | sort_by(.suffix)
      '
  )"

  if [[ "$(jq -cS . <<<"${current_includes}")" != "$(jq -cS . <<<"${desired_includes}")" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "WARP include list drift detected"
    elif [[ "${MODE}" == "plan" ]]; then
      record_action "Update WARP include routes"
    else
      cf_api_json PUT "/accounts/$(account_id)/devices/policy/include" "${desired_includes}" >/dev/null
      DEVICE_INCLUDES_CACHE=""
      record_action "Updated WARP include routes"
    fi
  fi

  if [[ "$(jq -cS . <<<"${current_excludes}")" != "$(jq -cS . <<<"${desired_excludes}")" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "WARP exclude list drift detected"
    elif [[ "${MODE}" == "plan" ]]; then
      record_action "Update WARP exclude routes"
    else
      cf_api_json PUT "/accounts/$(account_id)/devices/policy/exclude" "${desired_excludes}" >/dev/null
      DEVICE_EXCLUDES_CACHE=""
      record_action "Updated WARP exclude routes"
    fi
  fi

  if [[ "$(jq -cS . <<<"${current_fallbacks}")" != "$(jq -cS . <<<"${desired_fallbacks}")" ]]; then
    if [[ "${MODE}" == "verify" ]]; then
      fail "WARP fallback domain list drift detected"
    elif [[ "${MODE}" == "plan" ]]; then
      record_action "Update WARP fallback domain list"
    else
      cf_api_json PUT "/accounts/$(account_id)/devices/policy/fallback_domains" "$(
        jq -nc --argjson domains "${desired_fallbacks}" '{domains: $domains}'
      )" >/dev/null
      DEVICE_FALLBACKS_CACHE=""
      record_action "Updated WARP fallback domain list"
    fi
  fi
}

validate_manifest() {
  local tmp_config tmp_manifest
  local private_suffix private_hostname

  if ! jq -e . "${MANIFEST_PATH}" >/dev/null; then
    fail "Manifest JSON is invalid"
    return 1
  fi

  if ! jq -e '
    (
      [
        .public_browser_apps[].domain,
        .public_api_apps[].domain,
        .public_client_apps[].domain
      ]
      | length
    ) == (
      [
        .public_browser_apps[].domain,
        .public_api_apps[].domain,
        .public_client_apps[].domain
      ]
      | unique
      | length
    )
  ' "${MANIFEST_PATH}" >/dev/null; then
    fail "Public domains are duplicated across manifest groups"
  fi

  private_suffix="$(manifest_jq '.organization.private_domain_suffix')"
  while IFS= read -r private_hostname; do
    if [[ "${private_hostname}" != *".${private_suffix}" ]]; then
      fail "Private hostname ${private_hostname} must end with .${private_suffix}"
    fi
    if ! rg -n --fixed-strings "${private_hostname}" \
      "${ROOT_DIR}/compose/docker-compose.yml" \
      "${ROOT_DIR}/compose/docker-compose.addons.yml" >/dev/null 2>&1; then
      fail "Private hostname ${private_hostname} is not wired as a Docker network alias"
    fi
  done < <(manifest_private_hostnames)

  tmp_config="$(mktemp)"
  tmp_manifest="$(mktemp)"
  public_config_domains > "${tmp_config}"
  manifest_public_domains > "${tmp_manifest}"

  if ! diff -u "${tmp_config}" "${tmp_manifest}" >/dev/null; then
    fail "Manifest public domains do not match /srv/homelab/cloudflared/config.yml"
    diff -u "${tmp_config}" "${tmp_manifest}" || true
  fi

  rm -f "${tmp_config}" "${tmp_manifest}"
}

sync_public_browser_apps() {
  local name domain app_id

  while IFS=$'\t' read -r name domain; do
    [[ -z "${name}" ]] && continue
    app_id="$(ensure_public_app "${name}" "${domain}" true || true)"
    if [[ -n "${app_id}" ]]; then
      sync_human_only_policies "${app_id}"
    elif [[ "${MODE}" == "plan" ]]; then
      record_action "Create human allow policy set for ${domain} after app creation"
    fi
  done < <(jq -r '.public_browser_apps[] | [.name, .domain] | @tsv' "${MANIFEST_PATH}")
}

sync_public_api_apps() {
  local name domain app_id token_id

  while IFS=$'\t' read -r name domain; do
    [[ -z "${name}" ]] && continue
    app_id="$(ensure_public_app "${name}" "${domain}" false || true)"
    token_id="$(ensure_service_token "${domain}" || true)"

    if [[ -n "${app_id}" && -n "${token_id}" ]]; then
      sync_human_and_service_policies "${app_id}" "${token_id}"
    elif [[ "${MODE}" == "plan" ]]; then
      if [[ -z "${app_id}" ]]; then
        record_action "Create human/service auth policies for ${domain} after app creation"
      elif [[ -z "${token_id}" ]]; then
        record_action "Create service auth policy for ${domain} after service token creation"
      fi
    fi
  done < <(jq -r '.public_api_apps[] | [.name, .domain] | @tsv' "${MANIFEST_PATH}")
}

sync_public_client_apps() {
  local name domain app_id

  while IFS=$'\t' read -r name domain; do
    [[ -z "${name}" ]] && continue
    app_id="$(ensure_public_app "${name}" "${domain}" false || true)"
    if [[ -n "${app_id}" ]]; then
      sync_human_only_policies "${app_id}"
    elif [[ "${MODE}" == "plan" ]]; then
      record_action "Create human allow policy set for ${domain} after app creation"
    fi
  done < <(jq -r '.public_client_apps[] | [.name, .domain] | @tsv' "${MANIFEST_PATH}")
}

sync_private_apps() {
  local name hostname l4_protocol port_range app_id

  while IFS=$'\t' read -r name hostname l4_protocol port_range; do
    [[ -z "${name}" ]] && continue
    ensure_hostname_route "${hostname}"
    app_id="$(ensure_private_app "${name}" "${hostname}" "${l4_protocol}" "${port_range}" || true)"
    if [[ -n "${app_id}" ]]; then
      sync_human_only_policies "${app_id}"
    elif [[ "${MODE}" == "plan" ]]; then
      record_action "Create human allow policy set for ${name} after private app creation"
    fi
  done < <(jq -r '.private_apps[] | [.name, .hostname, .l4_protocol, .port_range] | @tsv' "${MANIFEST_PATH}")
}

run_sync() {
  ensure_reusable_human_policy
  sync_public_browser_apps
  sync_public_api_apps
  sync_public_client_apps
  sync_private_apps
  sync_warp_defaults
}

main() {
  require_cmd awk curl diff jq mktemp rg sed sort tr
  require_manifest || exit 1

  case "${MODE}" in
    validate|plan|apply|verify)
      ;;
    *)
      usage
      exit 1
      ;;
  esac

  validate_manifest
  if [[ "${FAIL_COUNT}" -ne 0 ]]; then
    exit 1
  fi

  if [[ "${MODE}" == "validate" ]]; then
    log "Manifest validation succeeded."
    exit 0
  fi

  need_api_token || exit 1
  reset_remote_caches
  run_sync

  if [[ "${FAIL_COUNT}" -ne 0 ]]; then
    exit 1
  fi

  if [[ "${MODE}" == "verify" ]]; then
    log "Cloudflare Access state matches the manifest."
    exit 0
  fi

  if [[ "${ACTION_COUNT}" -eq 0 ]]; then
    log "No changes required."
  else
    log "Completed with ${ACTION_COUNT} action(s)."
  fi
}

main "$@"
