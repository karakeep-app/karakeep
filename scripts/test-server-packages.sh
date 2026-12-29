#!/usr/bin/env bash
# Run outside the workspace so missing dependencies can't resolve from the repo.
set -euo pipefail
repo=$PWD
prefix=$(mktemp -d)
cleanup() {
  if [[ -n ${web_pid:-} ]]; then kill "$web_pid" || true; fi
  if [[ -n ${workers_pid:-} ]]; then kill "$workers_pid" || true; fi
  wait
  rm -rf "$prefix"
}
trap cleanup EXIT

npm install --prefix "$prefix" --ignore-scripts --no-audit --no-fund "$PWD"/dist/server/*.tgz
cd "$prefix"
npm ls --all >/dev/null
for app in web workers; do
  grep -Fq "# @karakeep/$app" "node_modules/@karakeep/$app/README.md"
done
[[ node_modules/.bin/web -ef node_modules/.bin/karakeep-web ]]
driver=patchright-core/lib/coreBundle.js
cmp "$repo/node_modules/$driver" "node_modules/@karakeep/workers/node_modules/$driver"

export DATA_DIR="$prefix/data" NODE_ENV=production HOSTNAME=127.0.0.1
export PORT=${PORT:-3000} WORKERS_PORT=${WORKERS_PORT:-3001}
export NEXTAUTH_URL="http://127.0.0.1:$PORT"
NEXTAUTH_SECRET=$(openssl rand -hex 32)
export NEXTAUTH_SECRET
mkdir "$DATA_DIR"
node_modules/.bin/karakeep-migrate
package_version=$(node -p "require('./node_modules/@karakeep/web/package.json').version")
expected_version=${SERVER_VERSION-$package_version}
node_modules/.bin/karakeep-web &
web_pid=$!
LOG_LEVEL=info node_modules/.bin/karakeep-workers > >(tee workers.log) &
workers_pid=$!

curl --retry 5 --retry-connrefused -fsS "$NEXTAUTH_URL/api/health"
curl -fsS "$NEXTAUTH_URL/api/version" -o version.json
[[ $(node -p "require('./version.json').version") == "$expected_version" ]]
curl -fsS "$NEXTAUTH_URL/signin" -o signin.html
asset=$(grep -o '/_next/static/[^"]*\.js"' signin.html | sed -n '1s/"$//p')
curl -fsS "$NEXTAUTH_URL${asset:?Missing script in sign-in page}" -o /dev/null
curl -fsS "$NEXTAUTH_URL/favicon.svg" -o /dev/null
curl --retry 5 --retry-connrefused -fsS "http://127.0.0.1:$WORKERS_PORT/health"
grep -Fq "Workers version: $expected_version" workers.log

cd node_modules/@karakeep/workers
fixtures="$repo/packages/e2e_tests"
echo "{\"htmlPath\":\"$fixtures/setup/html/article.html\",\"url\":\"https://example.com\",\"jobId\":\"test\"}" |
  node dist/scripts/parseHtmlSubprocess.js | grep -q 'Article heading'
echo "{\"pdfPath\":\"$fixtures/fixtures/test-with-text.pdf\",\"outputPath\":\"$prefix/pdf.json\"}" |
  node dist/scripts/parsePdfSubprocess.js
grep -q 'Karakeep asset' "$prefix/pdf.json"
