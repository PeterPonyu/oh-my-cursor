/**
 * The example session of the website (site/index.html), written by scripts/build-site.ts.
 *
 * A small made-up project is put into a temporary folder. The hook scripts of this repository then run on it with the
 * payloads of the matching Cursor events, and the workflow-state library writes a real state file next to it. The page
 * shows what came back. If a script stops behaving as the page tells it, the build fails instead of publishing the text.
 */
import * as assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { initState, setState, updateAcceptanceCriterion } from '../src/oh_my_cursor/workflow_state/api.ts';

export type Who = 'you' | 'skill' | 'agent' | 'hook';
export type Piece =
  | { kind: 'say'; text: string }
  | { kind: 'in'; text: string }
  | { kind: 'code'; file: string; text: string }
  | { kind: 'diff'; file: string; lines: [' ' | '+' | '-', string][] }
  | { kind: 'run'; command: string; output: string }
  | { kind: 'out'; head?: string; text: string };
export type State = {
  phase: string;
  status: string;
  current_role: string;
  next_action: string;
  acceptance_criteria: { id: string; criterion: string; status: string; evidence?: string }[];
};
export type Step = {
  phase: string;
  who: Who;
  /** Name in the inventory: a skill, an agent or a hook event. */
  name?: string;
  title: string;
  /** Where the text of the step comes from. */
  source: 'example' | 'recorded' | 'file';
  pieces: Piece[];
  /** One or two sentences; `code` in backticks. */
  note: string;
  state: State | null;
};

const JSON_LINE = "const json = args.includes('--json');";
const BEFORE = `import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const text = readFileSync(file, 'utf8').trim();
const rows = text.split('\\n').map((line) => line.split(','));
const lines = rows.map((row) => row.join('\\t'));
console.log(lines.join('\\n'));
`;
const PRINT_BEFORE = "console.log(lines.join('\\n'));";
const PRINT_AFTER = "console.log(json ? JSON.stringify(rows) : lines.join('\\n'));";
const AFTER = BEFORE.replace('slice(2);\n', `slice(2);\n${JSON_LINE}\n`).replace(PRINT_BEFORE, PRINT_AFTER);
const DOUBLED = AFTER.replace(`${JSON_LINE}\n`, `${JSON_LINE}\n${JSON_LINE}\n`);
const README = '# export\n\nPrints a CSV file as tab-separated text: `node src/export.js data.csv`.\n';
const README_LINE = 'With `--json` it prints the rows as a JSON array.';
const TEST = `import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const run = (...args) => execFileSync('node', ['src/export.js', ...args], { encoding: 'utf8' });
test('prints tab-separated rows', () => assert.equal(run('data.csv'), 'name\\tage\\nAda\\t36\\n'));
test('--json prints valid JSON', () => assert.deepEqual(JSON.parse(run('data.csv', '--json')), [['name', 'age'], ['Ada', '36']]));
`;

export function recordSession(root: string): Step[] {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-my-cursor-site-'));
  try {
    return play(root, temp);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

function play(root: string, temp: string): Step[] {
  // The hooks note the active role next to the plugin, so they run from a copy.
  const plugin = path.join(temp, 'plugin');
  for (const dir of ['.cursor', '.cursor-plugin', 'agents', 'hooks', 'skills', 'src']) {
    fs.cpSync(path.join(root, dir), path.join(plugin, dir), { recursive: true });
  }
  const project = path.join(temp, 'project');
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), text);
  };
  write('package.json', '{ "type": "module", "scripts": { "test": "node --test --test-reporter=tap" } }\n');
  write('data.csv', 'name,age\nAda,36\n');
  write('README.md', README);
  write('src/export.js', BEFORE);
  write('test/export.test.js', TEST);

  const env: NodeJS.ProcessEnv = { ...process.env, OH_MY_CURSOR_WORKSPACE: project };
  for (const key of ['OH_MY_CURSOR_WORKFLOW_STATE', 'OH_MY_CURSOR_HOOK_TRACE', 'NODE_OPTIONS', 'NODE_TEST_CONTEXT']) delete env[key];

  const payload = (fields: unknown): Piece => ({ kind: 'in', text: JSON.stringify(fields, null, 1).replace(/\n\s*/g, ' ') });
  const hook = (script: string, payload: unknown): any => {
    const file = path.join(plugin, 'hooks', script);
    const run = spawnSync('node', ['--experimental-strip-types', '--no-warnings', file], {
      cwd: project, env, encoding: 'utf-8', input: JSON.stringify(payload),
    });
    assert.ok(run.stdout, `${script} returned nothing: ${run.stderr}`);
    return JSON.parse(run.stdout);
  };
  const shell = (command: string, args: string[]): string =>
    execFileSync(command, args, { cwd: project, env, encoding: 'utf-8' }).trim();

  const statePath = path.join(project, '.cursor', 'state', 'workflow-state.json');
  const state = (): State => {
    const doc = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
    return {
      phase: doc.phase, status: doc.status, current_role: doc.current_role, next_action: doc.next_action,
      acceptance_criteria: doc.acceptance_criteria,
    };
  };
  const quiet = <T>(work: () => T): T => {
    const log = console.log;
    console.log = () => {};
    try { return work(); } finally { console.log = log; }
  };
  const set = (phase: string, role: string, next: string, status = 'in_progress') =>
    quiet(() => setState(statePath, { phase, status, role, next_action: next }));
  const criterion = (id: string, status: string, fields: { criterion?: string; evidence?: string }) =>
    quiet(() => updateAcceptanceCriterion(statePath, { ac_id: id, status, ...fields }));

  const steps: Step[] = [];
  const add = (step: Omit<Step, 'state'>, doc: State | null = state()) => steps.push({ ...step, state: doc });

  // Intake
  const request = '@auto-execute Add a --json option to src/export.js and name it in README.md.';
  add({
    phase: 'intake', who: 'you', title: 'You ask for a --json option', source: 'example',
    pieces: [{ kind: 'say', text: request }, { kind: 'code', file: 'src/export.js', text: BEFORE.trim() }],
    note: 'Typed in the Cursor composer, in a project with one small script. `@auto-execute` starts a hands-off run; with `@phase-controller` you decide about every phase yourself.',
  }, null);

  const prompt = { prompt: request };
  const routed = hook('prompt-router.ts', prompt);
  assert.deepEqual(routed.matched_skills, ['auto-execute']);
  add({
    phase: 'intake', who: 'hook', name: 'beforeSubmitPrompt', title: 'prompt-router.ts knows the skill', source: 'recorded',
    pieces: [payload(prompt), { kind: 'out', text: routed.additional_context }],
    note: 'Runs before a request is sent and looks for the names of skills, agents and phases. It adds a hint and never holds a request back.',
  }, null);

  quiet(() => initState(statePath, {
    task_id: 'export-json', title: 'Add --json to src/export.js', phase: 'intake', status: 'in_progress',
    role: 'orchestrator', next_action: 'write the acceptance criteria',
  }));
  add({
    phase: 'intake', who: 'skill', name: 'auto-execute', title: 'auto-execute opens the state file', source: 'file',
    pieces: [{ kind: 'say', text: '' }],
    note: 'It hands the run to `phase-controller`, which goes from phase to phase. The request already names two files, so the interview about unclear points is skipped.',
  });

  // Plan
  const criteria: [string, string][] = [
    ['AC-1', 'node src/export.js data.csv --json prints valid JSON'],
    ['AC-2', 'npm test passes'],
    ['AC-3', 'README.md names the --json option'],
  ];
  set('plan', 'planner', 'show the plan to the user');
  for (const [id, text] of criteria) criterion(id, 'pending', { criterion: text });
  add({
    phase: 'plan', who: 'agent', name: 'planner', title: 'planner writes three criteria', source: 'example',
    pieces: [{ kind: 'say', text: criteria.map(([id, text]) => `${id}  ${text}`).join('\n') }],
    note: 'Reads the project and says what must be true at the end. Each criterion has to be provable with a file or a command.',
  });
  set('execute', 'implementer', 'edit src/export.js');
  add({
    phase: 'plan', who: 'you', title: 'You agree to the plan', source: 'example',
    pieces: [{ kind: 'say', text: 'Yes, go ahead.' }],
    note: 'The plan is shown to you once. If you say no, the run goes back to planning with your remarks.',
  });

  // Execute
  const editor = { subagent_type: 'implementer', subagent_id: 'example-1' };
  hook('subagent-bootstrap.ts', editor);
  write('src/export.js', DOUBLED);
  add({
    phase: 'execute', who: 'agent', name: 'implementer', title: 'implementer edits src/export.js', source: 'example',
    pieces: [{ kind: 'diff', file: 'src/export.js', lines: [['+', JSON_LINE], ['+', JSON_LINE], ['-', PRINT_BEFORE], ['+', PRINT_AFTER]] }],
    note: 'One of the four roles that may edit files. It makes the smallest change that meets the criteria and adds none of its own.',
  });
  const edited = { file_path: 'src/export.js' };
  const warned = hook('claim-guard.ts', edited);
  assert.equal(warned.issues.length, 1);
  assert.equal(warned.issues[0].rule, 'safety-duplicate-line');
  add({
    phase: 'execute', who: 'hook', name: 'afterFileEdit', title: 'claim-guard.ts finds a doubled line', source: 'recorded',
    pieces: [payload(edited), { kind: 'out', head: `${warned.issues[0].file}, line ${warned.issues[0].line}`, text: warned.issues[0].message }],
    note: 'Runs after every edit and reads the file from disk. It looks for merge markers, doubled lines and doubled blocks.',
  });
  write('src/export.js', AFTER);
  const clean = hook('claim-guard.ts', edited);
  assert.equal(clean.issues.length, 0);
  hook('subagent-summary.ts', editor);
  set('verify', 'qa-tester', 'check AC-1 and AC-2');
  add({
    phase: 'execute', who: 'agent', name: 'implementer', title: 'implementer takes it out', source: 'example',
    pieces: [{ kind: 'diff', file: 'src/export.js', lines: [['-', JSON_LINE]] }],
    note: 'The hook reads the file again and has nothing to report. The implementer never marks a criterion as passed; it hands over.',
  });

  // Verify
  const tester = { subagent_type: 'qa-tester', subagent_id: 'example-2' };
  hook('subagent-bootstrap.ts', tester);
  const json = shell('node', ['src/export.js', 'data.csv', '--json']);
  assert.deepEqual(JSON.parse(json), [['name', 'age'], ['Ada', '36']]);
  const counts = shell('npm', ['test', '--silent']).split('\n').filter((line) => /^# (tests|pass|fail) /.test(line));
  assert.deepEqual(counts, ['# tests 2', '# pass 2', '# fail 0']);
  criterion('AC-1', 'passed', { evidence: 'node src/export.js data.csv --json' });
  criterion('AC-2', 'passed', { evidence: 'npm test' });
  set('verify', 'qa-tester', 'name --json in README.md');
  add({
    phase: 'verify', who: 'agent', name: 'qa-tester', title: 'qa-tester runs the checks', source: 'recorded',
    pieces: [
      { kind: 'run', command: 'node src/export.js data.csv --json', output: json },
      { kind: 'run', command: 'npm test', output: counts.map((line) => line.slice(2)).join(', ') },
    ],
    note: 'May run commands and note the evidence. Two criteria are proven now; the line in the README is still missing.',
  });
  const call = { tool_name: 'Edit', tool_input: { file_path: 'README.md' } };
  const asked = hook('tool-guard.ts', call);
  assert.equal(asked.permission, 'ask');
  add({
    phase: 'verify', who: 'hook', name: 'preToolUse', title: 'tool-guard.ts asks before an edit', source: 'recorded',
    pieces: [payload(call), { kind: 'out', head: `permission: ${asked.permission}`, text: asked.user_message }],
    note: 'Runs before every tool call. Here qa-tester wants to add the README line itself. Its file says `readonly`, so the hook answers “ask”, and you say no.',
  });
  hook('subagent-summary.ts', tester);
  const ending = { status: 'completed' };
  const open = hook('stop-gate.ts', ending);
  assert.deepEqual(open.workflow_state.pending_criteria, ['AC-3']);
  add({
    phase: 'verify', who: 'hook', name: 'stop', title: 'stop-gate.ts names what is open', source: 'recorded',
    pieces: [payload(ending), { kind: 'out', text: open.user_facing_message }],
    note: 'Runs when the agent wants to stop. It reads the state file, so a criterion without evidence is not forgotten.',
  });

  // Execute and verify once more
  set('execute', 'implementer', 'hand off to verifier; AC-3 ready for evidence check');
  write('README.md', `${README}${README_LINE}\n`);
  assert.equal(hook('claim-guard.ts', { file_path: 'README.md' }).issues.length, 0);
  add({
    phase: 'execute', who: 'agent', name: 'implementer', title: 'implementer adds the README line', source: 'example',
    pieces: [{ kind: 'diff', file: 'README.md', lines: [['+', README_LINE]] }],
    note: 'Back to the execute phase for the last criterion. The run goes round until none is open, at most five times.',
  });
  const line = fs.readFileSync(path.join(project, 'README.md'), 'utf-8').split('\n').indexOf(README_LINE) + 1;
  assert.ok(line > 0);
  criterion('AC-3', 'passed', { evidence: `README.md:${line}` });
  set('verify', 'verifier', 'review the change');
  add({
    phase: 'verify', who: 'agent', name: 'verifier', title: 'verifier confirms all three', source: 'example',
    pieces: [{ kind: 'say', text: ['passed', ...state().acceptance_criteria.map((item) => `${item.id}  ${item.evidence}`)].join('\n') }],
    note: 'A second role looks at the evidence and answers passed, incomplete or blocked.',
  });

  // Review and done
  set('review', 'code-reviewer', 'report to the user');
  add({
    phase: 'review', who: 'agent', name: 'code-reviewer', title: 'code-reviewer reads the change', source: 'example',
    pieces: [{ kind: 'say', text: '{\n  "verdict": "passed",\n  "criteria_checked": ["AC-1", "AC-2", "AC-3"],\n  "findings": []\n}' }],
    note: 'The `review` skill and the `critic` agent read it too. A blocking finding sends the run back; after three rounds it stops and tells you.',
  });
  set('done', 'orchestrator', 'none', 'passed');
  assert.equal(fs.readdirSync(path.join(path.dirname(statePath), 'sessions')).length, 1);
  assert.deepEqual(hook('stop-gate.ts', ending).workflow_state.pending_criteria, []);
  add({
    phase: 'done', who: 'you', title: 'You commit', source: 'example',
    pieces: [{ kind: 'say', text: 'git commit -am "Add --json to src/export.js"' }],
    note: 'The run does not commit unless you say so. A copy of the state file is kept in `.cursor/state/sessions/`.',
  });
  return steps;
}
