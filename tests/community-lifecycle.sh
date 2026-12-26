#!/usr/bin/env bash
# Run only in a fresh, private extraction of a trusted test package on isolated Linux.
# This exercise never targets an existing instance. Keep the directory for review.
set -euo pipefail
umask 077
[[ $# == 1 && -f install.sh && ! -e instance && ! -L instance ]] || exit 2
port=$1
bash install.sh "$port"
read -r project saved_port digest image_id location < instance/install.info
[[ $project =~ ^pm-community-[a-f0-9]{16}$ && $port == "$saved_port" ]]
containers() { docker ps -aq --filter "label=com.docker.compose.project=$project"; }
before=$(containers)
[[ -n $before && -s instance/owner.code ]]
fingerprint() {
  sha256sum instance/compose.yaml instance/state/channels.key instance/tls/server.{key,crt} instance/owner.code
}
original=$(fingerprint)
if bash install.sh resume >/dev/null 2>&1; then exit 1; fi
if bash install.sh "$port" >/dev/null 2>&1; then exit 1; fi
[[ $(containers) == "$before" ]]
COMPOSE_PROJECT_NAME=ignored bash install.sh uninstall
[[ -z $(containers) && -s instance/state/intake.sqlite && $(fingerprint) == "$original" ]]
bash install.sh uninstall
mv instance/state/channels.key instance/held-key
trap 'mv instance/held-key instance/state/channels.key' EXIT
if bash install.sh resume >/dev/null 2>&1; then exit 1; fi
mv instance/held-key instance/state/channels.key
trap - EXIT
[[ -z $(containers) ]]
bash install.sh resume
[[ $(fingerprint) == "$original" && -n $(containers) ]]
curl --noproxy '*' --max-time 5 --cacert instance/tls/server.crt -fsS "https://127.0.0.1:$port/ready"
bash install.sh uninstall
[[ -z $(containers) && $(fingerprint) == "$original" ]]
echo 'PASS retained state, credentials and TLS'
