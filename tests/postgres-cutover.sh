#!/usr/bin/env bash
# Run only on an isolated Linux Docker host, from a private staging directory.
set -euo pipefail
umask 077
[[ $EUID == 0 && $(stat -c %u:%a .) == 0:700 && -x old && -x new ]]
id="pm-db-$(openssl rand -hex 6)"
dir=$(mktemp -d "$PWD/.pg-XXXXXXXX")
cleanup() {
  for name in "$id-run" "$id-17" "$id-16"; do
    if [[ $(docker inspect -f '{{index .Config.Labels "pm.run"}}' "$name" 2>/dev/null) == "$id" ]]; then
      docker stop -t 8 "$name" >/dev/null || echo "Check $name" >&2
    fi
  done
  rm -r --one-file-system -- "$dir"
}
trap cleanup EXIT
echo "isolated run $id"
openssl rand -hex 24 >"$dir/password"
chown 70:70 "$dir/password"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 \
  -addext subjectAltName=IP:127.0.0.1 -keyout "$dir/key" -out "$dir/cert" 2>/dev/null
chown 19643:19643 "$dir/key" "$dir/cert"
network=none
for major in 16 17; do
  name="$id-$major"
  port="554$major"
  docker run --rm -d --name "$name" --label "pm.run=$id" --pull never --network "$network" \
    --memory 384m --cpus 0.6 --pids-limit 100 --tmpfs /var/lib/postgresql/data:size=220m \
    -e POSTGRES_PASSWORD_FILE=/secret -v "$dir/password:/secret:ro" "postgres:$major-alpine" \
    postgres -p "$port" -c shared_buffers=24MB -c listen_addresses=127.0.0.1 >/dev/null
  for i in {1..35}; do
    if docker exec "$name" pg_isready -h 127.0.0.1 -p "$port" -U postgres -q; then break; fi
    sleep 1
  done
  password=$(openssl rand -hex 24)
  psql=(docker exec -i "$name" psql -v ON_ERROR_STOP=1 -p "$port" -U postgres -qAt)
  "${psql[@]}" <<<"CREATE ROLE monitor LOGIN PASSWORD '$password'; SELECT version();"
  if [[ $major == 16 ]]; then dbs="source"; else dbs="target roundtrip"; fi
  for db in $dbs; do
    "${psql[@]}" <<<"CREATE DATABASE $db OWNER monitor;"
    echo "postgresql://monitor:$password@127.0.0.1:$port/$db?sslmode=disable" >"$dir/$db"
    chown 19643:19643 "$dir/$db"
  done
  network="container:$id-16"
done
install -m 400 -o 19643 -g 19643 postgres-cutover.py "$dir/test.py"
chown 19643:19643 "$dir"
docker run --rm --name "$id-run" --label "pm.run=$id" --pull never --network "$network" \
  --read-only --cap-drop ALL --security-opt no-new-privileges --user 19643:19643 \
  --tmpfs /tmp:size=128m --memory 300m --pids-limit 90 --cpus 0.8 \
  -v "$dir:/config:ro" -v "$PWD/old:/old:ro" -v "$PWD/new:/new:ro" \
  python:3.12-slim-bookworm python -u /config/test.py
for db in source target roundtrip; do
  if [[ $db == source ]]; then m=16; else m=17; fi
  v=$(docker exec "$id-$m" psql -U postgres -p "554$m" -d "$db" -Atc 'SELECT version FROM pascal.pascal_meta')
  [[ $v == "$m" ]]
done
echo "PASS isolated PostgreSQL 16 / 17 schemas"
