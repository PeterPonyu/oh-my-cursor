// The session: choose a step in the graph, with the two buttons or with the arrow keys.
const session = document.getElementById('session');
const steps = [...session.querySelectorAll('.step')];
const [back, next] = session.querySelectorAll('[data-go]');
const wide = matchMedia('(min-width: 62rem)');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let at = 0;

function show(n, move) {
  at = Math.max(0, Math.min(steps.length - 1, n));
  steps.forEach((step, i) => {
    step.classList.toggle('open', i === at);
    step.classList.toggle('past', i < at);
    step.firstElementChild.setAttribute('aria-expanded', String(i === at));
  });
  session.querySelector('.count').textContent = `Step ${at + 1} of ${steps.length}`;
  back.disabled = at === 0;
  next.disabled = at === steps.length - 1;
  if (move && !wide.matches) steps[at].firstElementChild.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
}

steps.forEach((step, i) => step.firstElementChild.addEventListener('click', (event) => {
  // On a small screen the card above closes: keep the row under the finger.
  const top = () => event.currentTarget.getBoundingClientRect().top;
  const before = top();
  show(i);
  scrollBy({ top: top() - before, behavior: 'instant' });
}));
for (const button of [back, next]) button.addEventListener('click', () => show(at + Number(button.dataset.go), true));
session.addEventListener('keydown', (event) => {
  const go = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: steps.length - 1 }[event.key];
  if (go === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  show(go);
  steps[at].firstElementChild.focus();
});

// The list: filter by typing, "/" goes to the field. On a small screen its five parts start closed.
const field = document.getElementById('filter');
const found = document.querySelector('.found');
const kinds = [...document.querySelectorAll('.kind')].map((part) => ({
  part, entries: [...part.querySelectorAll('.entries li')].map((item) => ({ item, text: `${part.querySelector('h3').textContent} ${item.textContent}`.toLowerCase() })),
}));
const all = kinds.reduce((sum, kind) => sum + kind.entries.length, 0);
function filter() {
  const words = field.value.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const { part, entries } of kinds) {
    let here = 0;
    for (const { item, text } of entries) here += !(item.hidden = !words.every((word) => text.includes(word)));
    part.hidden = !here;
    part.open = words.length > 0 || wide.matches;
    shown += here;
  }
  found.textContent = words.length ? `${shown} of ${all} entries` : `${all} entries`;
  document.querySelector('.nothing').hidden = shown > 0;
}
field.addEventListener('input', filter);
document.querySelector('[data-clear]').addEventListener('click', () => { field.value = ''; filter(); field.focus(); });
addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  event.preventDefault();
  field.focus();
});

// Addresses such as #step-7 and #agent-planner
function follow() {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id && document.getElementById(id);
  if (!target) return;
  const n = steps.indexOf(target);
  if (n >= 0) {
    show(n);
    (wide.matches ? session : target.firstElementChild).scrollIntoView({ block: 'start' });
  } else if (target.closest('.kind')) {
    if (target.closest('[hidden]')) field.value = '';
    filter();
    target.closest('.kind').open = true;
    target.scrollIntoView({ block: 'center' });
  }
}
addEventListener('hashchange', follow);

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const code = button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren(code);
      button.textContent = 'Selected';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1600);
  });
}

show(0);
filter();
follow();
