#!/usr/bin/env bash
# The review gate's checks for Chad's fork of Jumble (vibe-kit
# skills/review-gate/SKILL.md). Fork-only: upstream (CodyTseng/jumble) has no
# such file, so an upstream merge keeps this copy as it is.
#
#   bash checks.sh            # from the repo root (or a worktree's root)
#
# The gate runs the copy of this file on origin/master, from the job folder,
# with the worktree as the current directory — so nothing here may find a file
# relative to $0. Every path is relative to the current directory. CI runs it
# too (.github/workflows/fork-checks.yml), after `npm ci --ignore-scripts`.
#
# Set up a new worktree once (it downloads, so this file never runs it):
#   npm ci --ignore-scripts   # enough for this file
#   npm ci                    # also for the e2e scripts: its install script
#                             # downloads the Electron binary
#
# What it runs, in order, and why each is here:
#   1. deps       Node of .nvmrc's major and at least its version (CI reads
#                 .nvmrc), node_modules matches package-lock.json, and the
#                 build, test and lint scripts of package.json are still the
#                 ones that the steps below run by hand. A stale install can
#                 typecheck and test against old packages. Refuses with the
#                 command that fixes it; never installs. On a failure no other
#                 step runs.
#   2. net        Only where the network is blocked (below): a DNS lookup of
#                 example.com must fail, a connect to 192.0.2.1 (TEST-NET-1,
#                 never routed) must get EPERM, and a connect to a server on
#                 127.0.0.1 must work. So a sandbox that stops blocking fails
#                 here instead of letting a test reach a relay unseen.
#   3. typecheck  tsc -b --force on the root tsconfig.json: src
#                 (tsconfig.app), the vite configs (tsconfig.node and
#                 tsconfig.electron-node) and the Electron main process,
#                 preload and shared IPC types (electron/tsconfig.json).
#                 `npm run build` and the `checks` job of upstream's ci.yml
#                 check only the first two. `npm run electron:build` (the
#                 desktop jobs of ci.yml) and build-mac.sh run this root
#                 `tsc -b` too, but only at the end of a slow build.
#                 --force, so a tsbuildinfo in node_modules/.tmp never skips a
#                 project. tsc is the native TypeScript 7 compiler
#                 (@typescript/native, AGENTS.md).
#   4. build      vite build (the second half of `npm run build`: the web
#                 build) into a temp folder, so the worktree's dist/ (often
#                 the Electron renderer that the e2e scripts run) is never
#                 touched.
#   5. test       vitest run (`npm test`: src/**/*.spec.ts, 122 files and
#                 1104 tests on 2026-11-28), with a JSON report that this file
#                 reads. It FAILS when no test ran, on any failure, when a
#                 tracked *.spec.* or *.test.* file is not in the report (vitest
#                 includes only src/**/*.spec.ts), and on any test that
#                 neither passed nor failed (skip, todo, or one that a `.only`
#                 left out). No test is allowed to skip: there were 0 skips on
#                 2026-11-28. CI=true: a missing snapshot fails instead of being
#                 written, and a `.only` fails. TZ=UTC, as on CI.
#   6. lint       eslint . (`npm run lint`) with --max-warnings 0: plain
#                 eslint exits 0 on warnings.
#   7. scripts    node --check on every tracked *.mjs and *.cjs outside src/
#                 (the fork's e2e scripts and electron-builder configs, the
#                 upstream helper scripts), and sh -n / bash -n on every
#                 tracked *.sh (scripts/fork/build-mac.sh, this file). No test
#                 imports them. It parses them; it never runs them.
#   8. clean      the worktree's git status (ignored files too, not
#                 node_modules), its diff, and the files written under it
#                 (not node_modules or .git) are the same after the steps as
#                 before: no step may write here.
# Steps 3-8 all run even when one fails, so one gate round shows every failure.
#
# What it leaves out (each is named again in the PR that added this file):
#   - the desktop e2e scripts (scripts/fork/e2e-*.mjs): they open the real app
#     and talk to public relays. They stay the builder's rule 10 test.
#   - the Electron bundle (vite.electron.config.ts) and electron-builder
#     (build-mac.sh): they write dist-electron/ and release/ in the worktree.
#     The typecheck covers electron/.
#   - the PWA precache list: workbox globs ./dist (vite.config.ts), not the
#     temp folder, so the list here is not the real one. The fork deploys no
#     web build.
#   - the Android build (tsconfig.android*.json, Capacitor): the fork ships
#     none.
#   - upstream's CI desktop jobs (Windows and Linux installers, smoke tests).
#   - npm audit: it asks the registry. deps-check.mjs runs it every week.
#
# No network: on macOS every step runs under `sandbox-exec` with outbound
# traffic denied except to localhost, and DNS denied too (the mDNSResponder
# socket: getaddrinfo goes through it, not through an IP rule). The tests use
# local servers on 127.0.0.1 and mock the relays. Elsewhere (CI on Linux), or
# when sandbox-exec refuses to start (a shell that is already sandboxed), the
# steps run as they are, the net step does not run, and the summary says so.
#
# No secrets: the gate passes the agent's environment through. This file
# unsets every VITE_* name (Vite loads them into the build, for example
# VITE_KLIPY_API_KEY), the JUMBLE_E2E_* test switches, the signing names of
# release.yml (CSC_*, APPLE_*, ANDROID_*), ELECTRON_* (ELECTRON_RUN_AS_NODE),
# npm and GitHub tokens, and every GIT_* variable (vite.shared.ts and the
# clean step run git; a GIT_DIR from outside would point them at another
# repo). It reads no .env file; Vite loads .env* files only from the worktree,
# and a fresh worktree has none (git ignores them).
#
# Exit 0: every step passed. Exit 1: a step failed, or the folder is not ready.

set -u

export TZ=UTC LC_ALL=C CI=true

unset NODE_ENV NODE_OPTIONS NODE_PATH PORT GITHUB_TOKEN GH_TOKEN NPM_TOKEN
for v in $(compgen -v | grep -E '^(VITE_|JUMBLE_|ELECTRON|CSC_|APPLE_|ANDROID_|NOSTR|NWC|KLIPY|npm_config_|GIT_)'); do
  unset "$v"
done

if [ ! -f package.json ] || ! grep -q '"name": "jumble"' package.json || [ ! -d electron/main ] || [ ! -d scripts/fork ]; then
  echo "checks.sh: run me from the root of Chad's jumble fork (cwd is $(pwd))."
  exit 1
fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/jumble-checks.XXXXXX")
trap 'rm -rf "${tmp:?}"' EXIT

# The mDNSResponder rule must come first: with it last, the localhost allow
# stops matching and every test server on 127.0.0.1 gets EPERM (measured
# 2026-11-28 on macOS 27, stablekraft-app checks.sh).
NO_NET='(version 1)(allow default)(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))(deny network-outbound (remote ip "*:*"))(allow network-outbound (remote ip "localhost:*"))'
if [ "$(uname -s)" = Darwin ] && [ -x /usr/bin/sandbox-exec ] && /usr/bin/sandbox-exec -p "$NO_NET" /usr/bin/true 2>/dev/null; then
  net="blocked (sandbox-exec: localhost only, no DNS)"
  blocked=1
  run() { /usr/bin/sandbox-exec -p "$NO_NET" "$@"; }
elif [ "$(uname -s)" = Darwin ]; then
  # A process already inside a sandbox cannot start another one.
  net="NOT blocked: sandbox-exec is missing or refused (already sandboxed?)"
  blocked=0
  run() { "$@"; }
else
  net="NOT blocked on $(uname -s): no sandbox-exec"
  blocked=0
  run() { "$@"; }
fi

names=() results=() secs=() logs=()
step() { # step <name> <command...>
  local name=$1; shift
  local log="$tmp/$name.log" t0=$SECONDS rc
  echo "=== $name"
  run "$@" >"$log" 2>&1 < /dev/null
  rc=$?
  cat "$log"
  names+=("$name") secs+=($((SECONDS - t0))) logs+=("$log")
  if [ $rc -eq 0 ]; then results+=(PASS); else results+=("FAIL (exit $rc)"); fi
  echo
}

summary() {
  local i failed=0
  for i in "${!names[@]}"; do
    case ${results[$i]} in
      PASS) ;;
      *) failed=1
         echo "--- last lines of ${names[$i]} ---"
         tail -n 25 "${logs[$i]}"
         echo ;;
    esac
  done
  echo "=== checks.sh summary (network: $net)"
  echo "not run: the desktop e2e scripts (real app, public relays), the Electron"
  echo "  bundle and electron-builder (write dist-electron/ and release/), the PWA"
  echo "  precache list, the Android build, upstream CI's desktop jobs, npm audit"
  for i in "${!names[@]}"; do
    printf '%-10s %-14s %4ss\n' "${names[$i]}" "${results[$i]}" "${secs[$i]}"
  done
  echo "total ${SECONDS}s"
  if [ $failed -eq 0 ]; then echo "CHECKS: PASS"; else echo "CHECKS: FAIL"; fi
  return $failed
}

# ---- helper scripts, written to the temp folder ------------------------------

# Node of .nvmrc's major and at least its version; every package the lockfile
# installs is in node_modules at the locked version, and nothing installed is
# missing from the lockfile (optional packages for other platforms are not
# installed, so a missing optional one is fine); the package.json scripts that
# the steps mirror.
cat >"$tmp/deps.cjs" <<'JS'
const fs = require("node:fs");
const bad = [];
const nums = (v) => String(v).trim().replace(/^v/, "").split(".").map(Number);
let want = null;
try { want = nums(fs.readFileSync(".nvmrc", "utf8")); } catch { bad.push(".nvmrc is missing or unreadable."); }
const have_ = nums(process.versions.node);
if (want && want.some(Number.isNaN)) { bad.push(".nvmrc holds no version."); want = null; }
if (want) {
  const older = have_[0] < want[0] || (have_[0] === want[0] && (have_[1] < want[1] || (have_[1] === want[1] && have_[2] < want[2])));
  if (have_[0] !== want[0] || older) bad.push(`Node ${process.version}: .nvmrc wants ${want.join(".")} (CI uses it). Use Node ${want[0]}, at least ${want.join(".")}.`);
}
const read = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")).packages; } catch { return null; } };
const lock = read("package-lock.json");
const have = read("node_modules/.package-lock.json");
if (!lock) bad.push("package-lock.json is missing or unreadable.");
if (!have) bad.push("node_modules is missing (no node_modules/.package-lock.json): run npm ci.");
if (lock && have) {
  const diff = [];
  for (const [k, v] of Object.entries(lock)) {
    if (!k || v.link) continue;
    if (!have[k]) { if (!v.optional && !v.devOptional) diff.push(`missing  ${k}@${v.version}`); }
    else if (have[k].version !== v.version) diff.push(`version  ${k}: installed ${have[k].version}, locked ${v.version}`);
  }
  for (const [k, v] of Object.entries(have)) if (!lock[k]) diff.push(`extra    ${k}@${v.version}`);
  if (diff.length) bad.push(`node_modules does not match package-lock.json (${diff.length}): run npm ci.\n  ${diff.slice(0, 20).join("\n  ")}`);
  else console.log(`node_modules matches package-lock.json (${Object.keys(have).length} packages).`);
}
// The typecheck, build, test and lint steps run these scripts' commands by hand
// (the typecheck on all four projects, the build into a temp folder, the lint
// with --max-warnings 0). A new script text means checks.sh no longer checks
// what `npm run` does. The gate runs the copy of this file on master, so a PR
// (also an upstream sync) that changes a script fails here until a PR of its
// own has changed this list on master.
const MIRRORED = { build: "tsc -b tsconfig.app.json tsconfig.node.json && vite build", test: "vitest run", lint: "eslint ." };
let scripts = {};
try { scripts = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts || {}; } catch { bad.push("package.json is unreadable."); }
for (const [k, v] of Object.entries(MIRRORED)) {
  if (scripts[k] !== v) bad.push(`package.json scripts.${k} is ${JSON.stringify(scripts[k])}, not ${JSON.stringify(v)}: change the step in checks.sh on master first, in its own PR (the gate runs the copy on master).`);
}
for (const bin of ["tsc", "vite", "vitest", "eslint"]) {
  if (!fs.existsSync(`node_modules/.bin/${bin}`)) bad.push(`node_modules/.bin/${bin} is missing: run npm ci.`);
}
console.log(`Node ${process.version}.`);
if (bad.length) { for (const b of bad) console.error(b); process.exit(1); }
console.log("package.json build, test and lint scripts are the ones checks.sh runs.");
JS

# The network block, tested from inside it. 192.0.2.1 is TEST-NET-1 (RFC 5737):
# no host answers there, so even a sandbox that leaks reaches nobody.
cat >"$tmp/net.cjs" <<'JS'
const dns = require("node:dns");
const net = require("node:net");
const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r("no answer in 5 s"), ms).unref())]);
const connect = (host, port) => new Promise((r) => {
  const s = net.connect({ host, port });
  s.on("connect", () => { s.destroy(); r("connected"); });
  s.on("error", (e) => r(`error ${e.code}`));
});
(async () => {
  const errors = [];
  const look = await within(new Promise((r) => dns.lookup("example.com", (e, a) => r(e ? `error ${e.code}` : `resolved to ${a}`))), 5000);
  console.log(`dns.lookup("example.com"): ${look}`);
  if (!look.startsWith("error")) errors.push("DNS answered inside the sandbox: DNS is not blocked.");
  const out = await within(connect("192.0.2.1", 443), 5000);
  console.log(`connect 192.0.2.1:443: ${out}`);
  if (out !== "error EPERM") errors.push("A connect to an internet address did not get EPERM: outbound traffic is not blocked.");
  const srv = net.createServer((s) => s.end());
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const local = await within(connect("127.0.0.1", srv.address().port), 5000);
  srv.close();
  console.log(`connect 127.0.0.1 (a local server): ${local}`);
  if (local !== "connected") errors.push("localhost is blocked too: fix the sandbox profile (the mDNSResponder rule must come first).");
  if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
  console.log("The sandbox blocks DNS and outbound traffic, and lets localhost through.");
})();
JS

# vitest's JSON report: fail on no test, a failure, a tracked test file that is
# not in the report, and any test that neither passed nor failed.
cat >"$tmp/report.cjs" <<'JS'
const fs = require("node:fs");
const path = require("node:path");
const [json, filesList] = process.argv.slice(2);
let j;
try { j = JSON.parse(fs.readFileSync(json, "utf8")); } catch (e) { console.error(`No vitest JSON report (${e.message}).`); process.exit(1); }
const root = process.cwd();
const rel = (p) => path.relative(root, p).split(path.sep).join("/");
const errors = [];
if (!j.numTotalTests) errors.push("vitest ran no test.");
if (j.numFailedTests || j.numFailedTestSuites) errors.push(`${j.numFailedTests} test(s) and ${j.numFailedTestSuites} file(s) failed.`);
const seen = new Set();
let off = 0;
for (const f of j.testResults || []) {
  seen.add(rel(f.name));
  for (const a of f.assertionResults || []) {
    // vitest writes passed, failed, skipped, pending (a test that a .only left
    // out) or todo. Anything but passed or failed did not run.
    if (a.status === "passed" || a.status === "failed") continue;
    off++;
    errors.push(`A ${a.status} test (checks.sh allows no skip): ${rel(f.name)}: ${a.fullName}`);
  }
}
const tracked = fs.readFileSync(filesList, "utf8").split("\n").filter(Boolean);
const missed = tracked.filter((t) => !seen.has(t));
if (missed.length) errors.push(`These tracked test files are not in vitest's report, so they never ran (vitest.config.ts includes src/**/*.spec.ts only):\n  ${missed.join("\n  ")}`);
console.log(`vitest: ${j.numTotalTests} test(s) in ${seen.size} file(s), ${j.numPassedTests} passed, ${j.numFailedTests} failed, ${off} not run.`);
if (errors.length) { for (const e of errors) console.error(e); process.exit(1); }
JS

cat >"$tmp/test.sh" <<'SH'
tmp=$1
git ls-files -- '*.spec.ts' '*.spec.tsx' '*.spec.js' '*.spec.mjs' '*.test.ts' '*.test.tsx' '*.test.js' '*.test.mjs' >"$tmp/test-files"
./node_modules/.bin/vitest run --reporter=default --reporter=json --outputFile.json="$tmp/vitest.json"
rc=$?
node "$tmp/report.cjs" "$tmp/vitest.json" "$tmp/test-files" || exit 1
exit $rc
SH

cat >"$tmp/scripts.sh" <<'SH'
n=0 bad=0
while IFS= read -r f; do
  n=$((n + 1))
  node --check "$f" || { echo "node --check failed: $f"; bad=1; }
done < <(git ls-files -- '*.mjs' '*.cjs' | grep -v '^src/')
[ $n -gt 0 ] || { echo "No tracked *.mjs or *.cjs outside src/: update this step."; exit 1; }
m=0
while IFS= read -r f; do
  m=$((m + 1))
  if head -n 1 "$f" | grep -q bash; then sh=bash; else sh=sh; fi
  "$sh" -n "$f" || { echo "$sh -n failed: $f"; bad=1; }
done < <(git ls-files -- '*.sh')
[ $bad -eq 0 ] && echo "node --check: $n file(s) parse. sh -n / bash -n: $m file(s) parse."
exit $bad
SH

# Folders that git lists as one line (dist/) can change inside, so the files
# written under the worktree after the marker are listed too. The diff hash
# catches a second change to a file that was already changed before the steps.
state() {
  git status --porcelain --ignored --untracked-files=normal | grep -vE '^!! node_modules/$'
  echo "diff $(git diff HEAD --binary | git hash-object --stdin)"
}
written() {
  # By name, so the node_modules and .git of a nested worktree are skipped too;
  # ./.claude holds other sessions' worktrees, which may change while this runs.
  find . \( -name node_modules -o -name .git -o -path ./.claude \) -prune -o -type f -newer "$tmp/marker" -print
}

# ---- the steps ----------------------------------------------------------------

state >"$tmp/state-before"
touch "$tmp/marker"

step deps node "$tmp/deps.cjs"
if [ "${results[0]}" != PASS ]; then
  summary
  exit 1
fi

[ "$blocked" = 1 ] && step net node "$tmp/net.cjs"
step typecheck ./node_modules/.bin/tsc -b --force
step build ./node_modules/.bin/vite build --outDir "$tmp/dist" --emptyOutDir --logLevel warn
step test bash "$tmp/test.sh" "$tmp"
step lint ./node_modules/.bin/eslint . --max-warnings 0
step scripts bash "$tmp/scripts.sh"

state >"$tmp/state-after"
written >"$tmp/written"
step clean bash -c 'ok=1
if ! diff "$1" "$2"; then echo "The git status or the diff changed (< before, > after)."; ok=0; fi
if [ -s "$3" ]; then echo "A step wrote these files in the worktree:"; head -n 40 "$3"; ok=0; fi
[ $ok = 1 ] && echo "No step wrote into the worktree."
[ $ok = 1 ]' _ "$tmp/state-before" "$tmp/state-after" "$tmp/written"

summary
exit $?
