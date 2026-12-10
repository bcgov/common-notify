#!/bin/bash
set -euo pipefail

# Builds the complete dev-qualifier config: the permanent DEV service plus every
# open PR's service, into generated/gw-active-services.yaml.
#
# Usage:
#   ./generate-dev-with-prs.sh                     # merge to main: every open PR
#   ./generate-dev-with-prs.sh --current <pr>      # a PR's own run: <pr> comes from the checkout
#   ./generate-dev-with-prs.sh --exclude <pr>      # a PR closing: leave <pr> out
#
# Needs `gh` with GH_TOKEN set, and a git remote the PR head refs can be fetched from.
#
# WHY THIS IS ONE SCRIPT: `gwa publish-gateway --qualifier dev` is a FULL RECONCILE
# of the dev slice -- anything absent from the published file is deleted. So every
# publisher has to send DEV plus all open PRs. That loop lived inline in pr-open.yml,
# pr-close.yml and merge.yml in three copies that had to agree, and each generated
# every PR's routes from its OWN checkout. When one PR added a route, the next
# publish from any other PR or from a merge regenerated that PR without the route
# and the reconcile deleted it (CCP-5821). Here each PR's routes come from that PR's
# own head instead.

CURRENT_PR=""
EXCLUDE_PR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --current) CURRENT_PR="$2"; shift 2 ;;
    --exclude) EXCLUDE_PR="$2"; shift 2 ;;
    *) echo "Error: unknown argument '$1'" >&2; exit 1 ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GEN="${ROOT}/api-gateway/generated"
TEMPLATE_PATH="api-gateway/templates/routes.yaml"
OUTPUT="${GEN}/gw-active-services.yaml"
cd "${ROOT}"

chmod +x api-gateway/scripts/generate-gateway-config.sh api-gateway/scripts/generate-gateway-for-stage.sh

# Permanent DEV service first.
api-gateway/scripts/generate-gateway-for-stage.sh dev
COMBINED="${GEN}/gw-dev-with-prs.yaml"
cp "${OUTPUT}" "${COMBINED}"

# Fork PRs are left out on purpose. Their own publish cannot run (pull_request from a
# fork gets no secrets), so they have no backend behind a route, and folding their
# routes.yaml in would let an untrusted branch put arbitrary upstreams into a config
# that a trusted run publishes.
OPEN_PRS=$(gh pr list --state open --limit 200 --json number,isCrossRepository \
  --jq '.[] | select(.isCrossRepository == false) | .number' | sort -n)

echo "Open same-repo PRs: ${OPEN_PRS:-<none>}"
[ -n "${EXCLUDE_PR}" ] && echo "Excluding PR #${EXCLUDE_PR} (closing)"

for PR_NUM in ${OPEN_PRS}; do
  [ "${PR_NUM}" = "${EXCLUDE_PR}" ] && continue

  TEMPLATE="${ROOT}/${TEMPLATE_PATH}"
  if [ "${PR_NUM}" != "${CURRENT_PR}" ]; then
    # Read this PR's template from its own head rather than from our checkout.
    if git fetch --no-tags --quiet --depth=1 origin "refs/pull/${PR_NUM}/head" 2>/dev/null \
       && git cat-file -e "FETCH_HEAD:${TEMPLATE_PATH}" 2>/dev/null; then
      TEMPLATE="$(mktemp)"
      git show "FETCH_HEAD:${TEMPLATE_PATH}" > "${TEMPLATE}"
    else
      # A PR that predates the file, or an unreachable head. Falling back to our
      # copy is what the old code always did, so this is no worse than before.
      echo "::warning::could not read ${TEMPLATE_PATH} from PR #${PR_NUM}; using this checkout's copy"
    fi
  fi

  PR_ROUTES_TEMPLATE="${TEMPLATE}" \
    api-gateway/scripts/generate-gateway-config.sh pr "common-notify-${PR_NUM}" >/dev/null
  echo "  + PR-${PR_NUM}$([ "${PR_NUM}" = "${CURRENT_PR}" ] && echo " (this checkout)" || echo " (own head)")"

  echo "---" >> "${COMBINED}"
  cat "${GEN}/gw-routes-pr.yaml" >> "${COMBINED}"
done

mv "${COMBINED}" "${OUTPUT}"
echo "Wrote $(basename "${OUTPUT}"): DEV + $(grep -c '^kind: GatewayService' "${OUTPUT}") service(s)"
