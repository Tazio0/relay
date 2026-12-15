#!/bin/sh
# The Linux AWS CLI ships shared libraries which can conflict with the system Node runtime.
set -eu
# This path is deliberately independent of any profile, cloud account or test harness.
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE AWS_DEFAULT_PROFILE AWS_WEB_IDENTITY_TOKEN_FILE AWS_ROLE_ARN
unset AMPLIFY_BACKEND_URL AMPLIFY_BACKEND_PUBLISHABLE_KEY RELAY_E2E_FAKE_BACKEND RELAY_TEST_DATABASE_URL RELAY_DIST_DIR
export AWS_EC2_METADATA_DISABLED=true AWS_CONFIG_FILE=/dev/null AWS_SHARED_CREDENTIALS_FILE=/dev/null
if [ "$(uname -s)" = Linux ]; then
  RELAY_HOST_NPM=$(command -v npm)
  export RELAY_HOST_NPM
  PATH="$PWD/scripts/host-tools:$PATH"
  export PATH
fi
exec aws amplifygen3 local run "$@"
