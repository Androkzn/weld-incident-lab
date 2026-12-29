# Shared by deploy.sh and destroy.sh. Sourced, not run.

export AWS_PAGER=''

fail() {
  echo "error: $*" >&2
  exit 1
}

# Every AWS call names the profile and region explicitly.
aws_() {
  aws --profile "${AWS_PROFILE}" --region "${AWS_REGION}" "$@"
}

require_target() {
  [[ -n "${AWS_PROFILE:-}" ]] || fail 'set AWS_PROFILE explicitly'
  [[ -n "${AWS_REGION:-}" ]] || fail 'set AWS_REGION explicitly'
  # Access keys in the environment can win over a profile and point at another account.
  [[ -z "${AWS_ACCESS_KEY_ID:-}" ]] || fail 'unset AWS_ACCESS_KEY_ID: only AWS_PROFILE may choose the account'

  STAGE="${STAGE:-demo}"
  [[ "${STAGE}" =~ ^[a-z][a-z0-9-]{0,11}$ ]] || fail 'STAGE must be 1-12 characters: a-z, 0-9, -'
  STACK="weld-review-${STAGE}"
  # Used by the scripts that source this file.
  # shellcheck disable=SC2034
  SECRET_NAME="weld-review/${STAGE}"
}

# $1: what is about to happen.
confirm_account() {
  local arn typed
  ACCOUNT="$(aws_ sts get-caller-identity --query Account --output text)"
  arn="$(aws_ sts get-caller-identity --query Arn --output text)"
  # shellcheck disable=SC2034
  ARTIFACT_BUCKET="weld-review-artifacts-${ACCOUNT}-${AWS_REGION}"

  echo "About to $1"
  echo "  account: ${ACCOUNT}"
  echo "  caller:  ${arn}"
  echo "  profile: ${AWS_PROFILE}"
  echo "  region:  ${AWS_REGION}"
  echo "  stack:   ${STACK}"
  read -r -p 'Type the account id to continue: ' typed
  [[ "${typed}" == "${ACCOUNT}" ]] || fail 'account id does not match; nothing was changed'
}

stack_output() {
  aws_ cloudformation describe-stacks --stack-name "${STACK}" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
