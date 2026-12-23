/**
 * Writes the generated parts of the website (site/) from the files of this repository:
 * the example session, the list of agents, skills, hooks, rules and tools, the version, and the head data.
 *
 *   node --experimental-strip-types scripts/build-site.ts           fill the marked parts of site/*.html
 *   node --experimental-strip-types scripts/build-site.ts --check   only say whether they are up to date
 *
 * Everything between <!-- build:NAME --> and <!-- /build:NAME --> is replaced; the rest of the pages is written by hand.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as process from 'node:process';
import { fileURLToPath } from 'node:url';
import { recordSession } from './site-session.ts';
import type { Piece, State, Step, Who } from './site-session.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADDRESS = 'https://peterponyu.github.io/oh-my-cursor/';
const SOURCE = 'https://github.com/PeterPonyu/oh-my-cursor/blob/main/';

type Kind = 'agent' | 'skill' | 'hook' | 'rule' | 'tool';
type Entry = { kind: Kind; name: string; file: string; line: string; aside: string };

const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf-8');
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const code = (text: string) => escape(text).replace(/`([^`]+)`/g, '<code>$1</code>');
/** Typed text: options such as --json stay in one piece at the end of a line. */
const typed = (text: string) => escape(text).replace(/(?:&#39;|')?--[\w-]+'?/g, '<span class="nb">$&</span>');
/** Long names with slashes and underscores may break there. */
const breakable = (html: string) => html.replace(/([a-z])([/_])(?=[a-z])/g, '$1$2<wbr>');

// ---------------------------------------------------------------- inventory

function frontMatter(file: string): Record<string, string> {
  const block = read(file).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!block) throw new Error(`${file} has no front matter`);
  const fields: Record<string, string> = {};
  for (const row of block[1].split(/\r?\n/)) {
    const field = row.match(/^([\w-]+):\s*(.*)$/);
    if (field) fields[field[1]] = field[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return fields;
}

/** Plainer words for readers who do not know the repository. */
const PLAIN: [RegExp, string][] = [
  [/ [–—] with explicit phase gates/, ''],
  [/truthful, locally verifiable, and/, 'locally verifiable and'],
  [/workflow-state contract/, 'workflow-state file'],
  [/without violating the read-only-hook contract/, 'while hooks only read'],
];

/** One line for the list: the first sentence of the description, or the second where the first only names the role. */
function oneLine(description: string, first = false): string {
  let text = description.replace(/^\[OMCS\]\s*/, '').replace(/^Repo-owned rule:?\s*/, '').replace(/ - /g, ' – ');
  for (const [from, to] of PLAIN) text = text.replace(from, to);
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z])/);
  const whole = !first && sentences.length > 1 && sentences[0].split(' ').length <= 8 ? sentences[1] : sentences[0];
  const line = whole.replace(/^(?:\S+ ){1,4}[–—] (?=\w)/, '');
  return line[0].toUpperCase() + line.slice(1) + (/[.!?]$/.test(line) ? '' : '.');
}

/** Rows of the first table below a heading of a Markdown file. */
function table(file: string, heading: string): string[][] {
  const rows: string[][] = [];
  const lines = read(file).split(/\r?\n/);
  const start = lines.findIndex((row) => row.startsWith(heading));
  if (start < 0) throw new Error(`${file} has no heading "${heading}"`);
  for (const row of lines.slice(start + 1)) {
    if (row.startsWith('|')) rows.push(row.split('|').slice(1, -1).map((cell) => cell.trim().replace(/`/g, '')));
    else if (rows.length) break;
  }
  return rows.slice(2);
}

function rights(tools: string): string {
  const has = (...names: string[]) => names.some((name) => tools.includes(name));
  const edits = has('Edit', 'Write');
  if (has('Bash')) return edits ? 'reads, runs, edits' : 'reads, runs';
  return edits ? 'reads, edits' : 'reads';
}

async function inventory(): Promise<Entry[]> {
  const list = (dir: string, end: string) => fs.readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith(end)).sort();
  const entries: Entry[] = [];

  for (const name of list('agents', '.md')) {
    const file = `agents/${name}`;
    const fields = frontMatter(file);
    entries.push({ kind: 'agent', name: fields.name, file, line: oneLine(fields.description), aside: rights(fields.tools) });
  }

  const phases = new Map(table('docs/orchestration.md', '## Skills Enumeration').map((row) => [row[0], row[4]]));
  for (const name of list('skills', '')) {
    const file = `skills/${name}/SKILL.md`;
    if (!fs.existsSync(path.join(ROOT, file))) continue;
    const fields = frontMatter(file);
    const phase = phases.get(fields.name);
    if (!phase) throw new Error(`docs/orchestration.md does not list the skill ${fields.name}`);
    entries.push({
      kind: 'skill', name: fields.name, file, line: oneLine(fields.description),
      aside: phase === 'any' ? 'any phase' : phase.split(/[/→]/).join(', '),
    });
  }

  const wiring = new Map(table('docs/orchestration.md', '## Hook → Skill Wiring').map((row) => [row[0], row]));
  const hooks = JSON.parse(read('hooks/hooks.json')).hooks as Record<string, { command: string }[]>;
  for (const event of Object.keys(hooks)) {
    const script = hooks[event][0].command.match(/hooks\/[\w-]+\.ts/)?.[0];
    const row = wiring.get(event);
    if (!script || !row || !script.endsWith(row[1])) throw new Error(`docs/orchestration.md does not match hooks.json for ${event}`);
    entries.push({ kind: 'hook', name: event, file: script, line: oneLine(row[3].replace(/^Surfaces /, 'Shows ')), aside: path.basename(script) });
  }

  for (const name of list('rules', '.mdc')) {
    const file = `rules/${name}`;
    entries.push({ kind: 'rule', name: path.basename(name, '.mdc'), file, line: oneLine(frontMatter(file).description), aside: '' });
  }

  const server = await import('../mcp/cursor-state-bridge/server.ts');
  for (const tool of server.TOOLS as { name: string; description: string }[]) {
    entries.push({
      kind: 'tool', name: tool.name, file: 'mcp/cursor-state-bridge/server.ts', line: oneLine(tool.description, true),
      aside: '',
    });
  }
  return entries;
}

// ---------------------------------------------------------------- the list

const KINDS: Record<Kind, { many: string; what: string }> = {
  agent: { many: 'Agents', what: 'Roles with their own prompt. On the right: what the role may do with your files.' },
  skill: { many: 'Skills', what: 'Ways of working that you call by name, for example `@plan`. On the right: the phase they belong to.' },
  hook: { many: 'Hooks', what: 'Scripts that Cursor runs at an event. They read the state file and never write it.' },
  rule: { many: 'Rules', what: 'Text that Cursor adds when matching files are open.' },
  tool: { many: 'Tools', what: 'Eleven calls of the optional MCP bridge, which writes the state file for the agents.' },
};
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

function listHtml(entries: Entry[], steps: Step[]): string {
  return (Object.keys(KINDS) as Kind[]).map((kind) => {
    const own = entries.filter((entry) => entry.kind === kind);
    let what = KINDS[kind].what;
    if (kind === 'tool') what = what.replace('Eleven', NUMBERS[own.length] ? NUMBERS[own.length][0].toUpperCase() + NUMBERS[own.length].slice(1) : String(own.length));
    if (kind === 'rule') {
      const others = fs.readdirSync(path.join(ROOT, '.cursor/rules')).filter((name) => name.endsWith('.mdc')).length;
      what += ` ${NUMBERS[others][0].toUpperCase()}${NUMBERS[others].slice(1)} more, in \`.cursor/rules\`, are for work on this repository itself.`;
    }
    const items = own.map((entry) => {
      const at = steps.flatMap((step, i) => (step.who === kind && step.name === entry.name ? [i + 1] : []));
      const refs = at.length
        ? ` <span class="refs">${at.length > 1 ? 'Steps' : 'Step'}&nbsp;${at.map((n) => `<a href="#step-${n}">${n}</a>`).join(', ')}</span>`
        : '';
      const label = kind === 'skill' ? `@${entry.name}` : entry.name;
      return `<li id="${kind}-${entry.name}"><p class="head"><a href="${SOURCE}${entry.file}">${breakable(escape(label))}</a>${entry.aside ? `<span class="dots"></span><span class="aside">${escape(entry.aside)}</span>` : ''}</p>`
        + `<p class="line">${breakable(code(entry.line))}${refs}</p></li>`;
    });
    return `<details class="kind" data-kind="${kind}" open>\n<summary><h3><i class="mark"></i>${KINDS[kind].many} <span class="n">${own.length}</span></h3></summary>\n<p class="what">${code(what)}</p>\n<ul class="entries">\n${items.join('\n')}\n</ul>\n</details>`;
  }).join('\n');
}

// ---------------------------------------------------------------- the session

const LANES: Who[] = ['you', 'skill', 'agent', 'hook'];
const BY: Record<Who, string> = { you: 'You', skill: 'Skill', agent: 'Agent', hook: 'Hook' };
const SOURCES: Record<Step['source'], string> = { example: 'example', recorded: 'recorded', file: 'from its file' };

/** The thread through the lanes: one half of an S curve above the mark, one below, so that rows may have any height. */
function thread(steps: Step[], i: number): string {
  const x = (n: number) => LANES.indexOf(steps[n].who) + 0.5;
  const here = x(i);
  let html = '';
  if (i > 0) {
    const from = x(i - 1);
    html += `<path class="in" d="M${(from + here) / 2} 0C${(from + 3 * here) / 4} .125 ${here} .25 ${here} .5"/>`;
  }
  if (i < steps.length - 1) {
    const to = x(i + 1);
    html += `<path class="out" d="M${here} .5C${here} .75 ${(3 * here + to) / 4} .875 ${(here + to) / 2} 1"/>`;
  }
  return `<svg viewBox="0 0 ${LANES.length} 1" preserveAspectRatio="none" aria-hidden="true">${html}</svg>`;
}

function pieceHtml(piece: Piece): string {
  switch (piece.kind) {
    case 'say':
      return `<p class="say">${typed(piece.text)}</p>`;
    case 'in':
      return `<p class="in"><span class="lab">gets</span> <code>${typed(piece.text)}</code></p>`;
    case 'code':
      return `<div class="diff"><p>${escape(piece.file)}</p>${piece.text.split('\n').map((line) => `<p class="same"><code>${typed(line)}</code></p>`).join('')}</div>`;
    case 'out':
      return `<p class="out"><span class="lab">returns</span> ${piece.head ? `<b>${escape(piece.head)}</b>\n` : ''}${typed(piece.text)}</p>`;
    case 'diff':
      return `<div class="diff"><p>${escape(piece.file)}</p>${piece.lines.map(([sign, text]) =>
        `<p class="${sign === '+' ? 'plus' : 'minus'}"><span>${sign === '+' ? '+' : '−'}</span><code>${typed(text)}</code></p>`).join('')}</div>`;
    case 'run':
      return `<p class="run"><kbd>${typed(piece.command)}</kbd><samp>${escape(piece.output)}</samp></p>`;
  }
}

function stateHtml(now: State | null, before: State | null): string {
  if (!now) return '<div class="state none"><p class="file">workflow-state.json</p><p>There is no state file yet. It will hold the phase, the role at work, the next action and the acceptance criteria with their evidence.</p></div>';
  const fields = ['phase', 'status', 'current_role', 'next_action'] as const;
  const rows = fields.map((field) =>
    `<div${before && before[field] === now[field] ? '' : ' class="new"'}><dt>${field}</dt><dd><span>${typed(now[field])}</span></dd></div>`).join('');
  const criteria = now.acceptance_criteria.map((item) => {
    const old = before?.acceptance_criteria.find((other) => other.id === item.id);
    const changed = !old || old.status !== item.status;
    return `<li${changed ? ' class="new"' : ''}><span>${item.id} ${item.status}</span> <em>${typed(item.criterion)}</em></li>`;
  }).join('');
  return `<div class="state"><p class="file">workflow-state.json <span>after this step</span></p><dl>${rows}</dl>${criteria ? `<ul>${criteria}</ul>` : ''}</div>`;
}

function sessionHtml(steps: Step[], entries: Entry[]): string {
  const rows = steps.map((step, i) => {
    const n = i + 1;
    const entry = entries.find((item) => item.kind === step.who && item.name === step.name);
    if (step.name && !entry) throw new Error(`step ${n} names ${step.who} ${step.name}, which is not in the list`);
    if (step.source === 'file' && entry) step.pieces = [{ kind: 'say', text: entry.line }];
    const phase = i === 0 || steps[i - 1].phase !== step.phase ? step.phase : '';
    const by = entry
      ? `${BY[step.who]} <a href="#${step.who}-${entry.name}">${escape(entry.name)}</a>${step.who === 'hook' ? ` <span class="script">${escape(entry.aside)}</span>` : ''}`
      : BY[step.who];
    return `<li class="step${phase ? ' first' : ''}" id="step-${n}" data-who="${step.who}">`
      + `<button type="button" aria-expanded="true" aria-controls="card-${n}"><span class="phase">${phase}</span><span class="lanes">${thread(steps, i)}<i class="mark" style="--l:${LANES.indexOf(step.who)}"></i></span><span class="title"><span>${escape(step.title)}</span></span></button>\n`
      + `<div class="card" id="card-${n}"><div class="act"><p class="by"><i class="mark"></i><span>${by}</span><span class="source ${step.source}">${SOURCES[step.source]}</span></p>`
      + `<div class="voice">${step.pieces.map(pieceHtml).join('')}</div><p class="note">${code(step.note)}</p></div>${stateHtml(step.state, i ? steps[i - 1].state : null)}</div></li>`;
  });
  return `<ol class="steps" style="--n:${steps.length}">\n${rows.join('\n')}\n</ol>`;
}

// ---------------------------------------------------------------- pages

function release(version: string): string {
  const row = read('CHANGELOG.md').match(new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\] - (\\d{4})-(\\d{2})-(\\d{2})`, 'm'));
  if (!row) throw new Error(`CHANGELOG.md has no entry for ${version}`);
  const months = 'January February March April May June July August September October November December'.split(' ');
  return `${Number(row[3])} ${months[Number(row[2]) - 1]} ${row[1]}`;
}

function fill(html: string, parts: Record<string, string>): string {
  return html.replace(/(<!-- build:([\w-]+) -->)[\s\S]*?(<!-- \/build:\2 -->)/g, (whole, open, name, close) => {
    if (!(name in parts)) throw new Error(`unknown part ${name}`);
    const inline = !parts[name].includes('\n');
    return inline ? `${open}${parts[name]}${close}` : `${open}\n${parts[name]}\n${close}`;
  });
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const entries = await inventory();
  const steps = recordSession(ROOT);
  const count = (kind: Kind) => String(entries.filter((entry) => entry.kind === kind).length);
  const version = JSON.parse(read('.cursor-plugin/plugin.json')).version as string;
  const title = 'oh-my-cursor: agents, skills and hooks for the Cursor editor';
  const about = `A plugin for the Cursor editor: ${count('agent')} agents, ${count('skill')} skills and ${count('hook')} hooks that take a request from plan to review. With an example session, step by step.`;
  const picture = `${ADDRESS}assets/oh-my-cursor-social-preview.jpg`;

  const parts: Record<string, string> = {
    head: [
      `<title>${title}</title>`,
      `<meta name="description" content="${about}">`,
      `<link rel="canonical" href="${ADDRESS}">`,
      '<meta property="og:type" content="website">',
      '<meta property="og:site_name" content="oh-my-cursor">',
      `<meta property="og:url" content="${ADDRESS}">`,
      `<meta property="og:title" content="${title}">`,
      `<meta property="og:description" content="${about}">`,
      `<meta property="og:image" content="${picture}">`,
      '<meta property="og:image:width" content="1200">',
      '<meta property="og:image:height" content="630">',
      '<meta property="og:image:alt" content="oh-my-cursor: a working routine for the Cursor editor">',
      '<meta name="twitter:card" content="summary_large_image">',
    ].join('\n'),
    agents: count('agent'),
    skills: count('skill'),
    hooks: count('hook'),
    rules: count('rule'),
    all: String(entries.length),
    session: sessionHtml(steps, entries),
    list: listHtml(entries, steps),
    version: `Version ${version}, ${release(version)}`,
  };

  let stale = 0;
  for (const name of fs.readdirSync(path.join(ROOT, 'site')).filter((file) => file.endsWith('.html'))) {
    const file = path.join(ROOT, 'site', name);
    const old = fs.readFileSync(file, 'utf-8');
    const html = fill(old, parts);
    if (html === old) continue;
    stale++;
    if (check) console.error(`FAIL: site/${name} is out of date`);
    else fs.writeFileSync(file, html);
  }
  if (check && stale) {
    console.error('Run: node --experimental-strip-types scripts/build-site.ts');
    process.exit(1);
  }
  console.log(`ok: site ${check ? 'is up to date' : 'written'} (${entries.length} entries, ${steps.length} steps)`);
}

await main();
