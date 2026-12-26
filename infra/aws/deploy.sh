#!/usr/bin/env bash
# Build the backend image, push it to ECR and create or update the CloudFormation stack.
# Needs: `aws login`, docker, and the app environment uploaded with push-env.mjs.
set -euo pipefail

export AWS_REGION=${AWS_REGION:-ap-south-1}
export AWS_PAGER=""
DOMAIN=${API_DOMAIN:-api.chingiringi.com}
PREFIX=${PARAM_PREFIX:-/chingiringi/prod}
REPO=${ECR_REPO:-chingiringi-api}
STACK=${STACK_NAME:-chingiringi-api}
LOG_GROUP=${LOG_GROUP:-/ecs/chingiringi-api}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)

die() { echo "error: $*" >&2; exit 1; }

command -v docker >/dev/null || die "docker not found"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text) || die "not signed in: run 'aws login'"

# Ship committed backend code only, so half-finished work never reaches production.
if [ -n "$(git -C "$ROOT" status --porcelain -- backend)" ] && [ "${ALLOW_DIRTY:-}" != 1 ]; then
  die "backend/ has uncommitted changes (commit them, or rerun with ALLOW_DIRTY=1)"
fi

# A stack whose first creation failed can't be updated; it has to be deleted.
STATE=$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true)
[ "$STATE" != ROLLBACK_COMPLETE ] || die "the first deploy failed. Read the logs (aws logs tail $LOG_GROUP --since 1h --region $AWS_REGION), then run: aws cloudformation delete-stack --stack-name $STACK --region $AWS_REGION"

# 1. TLS certificate for the API hostname, proven once with a DNS record.
CERT=$(aws acm list-certificates --certificate-statuses PENDING_VALIDATION ISSUED \
  --query "CertificateSummaryList[?DomainName=='$DOMAIN'] | [0].CertificateArn" --output text)
if [ "$CERT" = None ]; then
  CERT=$(aws acm request-certificate --domain-name "$DOMAIN" --validation-method DNS --query CertificateArn --output text)
  sleep 10 # the validation record takes a few seconds to appear
fi
STATUS=$(aws acm describe-certificate --certificate-arn "$CERT" --query Certificate.Status --output text)
if [ "$STATUS" != ISSUED ]; then
  echo "The certificate for $DOMAIN is $STATUS."
  echo "Add this CNAME where the domain's DNS is hosted, wait a few minutes, then rerun."
  echo "(GoDaddy wants the name without the trailing domain.)"
  aws acm describe-certificate --certificate-arn "$CERT" \
    --query 'Certificate.DomainValidationOptions[0].ResourceRecord.[Name,Value]' --output text
  exit 1
fi

# 2. The app environment must already be in Parameter Store.
ALL=$(aws ssm get-parameters-by-path --path "$PREFIX/" --query 'Parameters[].Name' --output text)
NAMES=$(printf '%s\n' "$ALL" | tr '\t' '\n' | grep -vxF -e "$PREFIX/NODE_ENV" -e "$PREFIX/PORT" || true)
for required in MONGO_URI JWT_ACCESS_SECRET JWT_REFRESH_SECRET; do
  grep -qxF "$PREFIX/$required" <<<"$NAMES" || die "missing $PREFIX/$required (run push-env.mjs)"
done

# 3. Image repository (keeps the last 10 images), then build and push.
if ! aws ecr describe-repositories --repository-names "$REPO" >/dev/null 2>&1; then
  aws ecr create-repository --repository-name "$REPO" --image-scanning-configuration scanOnPush=true >/dev/null
  aws ecr put-lifecycle-policy --repository-name "$REPO" --lifecycle-policy-text \
    '{"rules":[{"rulePriority":1,"selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":10},"action":{"type":"expire"}}]}' >/dev/null
fi
REGISTRY=$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com
IMAGE=$REGISTRY/$REPO:$(git -C "$ROOT" rev-parse --short HEAD)-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker build --platform linux/arm64 -t "$IMAGE" "$ROOT/backend"
docker push "$IMAGE"

# 4. Fill the task's secret list from the parameter names, then deploy.
SECRETS=$(mktemp) RENDERED=$(mktemp)
trap 'rm -f "$SECRETS" "$RENDERED"' EXIT
while read -r name; do
  [ -n "$name" ] || continue
  printf '            - { Name: %s, ValueFrom: "arn:aws:ssm:%s:%s:parameter%s" }\n' \
    "${name##*/}" "$AWS_REGION" "$ACCOUNT" "$name"
done <<<"$NAMES" >"$SECRETS"
awk -v f="$SECRETS" '/__SECRETS__/ { while ((getline line < f) > 0) print line; next } { print }' \
  "$ROOT/infra/aws/service.yml" >"$RENDERED"

VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
[ "$VPC" != None ] || die "no default VPC in $AWS_REGION"
# Two zones are enough for the load balancer, and each extra one adds a billed IPv4 address.
SUBNETS=$(aws ec2 describe-subnets --filters Name=vpc-id,Values="$VPC" Name=default-for-az,Values=true \
  --query 'sort_by(Subnets, &AvailabilityZone)[:2].SubnetId' --output text | tr '\t' ',')

# Outside the stack on purpose: a rollback must not delete the logs.
aws logs create-log-group --log-group-name "$LOG_GROUP" 2>/dev/null || true
aws logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 30

aws cloudformation validate-template --template-body "file://$RENDERED" >/dev/null
aws cloudformation deploy --stack-name "$STACK" --template-file "$RENDERED" \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset \
  --parameter-overrides VpcId="$VPC" SubnetIds="$SUBNETS" ImageUri="$IMAGE" \
  CertificateArn="$CERT" ParamPrefix="$PREFIX" LogGroupName="$LOG_GROUP"

ALB=$(aws cloudformation describe-stacks --stack-name "$STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='LoadBalancerDNS'].OutputValue | [0]" --output text)
cat <<EOF

Deployed $IMAGE
Load balancer: $ALB
Test before touching DNS:
  curl --connect-to $DOMAIN:443:$ALB:443 https://$DOMAIN/health
Then add at GoDaddy: CNAME  ${DOMAIN%%.*}  ->  $ALB
EOF
