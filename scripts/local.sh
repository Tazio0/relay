#!/bin/sh
# The Linux AWS CLI ships shared libraries which can conflict with the system Node runtime.
set -eu
if [ "$(uname -s)" = Linux ]; then
  RELAY_HOST_NPM=$(command -v npm)
  export RELAY_HOST_NPM
  PATH="$PWD/scripts/host-tools:$PATH"
  export PATH
fi
exec aws amplifygen3 local run "$@"
