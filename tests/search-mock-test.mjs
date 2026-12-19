import { activate, deactivate } from '../index.js';

const registrations = { filter: null, sort: null, slot: null };
let projectState = { root: { id: 'root' }, opening: false };
const photos = [{ id: 'a', relPath: 'one.jpg' }, { id: 'b', relPath: 'two.jpg' }];
const ui = {
  sortField: 'dateImported',
  sortDirection: 'desc',
  setSort(field, direction) { this.sortField = field; this.sortDirection = direction; }
};
let hookCursor = 0;
const hooks = [];
const calls = [];
const react = {
  createElement(type, props, ...children) { return { type, props: props || {}, children }; },
  useState(initial) {
    const i = hookCursor++;
    if (!(i in hooks)) hooks[i] = initial;
    return [hooks[i], (next) => { hooks[i] = typeof next === 'function' ? next(hooks[i]) : next; }];
  },
  useCallback(fn) { hookCursor++; return fn; },
  useEffect(fn) { hookCursor++; fn(); }
};
const projectStore = Object.assign((selector) => selector(projectState), { getState: () => projectState });
const api = {
  react,
  registerGridFilter(c) { registrations.filter = c; },
  registerLibrarySort(c) { registrations.sort = c; },
  registerSlot(c) { registrations.slot = c; },
  project: { pathOf: () => '/project' },
  stores: {
    useProjectStore: projectStore,
    useCatalogStore: { getState: () => ({ photos, loading: false }) },
    useUIStore: { getState: () => ui }
  },
  commands: {
    async run(name, options) {
      if (name !== 'rclip-bridge-search' || options.photos.length !== 0) throw new Error('Bad Bridge call');
      const words = options.words;
      if (words.length !== 3 || words[1] !== '--top') throw new Error('Result count was not forwarded with --top N');
      const count = Number(words[2]);
      if (!Number.isInteger(count) || count < 1 || count > 99) throw new Error(`Invalid forwarded result count: ${words[2]}`);
      calls.push({ query: words[0], count });
      return { result: {
        projectPath: '/project',
        matches: [
          { score: 0.27, filepath: '/project/two.jpg' },
          { score: 0.25, filepath: '/project/one.jpg' }
        ]
      }, saved: [] };
    }
  }
};

activate(api);
if (!registrations.slot || !registrations.filter || !registrations.sort) throw new Error('Contributions missing');

function render() {
  hookCursor = 0;
  const slotNode = registrations.slot.component();
  return slotNode.type(slotNode.props);
}
function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}
function controls(tree) {
  const inputs = [];
  const buttons = [];
  walk(tree, (node) => {
    if (node.type === 'input') inputs.push(node);
    if (node.type === 'button') buttons.push(node);
  });
  return { inputs, buttons };
}
async function submitCount(count) {
  let tree = render();
  let found = controls(tree);
  if (found.inputs.length !== 2) throw new Error(`Expected query and result-count inputs, found ${found.inputs.length}`);
  found.inputs[0].props.onChange({ target: { value: 'sample photo search' } });
  found.inputs[1].props.onChange({ target: { value: String(count) } });
  tree = render();
  found = controls(tree);
  const button = found.buttons.find((b) => b.children?.[0] === 'Search Library');
  if (!button || button.props.disabled) throw new Error(`Search should be enabled for result count ${count}`);
  await button.props.onClick();
  if (calls.at(-1)?.count !== count) throw new Error(`Expected Bridge count ${count}, got ${calls.at(-1)?.count}`);
  if (ui.sortField !== 'osp.rclip-search.relevance') throw new Error('Relevance sort was not selected');
  if (registrations.sort.compare(photos[1], photos[0]) >= 0) throw new Error('RClip rank order was not preserved');
  tree = render();
  found = controls(tree);
  const clear = found.buttons.find((b) => b.children?.[0] === 'Clear search');
  if (!clear) throw new Error('Clear search button was not shown');
  clear.props.onClick();
  if (ui.sortField !== 'dateImported' || ui.sortDirection !== 'desc') throw new Error('Original sort was not restored');
  if (registrations.filter.test(photos[0]) !== true) throw new Error('Cleared filter should pass all photos');
}

// The Search UI forwards several user-entered counts exactly to the Bridge.
await submitCount(20);
await submitCount(1);
await submitCount(99);

// Input sanitising: only digits, no more than two characters; 0 is invalid.
let tree = render();
let found = controls(tree);
found.inputs[1].props.onChange({ target: { value: 'x8' } });
tree = render();
found = controls(tree);
if (found.inputs[1].props.value !== '8') throw new Error('Non-digit input was not removed');
found.inputs[1].props.onChange({ target: { value: '123' } });
tree = render();
found = controls(tree);
if (found.inputs[1].props.value !== '12') throw new Error('Result count was not capped at two digits');
found.inputs[1].props.onChange({ target: { value: '0' } });
tree = render();
found = controls(tree);
const disabledSearch = found.buttons.find((b) => b.children?.[0] === 'Search Library');
if (!disabledSearch?.props.disabled) throw new Error('Zero should prevent a search');

// Simulate Developer Tools → Rescan while a search is still active.
tree = render();
found = controls(tree);
found.inputs[0].props.onChange({ target: { value: 'active search during rescan' } });
found.inputs[1].props.onChange({ target: { value: '10' } });
tree = render();
found = controls(tree);
const searchAgain = found.buttons.find((b) => b.children?.[0] === 'Search Library');
await searchAgain.props.onClick();
if (ui.sortField !== 'osp.rclip-search.relevance') throw new Error('Precondition failed: search sort was not active before deactivation');
deactivate();
if (ui.sortField !== 'dateImported' || ui.sortDirection !== 'desc') {
  throw new Error('Disabling/reloading Search did not restore the original Library sort.');
}

console.log('PASS: Search forwards limits 1/20/99; sanitises input; preserves RClip order; restores the previous sort on clear and on extension deactivation.');
