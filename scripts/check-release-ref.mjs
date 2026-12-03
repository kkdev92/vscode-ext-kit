// Checks that a release run was started from the ref the package describes.
//
// The release workflow publishes the version `package.json` names, from the
// commit the tag points at, and a pushed tag cannot be moved. So before anything
// is built, a release tag has to satisfy two rules:
//
//   - its name is `v` followed by the version in `package.json`
//   - the tagged commit is on `main`, which every change reaches through a pull
//     request and its checks
//
// On a tag both rules are enforced. On any other ref (a manual run of the
// workflow) both are evaluated and reported, and only a rule that could not be
// evaluated fails the run. That keeps a dry run useful from any branch, and lets
// it find a broken check before a tag does.
//
// Run from the repository root. Reads `GITHUB_REF_TYPE` and `GITHUB_REF_NAME`,
// which GitHub Actions sets, and needs `origin/main` and the history of the
// checked-out commit (a full-depth checkout).
//
//   GITHUB_REF_TYPE=tag GITHUB_REF_NAME=v1.2.3 node scripts/check-release-ref.mjs
//
// Exit codes: 0 when the tag may be released, or on a dry run; 1 when a tag
// breaks a rule; 2 when a rule could not be evaluated. The last is kept apart
// from 0 so that a checkout without history never reads as "on main".

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';

const RELEASE_BRANCH = 'origin/main';

function say(message) {
  process.stdout.write(`check-release-ref: ${message}\n`);
}

function stop(code, message) {
  process.stderr.write(`check-release-ref: ${message}\n`);
  process.exit(code);
}

function git(...args) {
  return spawnSync('git', args, { encoding: 'utf8' });
}

const refType = process.env.GITHUB_REF_TYPE;
const refName = process.env.GITHUB_REF_NAME;
if (!refType || !refName) {
  stop(2, 'GITHUB_REF_TYPE and GITHUB_REF_NAME must be set');
}

let version;
try {
  ({ version } = JSON.parse(readFileSync('package.json', 'utf8')));
} catch (error) {
  stop(2, `package.json could not be read: ${error instanceof Error ? error.message : error}`);
}
if (typeof version !== 'string' || version === '') {
  stop(2, 'package.json has no version');
}
const expectedTag = `v${version}`;

const head = git('rev-parse', 'HEAD');
if (head.status !== 0) {
  stop(2, `the checked-out commit could not be read: ${head.stderr.trim()}`);
}
const commit = head.stdout.trim();

// 0: an ancestor (or the same commit). 1: not an ancestor. Anything else: git
// could not answer, usually because the ref or the history is not there.
const ancestry = git('merge-base', '--is-ancestor', commit, RELEASE_BRANCH);
if (ancestry.status !== 0 && ancestry.status !== 1) {
  stop(
    2,
    `whether ${commit} is on ${RELEASE_BRANCH} could not be decided: ` +
      (ancestry.stderr.trim() || ancestry.error?.message || `git exited with ${ancestry.status}`)
  );
}
const onReleaseBranch = ancestry.status === 0;

if (refType !== 'tag') {
  say(`dry run from ${refType} ${refName}: nothing is enforced`);
  say(`a release of this commit needs the tag ${expectedTag}`);
  say(
    onReleaseBranch
      ? `${commit} is on ${RELEASE_BRANCH}`
      : `${commit} is not on ${RELEASE_BRANCH}: a tag on it would be refused`
  );
  process.exit(0);
}

const problems = [];
if (refName !== expectedTag) {
  problems.push(
    `tag ${refName} does not name the version in package.json (${version}): expected ${expectedTag}`
  );
}
if (!onReleaseBranch) {
  problems.push(`tag ${refName} points at ${commit}, which is not on ${RELEASE_BRANCH}`);
}
if (problems.length > 0) {
  stop(1, problems.join('\ncheck-release-ref: '));
}

say(`tag ${refName} names the version in package.json and ${commit} is on ${RELEASE_BRANCH}`);
