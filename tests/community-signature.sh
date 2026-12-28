#!/usr/bin/env bash
# Temporary test signer only. Do not ship its public key or signature.
set -euo pipefail
umask 077
verify=$(realpath "$(dirname "$0")/../scripts/verify-community.sh")
[[ $# == 2 && -f $1 && -f $2 && -f $verify ]]
work=$(mktemp -d "${TMPDIR:-/tmp}/pm-signature-XXXXXXXX")
trap 'rm -r --one-file-system -- "$work"' EXIT
dir=$work/release
mkdir "$dir"
cp -- "$1" "$2" "$dir/"
cd "$dir"
ssh-keygen -q -t ed25519 -N '' -f "$work/key"
printf 'pascal-community %s\n' "$(cat "$work/key.pub")" >"$work/signers"
sha256sum pascal-community-linux-{amd64,arm64}-*.tar.gz >SHA256SUMS
sign() { ssh-keygen -q -Y sign -f "$work/key" -n pascal-monitor SHA256SUMS; }
check() { bash "$verify" "$work/signers" "$dir"; }
reject() { if check >/dev/null 2>&1; then echo 'Unexpected verification success' >&2; exit 1; fi; }
reject
sign
check
cp SHA256SUMS original
printf 'extra\n' >>SHA256SUMS
reject
cp original SHA256SUMS
arm=$(basename "$2")
mv "$arm" "$work/saved"
reject
ln -s "$work/saved" "$arm"
reject
unlink "$arm"
mv "$work/saved" "$arm"
printf 'corrupt' >>"$arm"
reject
rm SHA256SUMS.sig
head -1 original >SHA256SUMS
sign
reject
echo "PASS signed pair, unsigned, manifest change, missing file, link, damaged archive and signed omission"
