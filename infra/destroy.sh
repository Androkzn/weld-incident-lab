#!/usr/bin/env bash
# Removes everything deploy.sh created. Usage: AWS_PROFILE=... AWS_REGION=... infra/destroy.sh
# Optional: STAGE (demo). There is no final database snapshot.
set -euo pipefail

INFRA="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "${INFRA}/lib.sh"

require_target
command -v aws >/dev/null || fail 'aws is not installed'
confirm_account 'DELETE the stack, its database, its files and its secrets'

if aws_ cloudformation describe-stacks --stack-name "${STACK}" >/dev/null 2>&1; then
  BUCKET="$(stack_output WebBucketName)"
  # A bucket with objects cannot be deleted. After a failed first deployment there may be none.
  if [[ -n "${BUCKET}" && "${BUCKET}" != 'None' ]]; then
    aws_ s3 rm "s3://${BUCKET}" --recursive
  fi
  echo 'deleting the stack (CloudFront and the VPC network interfaces can take 30 minutes)'
  aws_ cloudformation delete-stack --stack-name "${STACK}"
  aws_ cloudformation wait stack-delete-complete --stack-name "${STACK}"
else
  echo "no stack ${STACK}"
fi

if aws_ secretsmanager describe-secret --secret-id "${SECRET_NAME}" >/dev/null 2>&1; then
  aws_ secretsmanager delete-secret --secret-id "${SECRET_NAME}" --force-delete-without-recovery >/dev/null
  echo "deleted ${SECRET_NAME}"
fi

# The artifact bucket is shared by the stages of this account and region.
if aws_ s3api head-bucket --bucket "${ARTIFACT_BUCKET}" >/dev/null 2>&1; then
  aws_ s3 rm "s3://${ARTIFACT_BUCKET}/${STACK}" --recursive
  # The backticks are JMESPath, not a shell substitution.
  # shellcheck disable=SC2016
  REMAINING="$(aws_ s3api list-objects-v2 --bucket "${ARTIFACT_BUCKET}" --max-items 1 \
    --query 'length(Contents || `[]`)' --output text)"
  if [[ "${REMAINING}" == 0* ]]; then
    aws_ s3 rb "s3://${ARTIFACT_BUCKET}"
  fi
fi

rm -f "${INFRA}/.cache/seed-${ACCOUNT}-${AWS_REGION}-${STAGE}-"*
echo 'done'
