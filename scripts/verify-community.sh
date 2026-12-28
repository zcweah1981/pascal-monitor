#!/usr/bin/env bash
# Supply an independently trusted OpenSSH allowed_signers file. No extraction.
set -euo pipefail
export LC_ALL=C
[[ $# == 2 && -f $1 && -d $2 ]] || { echo 'verify-community.sh ALLOWED_SIGNERS RELEASE_DIR' >&2; exit 1; }
signers=$(realpath -e -- "$1")
cd -P -- "$2"
[[ $signers != "$PWD/"* ]] || { echo 'Use a separately trusted signer file.' >&2; exit 1; }
for f in SHA256SUMS SHA256SUMS.sig; do
  [[ -f $f && ! -L $f ]] || exit 1
done
scratch=$(mktemp -d)
trap 'rm -r --one-file-system -- "$scratch"' EXIT
cp -- SHA256SUMS "$scratch/manifest"
ssh-keygen -Y verify -f "$signers" -I pascal-community -n pascal-monitor -s SHA256SUMS.sig <"$scratch/manifest"
mapfile -t lines <"$scratch/manifest"
printf '%s\n' "${lines[@]}" | cmp -s - "$scratch/manifest"
[[ ${#lines[@]} == 2 ]]
for arch in amd64 arm64; do
  pattern="^([0-9a-f]{64})  (pascal-community-linux-$arch-([0-9a-f]{16})[.]tar[.]gz)$"
  [[ ${lines[0]} =~ $pattern ]]
  digest=${BASH_REMATCH[1]}
  name=${BASH_REMATCH[2]}
  [[ ${digest:0:16} == "${BASH_REMATCH[3]}" && -f $name && ! -L $name ]]
  echo "$digest  $name" | sha256sum --strict -c -
  lines=("${lines[@]:1}")
done
