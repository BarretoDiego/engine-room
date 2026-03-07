#!/usr/bin/env bash

set -euo pipefail

CHAIN="DESKTOP_RDP_3389"
PORT="3389"
IPTABLES_BIN="${IPTABLES_BIN:-$(command -v iptables || echo /usr/sbin/iptables)}"
DOCKER_SUBNETS=(
  "172.17.0.0/16"
  "172.18.0.0/16"
)

add_rules() {
  "${IPTABLES_BIN}" -N "${CHAIN}" 2>/dev/null || true
  "${IPTABLES_BIN}" -F "${CHAIN}"
  "${IPTABLES_BIN}" -A "${CHAIN}" -i lo -j ACCEPT
  for subnet in "${DOCKER_SUBNETS[@]}"; do
    "${IPTABLES_BIN}" -A "${CHAIN}" -s "${subnet}" -j ACCEPT
  done
  "${IPTABLES_BIN}" -A "${CHAIN}" -j DROP
  "${IPTABLES_BIN}" -C INPUT -p tcp --dport "${PORT}" -j "${CHAIN}" 2>/dev/null || \
    "${IPTABLES_BIN}" -I INPUT 1 -p tcp --dport "${PORT}" -j "${CHAIN}"
}

remove_rules() {
  "${IPTABLES_BIN}" -D INPUT -p tcp --dport "${PORT}" -j "${CHAIN}" 2>/dev/null || true
  "${IPTABLES_BIN}" -F "${CHAIN}" 2>/dev/null || true
  "${IPTABLES_BIN}" -X "${CHAIN}" 2>/dev/null || true
}

case "${1:-start}" in
  start)
    add_rules
    ;;
  stop)
    remove_rules
    ;;
  restart)
    remove_rules
    add_rules
    ;;
  *)
    echo "usage: $0 {start|stop|restart}" >&2
    exit 2
    ;;
esac
