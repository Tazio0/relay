#!/bin/sh
set -eu
[ "$(uname -sm)" = "Linux x86_64" ] || { echo 'Install Gitleaks 8.30.0 on PATH for your OS.' >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 https://github.com/gitleaks/gitleaks/releases/download/v8.30.0/gitleaks_8.30.0_linux_x64.tar.gz -o "$tmp/scanner.tar.gz"
(cd "$tmp" && echo '79a3ab579b53f71efd634f3aaf7e04a0fa0cf206b7ed434638d1547a2470a66e  scanner.tar.gz' | sha256sum -c - && tar xzf scanner.tar.gz gitleaks)
mkdir -p .local/bin
install -m 755 "$tmp/gitleaks" .local/bin/gitleaks
