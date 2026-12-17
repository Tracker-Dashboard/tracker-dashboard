import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL('../.github/workflows/' + file, import.meta.url), 'utf8');
const yaml = read('pr-auto-integration.yml');
const checks = read('pr-checks.yml');
assert.match(checks, /types: \[opened, reopened, synchronize, ready_for_review\]/);
assert.doesNotMatch(checks, /: write/);
assert.match(yaml, /workflow_run:\n    workflows: \["Pull Request Checks"\]\n    types: \[completed\]/);
assert.doesNotMatch(yaml, /pull_request_target|checkout|download-artifact|actions\/cache|secrets\.|pull-requests: write/);
assert.equal(yaml.match(/uses:/g)?.length, 3);
assert.equal(yaml.match(/uses: actions\/github-script@[a-f0-9]{40} /g)?.length, 3);
assert.match(yaml, /permissions: \{\}/);
assert.match(yaml, /needs: verify\n    if: needs.verify.outputs.number != ''/);
assert.match(yaml, /needs: \[verify, merge\]\n    if: needs.merge.outputs.sha != ''/);
const [verifyJob, mergeJob, publishJob] = yaml.split(/^  (?:verify|merge|publish):$/m).slice(1);
assert.doesNotMatch(verifyJob, /: write/);
assert.doesNotMatch(mergeJob, /actions: write/);
assert.doesNotMatch(publishJob, /contents: write/);

// Exécuter les scripts embarqués avec une API en mémoire, sans jeton ni réseau.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const [verify, merge, publish] = [verifyJob, mergeJob, publishJob].map(job => {
  const script = job.split('          script: |\n')[1].replace(/^            /gm, '');
  assert.ok(!script.includes('${{'));
  return new AsyncFunction('github', 'context', 'core', 'process', 'setTimeout', script);
});
const base = 'a'.repeat(40), head = 'b'.repeat(40), merged = 'c'.repeat(40);
const path = '.github/workflows/pr-checks.yml';
const names = ['Node build', 'Docker build and CVE scan', 'Docker build runtime navigateur'];
for (const name of names) assert.ok(checks.includes('name: ' + name + '\n'));

async function scenario(change = () => {}) {
  const ref = {
    id: 100, number: 42, base: { repo: { id: 10 }, ref: 'main', sha: base },
    head: { repo: { id: 10 }, ref: 'feature', sha: head },
  };
  const run = {
    id: 9, run_attempt: 1, workflow_id: 7, path, event: 'pull_request', status: 'completed',
    conclusion: 'success', head_repository: { id: 10 }, head_branch: 'feature', head_sha: head,
    pull_requests: [ref], actor: { id: 26864765 }, triggering_actor: { id: 26864765 },
  };
  const pr = { ...structuredClone(ref), user: { id: 26864765 }, state: 'open', draft: false,
    merged: false, mergeable: true, mergeable_state: 'clean', changed_files: 1 };
  const data = {
    pr, run, latest: structuredClone(run), workflow: { id: 7, path }, main: merged,
    files: [{ filename: 'src/server.ts' }], after: () => {},
    jobs: names.map(name => ({ name, status: 'completed', conclusion: 'success', head_sha: head })),
    response: { merged: true, sha: merged },
  };
  change(data);
  const context = { repo: { owner: 'demo', repo: 'app' }, sha: base,
    payload: { workflow_run: run, repository: { id: 10 } } };
  const outputs = {}, dispatched = [];
  let attempts = 0;
  const core = { info() {}, setOutput(key, value) { outputs[key] = value; } };
  const github = {
    rest: {
      actions: {
        getWorkflow: () => ({ data: data.workflow }),
        getWorkflowRun: () => ({ data: data.latest }),
        createWorkflowDispatch: args => {
          assert.equal(args.ref, 'main');
          dispatched.push(args.workflow_id);
        },
      },
      pulls: {
        get: args => { assert.equal(args.pull_number, 42); return { data: pr }; },
        listFiles() {},
        merge: args => {
          attempts++;
          assert.equal(args.sha, head);
          assert.equal(args.merge_method, 'squash');
          if (data.denied) throw Error('protected branch');
          return { data: data.response };
        },
      },
      git: { getRef: () => ({ data: { object: { sha: data.main } } }) },
    },
    paginate: (route, args) => {
      if (route === github.rest.pulls.listFiles) return data.files;
      assert.equal(args.run_id, 9);
      assert.equal(args.attempt_number, 1);
      return data.jobs;
    },
  };
  let waits = 0;
  await verify(github, context, core, undefined, (resume, delay) => {
    assert.equal(delay, 30000);
    assert.ok(++waits <= 60);
    assert.equal(attempts, 0);
    data.onWait?.(waits);
    resume();
  });
  assert.equal(waits, data.expectedWaits || 0);
  data.after(pr);
  if (outputs.number) await merge(github, context, core);
  if (outputs.sha) await publish(github, context, core, {
    env: { MERGED_SHA: outputs.sha, RUNTIME_CHANGED: outputs.runtime },
  });
  return { attempts, dispatched };
}

const normal = { attempts: 1, dispatched: ['docker-publish.yml'] };
const blocked = { attempts: 0, dispatched: [] };
assert.deepEqual(await scenario(), normal);
assert.deepEqual(await scenario(d => {
  d.pr.user.id = d.run.actor.id = d.run.triggering_actor.id = 49699333;
}), normal);
const browserPaths = read('browser-runtime-publish.yml').split('    paths:\n')[1].split('  pull_request:')[0];
for (const [, file] of browserPaths.matchAll(/- '([^']+)'/g)) {
  if (file.startsWith('.github/')) continue;
  assert.deepEqual(await scenario(d => { d.files[0].previous_filename = file; }), {
    attempts: 1, dispatched: ['docker-publish.yml', 'browser-runtime-publish.yml'],
  }, file);
}
function waiting(d) {
  d.pr.mergeable_state = 'unstable';
  d.expectedWaits = 2;
  d.onWait = n => { d.pr.mergeable_state = n === 1 ? 'unknown' : 'clean'; };
}
assert.deepEqual(await scenario(waiting), normal);
assert.deepEqual(await scenario(d => {
  waiting(d);
  d.onWait = () => {};
  d.expectedWaits = 60;
}), blocked);
for (const mutate of [
  d => d.pr.draft = true, d => d.pr.state = 'closed', d => d.pr.head.sha = merged,
  d => d.pr.base.sha = merged, d => d.pr.user.id = 99, d => d.pr.mergeable = false,
  d => d.pr.mergeable_state = 'blocked', d => d.latest.run_attempt++,
]) {
  assert.deepEqual(await scenario(d => {
    waiting(d);
    d.expectedWaits = 1;
    d.onWait = () => { d.pr.mergeable_state = 'clean'; mutate(d); };
  }), blocked, String(mutate));
}
const refusals = [
  d => d.run.event = 'push',
  d => d.run.conclusion = 'failure',
  d => d.run.actor.id = 99,
  d => d.run.triggering_actor.id = 99,
  d => d.run.head_repository.id = 11,
  d => d.run.pull_requests = [],
  d => d.run.pull_requests.push(d.run.pull_requests[0]),
  d => d.run.pull_requests[0].base.ref = 'other',
  d => d.run.pull_requests[0].head.repo.id = 11,
  d => d.run.pull_requests[0].head.sha = base,
  d => d.workflow.id = 8,
  d => d.run.path = 'other.yml',
  d => d.pr.draft = true,
  d => d.pr.user.id = 99,
  d => d.pr.state = 'closed',
  d => d.pr.head.repo.id = 11,
  d => d.pr.changed_files = 3001,
  d => d.files = [],
  d => d.files[0].filename = path,
  d => d.files[0].previous_filename = path,
  d => d.jobs.pop(),
  d => d.jobs[1].name = names[0],
  d => d.jobs[0].head_sha = base,
  d => d.jobs[0].conclusion = 'failure',
  d => d.jobs[1].conclusion = 'skipped',
  d => d.jobs[2].status = 'in_progress',
  d => d.latest.run_attempt++,
  d => d.latest.conclusion = 'cancelled',
  d => d.after = pr => pr.head.sha = merged,
  d => d.after = pr => pr.base.sha = merged,
  d => d.after = pr => pr.base.ref = 'other',
  d => d.after = pr => pr.draft = true,
  d => d.after = pr => pr.merged = true,
  d => d.after = pr => pr.mergeable_state = 'blocked',
  d => d.after = pr => pr.mergeable = null,
];
for (const mutate of refusals) assert.deepEqual(await scenario(mutate), blocked, String(mutate));
await assert.rejects(scenario(d => d.denied = true), /protected branch/);
await assert.rejects(scenario(d => d.response.merged = false), /Merge not confirmed/);
assert.deepEqual(await scenario(d => d.main = base), { attempts: 1, dispatched: [] });
console.log('Auto-merge OK:', refusals.length, 'refusal cases, SHA binding and Docker dispatch.');
