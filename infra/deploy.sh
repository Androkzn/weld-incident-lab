#!/usr/bin/env bash
# Deploys Weld Review. Usage: AWS_PROFILE=... AWS_REGION=... infra/deploy.sh
# Optional: STAGE (demo), DB_INSTANCE_CLASS (db.t4g.micro), KEEP_WARM (true), DEMO_SIGN_IN (true),
# SEED_PROFILE (full), SEED_SLICE (5000), SEED (2026), SITE_DOMAIN and CERTIFICATE_ARN (own address).
set -euo pipefail

INFRA="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(dirname "${INFRA}")"
# shellcheck source=lib.sh
source "${INFRA}/lib.sh"

SEED_PROFILE="${SEED_PROFILE:-full}"
SEED_SLICE="${SEED_SLICE:-5000}"
SEED="${SEED:-2026}"
[[ "${SEED_PROFILE}" =~ ^(ci|dev|full)$ ]] || fail 'SEED_PROFILE must be ci, dev or full'
[[ "${SEED_SLICE}" =~ ^[1-9][0-9]*$ ]] || fail 'SEED_SLICE must be a positive integer'
[[ "${SEED}" =~ ^[0-9]+$ ]] || fail 'SEED must be a non-negative integer'

require_target
for tool in aws node npm curl; do
  command -v "${tool}" >/dev/null || fail "${tool} is not installed"
done
confirm_account 'deploy (this creates resources that cost money)'

umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
mkdir -p "${INFRA}/.cache"

echo '== secrets'
if ! aws_ secretsmanager describe-secret --secret-id "${SECRET_NAME}" >/dev/null 2>"${WORK}/describe.err"; then
  grep -q ResourceNotFoundException "${WORK}/describe.err" || fail "$(cat "${WORK}/describe.err")"
  node "${INFRA}/src/secrets.mjs" >"${WORK}/secret.json"
  aws_ secretsmanager create-secret --name "${SECRET_NAME}" \
    --secret-string "file://${WORK}/secret.json" \
    --tags Key=Project,Value=weld-review "Key=Stage,Value=${STAGE}" >/dev/null
  rm -f "${WORK}/secret.json"
  echo "created ${SECRET_NAME}"
else
  echo "${SECRET_NAME} exists, keeping it"
fi

echo '== build'
CA="${INFRA}/.cache/rds-global-bundle.pem"
curl --fail --silent --show-error --proto '=https' --output "${CA}" \
  https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
grep -q 'BEGIN CERTIFICATE' "${CA}" || fail 'the RDS CA bundle download is not a certificate file'
(cd "${ROOT}" && npm run build -w @weld/web)
[[ -f "${ROOT}/apps/web/dist/index.html" ]] || fail 'the web build has no index.html'
node "${INFRA}/build.mjs"

echo '== stack (the first deployment takes about 15 minutes)'
if ! aws_ s3api head-bucket --bucket "${ARTIFACT_BUCKET}" >/dev/null 2>&1; then
  aws_ s3 mb "s3://${ARTIFACT_BUCKET}"
  aws_ s3api put-bucket-tagging --bucket "${ARTIFACT_BUCKET}" \
    --tagging 'TagSet=[{Key=Project,Value=weld-review}]'
fi
# The AWS CLI alone packages and deploys a SAM template: CloudFormation expands it on the server.
aws_ cloudformation package \
  --template-file "${INFRA}/template.yaml" \
  --s3-bucket "${ARTIFACT_BUCKET}" \
  --s3-prefix "${STACK}" \
  --output-template-file "${WORK}/packaged.yaml" >/dev/null
# Left out when not given: CloudFormation then keeps the address the stack already has.
DOMAIN=()
if [[ -n "${SITE_DOMAIN:-}" ]]; then
  [[ -n "${CERTIFICATE_ARN:-}" ]] || fail 'SITE_DOMAIN needs CERTIFICATE_ARN, see infra/README.md'
  DOMAIN=("SiteDomain=${SITE_DOMAIN}" "CertificateArn=${CERTIFICATE_ARN}")
fi
aws_ cloudformation deploy \
  --template-file "${WORK}/packaged.yaml" \
  --stack-name "${STACK}" \
  --s3-bucket "${ARTIFACT_BUCKET}" \
  --s3-prefix "${STACK}" \
  --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
  "StageName=${STAGE}" \
  "DbInstanceClass=${DB_INSTANCE_CLASS:-db.t4g.micro}" \
  "KeepWarm=${KEEP_WARM:-true}" \
  "DemoSignIn=${DEMO_SIGN_IN:-true}" \
  ${DOMAIN[@]+"${DOMAIN[@]}"} \
  --tags Project=weld-review "Stage=${STAGE}"

BUCKET="$(stack_output WebBucketName)"
DISTRIBUTION="$(stack_output DistributionId)"
OPS="$(stack_output OpsFunctionName)"
SITE="$(stack_output SiteUrl)"

echo '== web build and clip'
DIST="${ROOT}/apps/web/dist"
# Hashed assets first and index.html last, so a visitor never gets a page whose files are missing.
aws_ s3 sync "${DIST}/assets" "s3://${BUCKET}/assets" --delete \
  --cache-control 'public,max-age=31536000,immutable'
if [[ -d "${DIST}/media" ]]; then
  aws_ s3 sync "${DIST}/media" "s3://${BUCKET}/media" --cache-control 'public,max-age=2592000'
else
  echo 'warning: the web build has no media/ folder, so no clip was uploaded'
fi
aws_ s3 sync "${DIST}" "s3://${BUCKET}" --exclude 'assets/*' --exclude 'media/*' \
  --cache-control 'no-cache'
# sync skips unchanged files, so index.html is copied to be sure it carries the current header.
aws_ s3 cp "${DIST}/index.html" "s3://${BUCKET}/index.html" --cache-control 'no-cache'
aws_ cloudfront create-invalidation --distribution-id "${DISTRIBUTION}" --paths '/*' >/dev/null

# Runs the operations function once. No retries: a retried seed slice would run twice at once.
invoke_ops() {
  local error
  error="$(AWS_MAX_ATTEMPTS=1 aws_ lambda invoke --function-name "${OPS}" \
    --cli-binary-format raw-in-base64-out --cli-read-timeout 0 \
    --payload "$1" --query FunctionError --output text "${WORK}/ops.json")"
  [[ "${error}" == 'None' ]] || fail "operations function: $(cat "${WORK}/ops.json")"
}

# Prints one numeric or string field of the last response.
ops_field() {
  node -e 'const fs = require("node:fs"); console.log(JSON.parse(fs.readFileSync(process.argv[1], "utf8"))[process.argv[2]])' \
    "${WORK}/ops.json" "$1"
}

echo '== migrate'
invoke_ops '{"action":"migrate"}'
cat "${WORK}/ops.json"
echo

echo "== seed (${SEED_PROFILE})"
invoke_ops "{\"action\":\"status\",\"profile\":\"${SEED_PROFILE}\"}"
TOTAL="$(ops_field target)"
LOADED="$(ops_field welds)"
# Every slice, also after an interruption, must use the same reference instant.
STATE="${INFRA}/.cache/seed-${ACCOUNT}-${AWS_REGION}-${STAGE}-${SEED_PROFILE}-${SEED}"
if ((LOADED >= TOTAL)); then
  echo "${LOADED} welds are already loaded, not seeding again"
  # The generator may have changed since they were loaded: versions, wire batches, margins, the planted wear, a fixed cause.
  invoke_ops "{\"action\":\"relabel\",\"profile\":\"${SEED_PROFILE}\",\"seed\":${SEED}}"
  echo "brought up to date: software version of $(ops_field relabelled) welds, wire batch of $(ops_field wireBatches) welds,"
  echo "  readings of $(ops_field worn) welds, $(ops_field margins) margins and $(ops_field closings) fixed causes added"
else
  if ((LOADED == 0)) || [[ ! -f "${STATE}" ]]; then
    ((LOADED == 0)) || fail "the database holds ${LOADED} welds but ${STATE} is missing; see infra/README.md"
    printf '%s 0\n' "$(date -u +%Y-%m-%dT00:00:00Z)" >"${STATE}"
  fi
  read -r NOW FROM <"${STATE}"
  while ((FROM < TOTAL)); do
    TO=$((FROM + SEED_SLICE < TOTAL ? FROM + SEED_SLICE : TOTAL))
    invoke_ops "{\"action\":\"seed\",\"profile\":\"${SEED_PROFILE}\",\"seed\":${SEED},\"now\":\"${NOW}\",\"from\":${FROM},\"to\":${TO}}"
    echo "records ${TO}/${TOTAL}: $(ops_field welds) welds, $(ops_field samples) samples in $(ops_field elapsedMs) ms"
    FROM="${TO}"
    printf '%s %s\n' "${NOW}" "${FROM}" >"${STATE}"
  done
fi
invoke_ops "{\"action\":\"status\",\"profile\":\"${SEED_PROFILE}\"}"
cat "${WORK}/ops.json"
echo

echo
echo "Site: ${SITE}"
