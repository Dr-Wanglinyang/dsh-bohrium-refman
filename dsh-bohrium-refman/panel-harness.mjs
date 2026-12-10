/**
 * A minimal React runtime for driving `client.js` in Node.
 *
 * Faithful where it matters: `useCallback` memoizes by deps and therefore hands
 * back the FIRST render's closure, exactly as React does. That is the property
 * that makes a panel read stale form values, and it is precisely what a harness
 * which stubs `useCallback` as an identity function can never reproduce. The
 * suite uses this to prove that a button sends what the user has typed rather
 * than what the form held at mount.
 *
 * `h` invokes function components eagerly, unlike React's `createElement`. That
 * is convenient for inspection and stricter than the real thing (no render is
 * deferred), which is why a component that throws takes the harness down too.
 *
 * Not shipped: absent from `package.json` `files`, and only imported by smoke.mjs.
 */

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** Load client.js in a sandbox and return its mounted panel under a stub host. */
export function createPanelHarness(clientUrl, options = {}) {
  const source = readFileSync(clientUrl, 'utf8');

  let captured = null;
  const registrations = [];
  const rpcCalls = [];

  let current = null;
  let effectQueue = [];
  let root = null;

  const makeInst = (type) => ({ type, hooks: [], counts: {}, children: new Map(), idx: 0 });

  const sameDeps = (a, b) => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((value, index) => Object.is(value, b[index]));
  };

  function h(type, props, ...children) {
    if (typeof type === 'function') {
      const parent = current;
      const name = type.name || 'anon';
      const ordinal = (parent.counts[name] = (parent.counts[name] || 0) + 1);
      const key = `${name}:${ordinal}`;
      let inst = parent.children.get(key);
      if (!inst || inst.type !== type) {
        inst = makeInst(type);
        parent.children.set(key, inst);
      }
      const merged = { ...(props || {}) };
      if (children.length === 1) merged.children = children[0];
      else if (children.length > 1) merged.children = children;
      const saved = current;
      current = inst;
      inst.idx = 0;
      inst.counts = {};
      const out = inst.type(merged);
      current = saved;
      return out;
    }
    return { type, props: props || {}, children };
  }

  function useState(init) {
    const inst = current;
    const index = inst.idx++;
    if (inst.hooks[index] === undefined) {
      inst.hooks[index] = { value: typeof init === 'function' ? init() : init };
    }
    const slot = inst.hooks[index];
    return [slot.value, (next) => {
      slot.value = typeof next === 'function' ? next(slot.value) : next;
      rerender();
    }];
  }

  function useRef(value) {
    const inst = current;
    const index = inst.idx++;
    if (inst.hooks[index] === undefined) inst.hooks[index] = { current: value };
    return inst.hooks[index];
  }

  function useCallback(fn, deps) {
    const inst = current;
    const index = inst.idx++;
    const slot = inst.hooks[index];
    const list = deps || [];
    if (!slot || !sameDeps(slot.deps, list)) inst.hooks[index] = { fn, deps: list };
    return inst.hooks[index].fn;
  }

  function useEffect(fn, deps) {
    const inst = current;
    const index = inst.idx++;
    const slot = inst.hooks[index];
    const list = deps || [];
    if (!slot || !sameDeps(slot.deps, list)) {
      inst.hooks[index] = { deps: list, cleanup: slot ? slot.cleanup : undefined };
      effectQueue.push({ inst, index, fn });
    }
  }

  const React = {
    createElement: h,
    useState,
    useRef,
    useCallback,
    useEffect,
    useMemo: (fn) => fn(),
  };

  function flushEffects() {
    const queue = effectQueue;
    effectQueue = [];
    for (const { inst, index, fn } of queue) {
      const cleanup = fn();
      if (typeof cleanup === 'function') inst.hooks[index].cleanup = cleanup;
    }
  }

  function render() {
    effectQueue = [];
    current = root;
    root.idx = 0;
    root.counts = {};
    root.tree = root.type(root.props);
    current = null;
    flushEffects();
  }

  const rerender = () => render();

  function mount(Component, props) {
    root = makeInst(Component);
    root.props = props;
    render();
    return root.tree;
  }

  const neverResolves = () => new Promise(() => {});

  const storage = new Map();
  /* Seed the store from `options.storage`, so a test can mount a panel that has
     already been used — the only way to prove a remembered choice is restored. */
  if (options.storage instanceof Map) {
    for (const [key, value] of options.storage) storage.set(key, String(value));
  } else if (options.storage && typeof options.storage === 'object') {
    for (const [key, value] of Object.entries(options.storage)) storage.set(key, String(value));
  }
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)); },
    removeItem: (key) => { storage.delete(key); },
    clear: () => storage.clear(),
  };

  /**
   * Window-level listeners are kept, not dropped: drag and resize both bind
   * `pointermove` here, so a harness that ignores them can never prove that a
   * gesture actually moves anything.
   */
  const listeners = new Map();

  const sandbox = {
    window: {
      __ModuleLoader__: { load(spec) { captured = spec; } },
      addEventListener(type, fn) {
        const set = listeners.get(type) || new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      localStorage,
      innerWidth: 1200,
      innerHeight: 900,
    },
    document: {
      querySelector: () => null,
      createElement: () => ({ dataset: {}, textContent: '', parentNode: null }),
      head: { appendChild() {} },
      addEventListener() {}, removeEventListener() {},
    },
    console, setTimeout, clearTimeout, setImmediate,
    Promise, Object, Array, JSON, String, Number, Boolean, Math, Date, RegExp, Error, Map, Set,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'client.js' });

  const instance = captured.factory((name) => {
    if (name === 'react') return React;
    if (name === 'react-dom') return { createPortal: (node) => node };
    throw new Error(`client.js required an unexpected module: ${name}`);
  });

  const dictionaries = { en: null, zh: null };

  /**
   * Read-only endpoints resolve immediately so each module reaches its real
   * body; action endpoints hang forever, so what a click sends stays available
   * for inspection rather than being replaced by a response. An entry may be a
   * function of the payload, which is how a name-addressed endpoint (`collection`)
   * can answer per name.
   */
  const AUTO = {
    ping: {},
    collections: { collections: [
      { name: 'demo', slug: 'demo', count: 3, updatedAt: '2026-11-12T09:00:00.000Z' },
      { name: 'checked-list', slug: 'checked-list', count: 12, updatedAt: '2026-11-13T01:36:00.000Z' },
    ] },
    /* One saved collection, with the shape the host really returns: a brief
       author, a title, a container, a year, and — for one entry — a DOI. */
    collection: (payload) => {
      const name = payload && payload.name;
      if (name !== 'checked-list') {
        return { name: name || 'demo', updatedAt: '2026-11-12T09:00:00.000Z', count: 1, records: [
          { id: 'csl:demo-1', title: 'A demonstration record', author: 'Doe J', container: 'Journal of Examples', year: '2020', doi: '' },
        ] };
      }
      return {
        name: 'checked-list',
        updatedAt: '2026-11-13T01:36:00.000Z',
        count: 2,
        records: [
          { id: 'doi:10.1038/nature12373', title: 'Nanometre-scale thermometry in a living cell', author: 'Kucsko G et al.', container: 'Nature', year: '2013', doi: '10.1038/nature12373' },
          { id: 'csl:vaswani-2017', title: 'Attention is all you need', author: 'Vaswani A', container: 'Advances in Neural Information Processing Systems', year: '2017', doi: '' },
        ],
      };
    },
    /* A checked list with one DOI-bearing entry, so the per-entry re-check
       control is on screen — an entry without a DOI cannot be re-checked. */
    check: {
      count: 2,
      summary: { total: 2, verified: 1, matched: 0, deadDoi: 1, unmatched: 0, checked: 1, skipped: 0 },
      outcomes: [
        { index: 1, id: 'doi:10.1038/nature12373', status: 'verified', DOI: '10.1038/nature12373', title: 'Nanometre-scale thermometry in a living cell' },
        { index: 2, id: 'doi:10.9999/nonexistent-xyz-000', status: 'dead-doi', DOI: '10.9999/nonexistent-xyz-000', title: 'A study that does not exist', note: 'this DOI resolved nowhere' },
      ],
    },
    /* The auto-detect endpoint: a whole document in, a located list out. */
    detect: {
      detected: true,
      referenceText: '1. Kucsko, G., Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58. https://doi.org/10.1038/nature12373\n2. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.',
      parsed: 2,
      deduped: 0,
      count: 2,
      records: [
        { id: 'doi:10.1038/nature12373', title: 'Nanometre-scale thermometry in a living cell', author: 'Kucsko G', container: 'Nature', year: '2013', doi: '10.1038/nature12373' },
        { id: 'csl:vaswani-2017', title: 'Attention is all you need', author: 'Vaswani A', container: 'Advances in Neural Information Processing Systems', year: '2017', doi: '' },
      ],
    },
    /* The format module's result: a rendered list plus per-entry rows, so the
       selectable-entry citation can be exercised against the real entry numbers. */
    format: {
      style: 'vancouver',
      styleTitle: 'Vancouver',
      kind: 'numeric',
      count: 2,
      bibliography: '1. Kucsko G et al. Nanometre-scale thermometry in a living cell. Nature. 2013. doi:10.1038/nature12373\n2. Vaswani A. Attention is all you need. Advances in Neural Information Processing Systems. 2017.',
      entries: [
        { index: 1, text: 'Kucsko G et al. Nanometre-scale thermometry in a living cell. Nature. 2013. doi:10.1038/nature12373', title: 'Nanometre-scale thermometry in a living cell' },
        { index: 2, text: 'Vaswani A. Attention is all you need. Advances in Neural Information Processing Systems. 2017.', title: 'Attention is all you need' },
      ],
      records: [
        { id: 'doi:10.1038/nature12373', title: 'Nanometre-scale thermometry in a living cell', author: 'Kucsko G', container: 'Nature', year: '2013', doi: '10.1038/nature12373' },
        { id: 'csl:vaswani-2017', title: 'Attention is all you need', author: 'Vaswani A', container: 'Advances in Neural Information Processing Systems', year: '2017', doi: '' },
      ],
      inlineCitation: '[1, 2]',
    },
    /* The subset-citation endpoint: cite exactly the indices the user ticked. */
    citation: (payload) => {
      const indices = (Array.isArray(payload && payload.indices) ? payload.indices : []).map(Number);
      return { style: 'vancouver', kind: 'numeric', indices, count: indices.length, inlineCitation: `[${indices.join(', ')}]` };
    },
    styles: {
      styles: [{ id: 'apa', title: 'APA 7th edition' }, { id: 'vancouver', title: 'Vancouver' }],
      catalog: [
        { source: 'builtin', id: 'apa', title: 'APA 7th edition', slug: '' },
        { source: 'builtin', id: 'vancouver', title: 'Vancouver', slug: '' },
        { source: 'csl', id: '', title: 'Nature', slug: 'nature', score: 1 },
        { source: 'ens', id: 'ens:Nature', title: 'Nature (EndNote)', slug: 'nature', score: 1, matchedBy: 'CSL "Nature" (style name)' },
        { source: 'ens', id: 'ens:Untitled Style', title: 'Untitled Style', slug: '', score: 0, note: 'no CSL counterpart' },
      ],
      total: 5,
      ensCount: 2,
      index: { source: 'cache', count: 5 },
    },
    zoteroStatus: {
      running: true,
      available: true,
      base: 'http://127.0.0.1:23119/api/users/0',
      version: '10.0.8',
      items: 2,
      canRead: true,
      canWrite: false,
      authorized: false,
      remembered: false,
    },
    zoteroCollections: { collections: [] },
    zoteroRead: {
      records: [
        { id: 'zotero:ABCD1234', title: 'Nanometre-scale thermometry in a living cell', author: 'Kucsko G', container: 'Nature', year: '2013', doi: '10.1038/nature12373', type: 'article-journal' },
        { id: 'zotero:EFGH5678', title: 'Attention is all you need', author: 'Vaswani A', container: 'NeurIPS', year: '2017', doi: '', type: 'paper-conference' },
      ],
      total: 2,
      returned: 2,
      skipped: 0,
      scope: 'whole library',
      saved: { collection: 'zotero-import', added: 2 },
    },
    endnoteRead: {
      records: [
        { id: 'endnote:Lib:1', title: 'A study on salt tolerance', author: 'Wang L', container: 'Plant Science', year: '2021', doi: '10.1016/j.plantsci.2021.110095', type: 'article-journal' },
      ],
      total: 1,
      returned: 1,
      skipped: 0,
      library: 'Lib',
      saved: { collection: 'endnote-import', added: 1 },
    },
    endnoteLibraries: { libraries: [{ name: 'Lib', file: 'C:\\Lib.enl', records: 1, readable: true, withDoi: 1 }] },
    syncStatus: {
      direction: 'read-only',
      note: '',
      zotero: { running: true, available: true, writable: false, authorized: false },
      endnote: { libraries: 1, readable: 1, records: 1, withDoi: 1, lockedFallback: 0, remedy: '' },
      local: { collections: 1, exports: 0, dataDir: 'C:\\data' },
    },
    /* The folder picker browses drives, then subdirectories, then selects. */
    listDirectory: (payload) => {
      const p = (payload && payload.path) || '';
      if (p === '') return { path: '', parent: '', roots: true, dirs: [{ name: 'C:\\', path: 'C:\\', modified: '' }] };
      if (p === 'C:\\') return { path: 'C:\\', parent: '', roots: false, dirs: [{ name: 'Chosen', path: 'C:\\Chosen', modified: '2026-12-09T07:00:00.000Z' }] };
      if (p === 'C:\\Chosen') return { path: 'C:\\Chosen', parent: 'C:\\', roots: false, dirs: [{ name: 'Refman', path: 'C:\\Chosen\\Refman', modified: '2026-12-09T07:00:00.000Z' }] };
      return { path: p, parent: 'C:\\', roots: false, dirs: [] };
    },
    homeDirectories: () => ({
      home: 'C:\\Users\\test',
      locations: [
        { key: 'desktop', path: 'C:\\Users\\test\\Desktop' },
        { key: 'documents', path: 'C:\\Users\\test\\Documents' },
        { key: 'downloads', path: 'C:\\Users\\test\\Downloads' },
      ],
    }),
  };

  const connection = {
    rpc: {
      call(_channel, method, payload) {
        rpcCalls.push({ method, payload });
        if (typeof options.transport === 'function') return options.transport(method, payload);
        if (Object.prototype.hasOwnProperty.call(AUTO, method)) {
          const entry = AUTO[method];
          const value = typeof entry === 'function' ? entry(payload) : entry;
          return Promise.resolve({ ok: true, value });
        }
        return neverResolves();
      },
    },
  };

  const theme = {
    getTheme: () => ({ active: { id: options.theme || 'dark', colorScheme: options.theme === 'light' ? 'light' : 'dark' } }),
  };

  const hostListeners = (options.listeners instanceof Map) ? options.listeners : new Map();

  const ctx = {
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {}; },
    locale: {
      register(_namespace, table) {
        dictionaries.en = table.en;
        dictionaries.zh = table.zh;
        return () => {};
      },
      bind: () => (key) => (dictionaries.en[key] !== undefined ? dictionaries.en[key] : key),
      getLocale: () => 'en',
    },
    slots: {
      inject(_slot, factory) { factory(); return () => {}; },
      register(registration, component) { registrations.push({ registration, component }); return () => {}; },
    },
    get: (name) => {
      if (name === 'connection') return connection;
      if (name === 'uiWorkspace') return options.workspace;
      if (name === 'theme') return theme;
      return undefined;
    },
    /* `theme/change` is the one event the panel subscribes to. Records every
       handler so a test can emit a scheme change the way the host would. */
    on(name, handler) {
      const list = hostListeners.get(name) || [];
      list.push(handler);
      hostListeners.set(name, list);
      return () => {
        const next = (hostListeners.get(name) || []).filter((entry) => entry !== handler);
        hostListeners.set(name, next);
      };
    },
  };

  /** Emit a host event to whatever the panel registered for it. */
  const emit = (name, payload) => {
    for (const handler of hostListeners.get(name) || []) handler(payload);
  };

  instance.apply(ctx);

  const t = (key) => (dictionaries.en[key] !== undefined ? dictionaries.en[key] : key);

  const registrationsFor = (slot, key) => registrations.filter((entry) => entry.registration.name === slot
    && (entry.registration.id || entry.registration.key) === key);

  /** Every node in a rendered tree, depth-first. */
  function collect(node, predicate, out) {
    const found = out || [];
    if (node === null || node === undefined || typeof node === 'string') return found;
    if (Array.isArray(node)) { node.forEach((child) => collect(child, predicate, found)); return found; }
    if (typeof node !== 'object') return found;
    if (node.type !== undefined && predicate(node)) found.push(node);
    if (node.children !== undefined) collect(node.children, predicate, found);
    return found;
  }

  /** All visible text under a node, depth-first, including object children. */
  const textOf = (node) => {
    if (node === null || node === undefined) return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (typeof node !== 'object') return '';
    let out = '';
    if (typeof node.props?.text === 'string') out += node.props.text;
    if (node.children !== undefined) out += textOf(node.children);
    return out;
  };

  return {
    instance,
    ctx,
    t,
    dictionaries,
    registrations,
    registrationsFor,
    rpcCalls,
    storage,
    mount,
    collect,
    textOf,
    /** Fire a window-level event, as a real pointer gesture would. */
    fire(type, event) {
      const set = listeners.get(type);
      if (!set || set.size === 0) return false;
      for (const fn of [...set]) fn(event || {});
      return true;
    },
    panelComponent: () => registrationsFor('main', 'bohrium-refman')[0]?.component,
    /** Emit a host event, e.g. `theme/change` with a snapshot. */
    emit,
    sidebarComponent: () => registrationsFor('sidebar.panellist', 'bohrium-refman')[0]?.component,
    sidebarRegistration: () => registrationsFor('sidebar.panellist', 'bohrium-refman')[0]?.registration,
    route: () => ({
      tree: () => root.tree,
      button: (label) => collect(root.tree, (node) => node.type === 'button' && textOf(node.children).includes(label))[0],
      byType: (type, props) => collect(root.tree, (node) => node.type === type
        && (!props || Object.entries(props).every(([key, value]) => node.props[key] === value))),
      /** Click a button by its visible label. */
      click(label) {
        const button = collect(root.tree, (node) => node.type === 'button' && textOf(node.children).includes(label))[0];
        if (!button) throw new Error(`no button labelled "${label}"`);
        button.props.onClick();
      },
      /** Set a controlled input/textarea/select by node. */
      type(node, value) { node.props.onChange({ target: { value } }); },
    }),
  };
}

/** Let queued promise callbacks and effects settle before asserting. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
