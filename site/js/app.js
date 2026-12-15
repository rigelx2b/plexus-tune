// Page wiring: reads the form, runs recommend(), and draws the results. Recomputes on every change.
import { TEXT, makeT } from './i18n.js';
import { DEFAULT_INPUT, SERVERS, VERSIONS, mergeProperties, propertiesSnippet, recommend } from './tune.js';

const KEY = { theme: 'plexus-tune.theme', lang: 'plexus-tune.lang', form: 'plexus-tune.form' };
const root = document.documentElement;
const $ = (s) => document.querySelector(s);
const form = $('#form');
let t = makeT('ko');
let result = null;
let merged = null;

const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const c of children) if (c != null) n.append(c);
  return n;
};

/* ---------- Form ---------- */

function readForm() {
  const data = {};
  for (const n of form.elements) {
    if (!n.name) continue;
    data[n.name] = n.type === 'checkbox' ? n.checked : n.value;
  }
  return data;
}

function writeForm(data) {
  for (const n of form.elements) {
    if (!n.name || !(n.name in data)) continue;
    if (n.type === 'checkbox') n.checked = Boolean(data[n.name]);
    else n.value = data[n.name];
  }
}

function loadSaved() {
  try {
    return { ...DEFAULT_INPUT, ...JSON.parse(localStorage.getItem(KEY.form) || '{}') };
  } catch {
    return { ...DEFAULT_INPUT };
  }
}

function save(data) {
  try {
    localStorage.setItem(KEY.form, JSON.stringify(data));
  } catch {}
}

/* ---------- Rendering ---------- */

function stat(label, value) {
  return el('div', {}, el('dt', { text: label }), el('dd', { text: value }));
}

function noteItem(n) {
  return el('li', { class: n.level, text: t(n.key, n.params) });
}

function copyButton(getText) {
  const b = el('button', { type: 'button', class: 'btn small', text: t('copy') });
  b.addEventListener('click', () => copy(getText(), b));
  return b;
}

function downloadButton(name, getText) {
  const b = el('button', { type: 'button', class: 'btn small ghost', text: `${t('download')} ${name}` });
  b.addEventListener('click', () => download(name, getText()));
  return b;
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = el('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  const before = button.textContent;
  button.textContent = t('copied');
  setTimeout(() => (button.textContent = before), 1400);
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render() {
  const data = readForm();
  result = recommend(data);
  const { input, memory, flags, properties, files, notes, java } = result;
  save({ ...data, mods: data.mods === '' ? 0 : data.mods });

  const server = SERVERS[input.server];
  $('#mods-field').hidden = !server.modded;
  $('#jar-field').hidden = Boolean(server.jvmArgsFile);
  $('#jar-hint').textContent = server.jar ? t('fJarHint', { jar: server.jar }) : '';
  form.elements.jar.placeholder = server.jar || '';
  form.elements.compactHeaders.disabled = java < 25;

  // Memory
  const gb = (n) => t('gb', { n });
  $('#stats').replaceChildren(
    stat(t('statHeap'), gb(memory.heap)),
    stat(t('statNeed'), gb(memory.need)),
    stat(t('statTotal'), gb(memory.total)),
    stat(t('statJava'), t('javaN', { n: java })),
  );
  $('#s-mem').dataset.status = memory.status;
  $('#xms').textContent = t('xmsLine', { initial: memory.initial, heap: memory.heap });
  $('#mem-explain').textContent = `${t(server.modded ? 'memExplain' : 'memExplainVanilla', {
    base: server.base,
    mods: input.mods,
    players: input.players,
    available: Math.max(0, memory.available),
  })} ${t('memExplainNote')}`;
  const memNotes = notes.filter((n) => ['nTooSmall', 'nTight', 'nLimited'].includes(n.key));
  $('#mem-notes').replaceChildren(...memNotes.map(noteItem));

  // Flags
  const line = flags.map((f) => f.flag).join(' ');
  $('#flags-line').textContent = line;
  $('#files').replaceChildren(
    ...files.map((f) =>
      el(
        'details',
        { class: 'file', ...(f === files[0] ? { open: '' } : {}) },
        el(
          'summary',
          {},
          el('code', { text: f.name }),
          el('span', { class: 'kind', text: f.kind === 'windows' ? 'Windows' : f.kind === 'linux' ? 'Linux · macOS' : 'Forge · NeoForge' }),
        ),
        el('pre', { class: 'code', text: f.text }),
        el('div', { class: 'row gap' }, copyButton(() => f.text), downloadButton(f.name, () => f.text)),
      ),
    ),
  );
  const seen = new Map();
  for (const f of flags) {
    if (!seen.has(f.why)) seen.set(f.why, []);
    seen.get(f.why).push(f.flag);
  }
  $('#why').replaceChildren(
    ...[...seen].map(([why, list]) =>
      el('li', {}, el('div', { class: 'flagnames' }, ...list.map((x) => el('code', { text: x }))), el('p', { text: t(why) })),
    ),
  );

  // server.properties
  $('#prop-rows').replaceChildren(
    ...properties.map((p) => {
      const changed = p.value !== p.default;
      return el(
        'tr',
        { class: changed ? 'changed' : '' },
        el('td', {}, el('code', { text: p.key })),
        el('td', {}, el('b', { text: p.value }), changed ? el('span', { class: 'badge', text: t('changed') }) : null),
        el('td', { class: 'muted', text: p.default ?? '' }),
        el('td', { class: 'why', text: t(p.why, p.params) }),
      );
    }),
  );
  renderMerge();

  // Notes
  $('#notes').replaceChildren(...notes.filter((n) => !memNotes.includes(n)).map(noteItem));
}

function renderMerge() {
  const text = $('#paste').value;
  if (!text.trim() || !result) {
    $('#merge-out').hidden = true;
    merged = null;
    return;
  }
  merged = mergeProperties(text, result.properties);
  $('#merge-out').hidden = false;
  $('#merge-msg').textContent = merged.changes.length ? t('mergeResult', { count: merged.changes.length }) : t('mergeNone');
  $('#merge-changes').replaceChildren(
    ...merged.changes.map((c) =>
      el(
        'li',
        {},
        el('code', { text: c.key }),
        ' ',
        c.from === null ? el('span', { class: 'muted', text: t('mergeAdded') }) : el('s', { text: c.from }),
        ' → ',
        el('b', { text: c.to }),
      ),
    ),
  );
  $('#dl-merged').disabled = !merged.changes.length;
}

/* ---------- Language and theme ---------- */

function applyLang(lang) {
  t = makeT(lang);
  root.lang = lang;
  for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  for (const n of document.querySelectorAll('[data-i18n-placeholder]')) n.placeholder = t(n.dataset.i18nPlaceholder);
  $('#lang-toggle').lang = lang === 'ko' ? 'en' : 'ko';
  document.title = TEXT[lang].pageTitle;
  applyThemeLabel();
  render();
}

function applyThemeLabel() {
  const dark = root.dataset.theme === 'dark';
  $('#theme-toggle').setAttribute('aria-label', dark ? t('themeLight') : t('themeDark'));
  $('#theme-toggle').title = dark ? t('themeLight') : t('themeDark');
}

/* ---------- Start ---------- */

function start() {
  $('#version').replaceChildren(...VERSIONS.map((v) => el('option', { value: v.id, text: v.label })));
  writeForm(loadSaved());
  form.addEventListener('input', render);
  form.addEventListener('change', render);
  form.addEventListener('submit', (e) => e.preventDefault());

  $('#lang-toggle').addEventListener('click', () => {
    const next = root.lang === 'ko' ? 'en' : 'ko';
    try {
      localStorage.setItem(KEY.lang, next);
    } catch {}
    applyLang(next);
  });
  $('#theme-toggle').addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try {
      localStorage.setItem(KEY.theme, next);
    } catch {}
    applyThemeLabel();
  });

  $('#copy-flags').addEventListener('click', (e) => copy(result.flags.map((f) => f.flag).join(' '), e.currentTarget));
  $('#copy-props').addEventListener('click', (e) => copy(propertiesSnippet(result.properties), e.currentTarget));
  $('#dl-props').addEventListener('click', () => download('server.properties', propertiesSnippet(result.properties)));
  $('#paste').addEventListener('input', renderMerge);
  $('#paste-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $('#paste').value = await file.text();
    renderMerge();
  });
  $('#dl-merged').addEventListener('click', () => merged && download('server.properties', merged.text));

  applyLang(root.lang === 'en' ? 'en' : 'ko');
}

start();
