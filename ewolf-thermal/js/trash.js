// trash.js — segurar para excluir, multisseleção e lixeira
const picked = new Map(); // "store:id" -> card
let bar = null, trashFrom = 'plates', trashTab = 'plates';
const TRASH_TABS = [['results', 'Análises'], ['plates', 'Placas'], ['components', 'Componentes']];

const usedIds = (plate) => new Set((plate.grid || []).filter((v) => v !== null && v !== 'IRRELEVANT'));

function el(tag, className, text, onClick) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  if (onClick) e.onclick = onClick;
  return e;
}

// Botão que enche enquanto é segurado; só age quando completa
function holdButton(label, action) {
  const b = el('button', 'btn hold-btn');
  const fill = el('span', 'hold-fill');
  b.append(fill, el('span', 'hold-label', label));
  let timer = null;
  const stop = () => { clearTimeout(timer); fill.style.transition = 'width .15s'; fill.style.width = '0'; };
  b.onpointerdown = () => {
    fill.style.transition = 'width 1.2s linear'; fill.style.width = '100%';
    timer = setTimeout(action, 1200);
  };
  b.onpointerup = b.onpointerleave = b.onpointercancel = stop;
  b.oncontextmenu = (e) => e.preventDefault();
  return b;
}

function confirmHold(title, body, label, action) {
  const back = el('div', 'modal-backdrop active');
  const sheet = el('div', 'modal-sheet');
  const close = () => { back.classList.remove('active'); setTimeout(() => back.remove(), 280); };
  sheet.append(el('p', 'modal-sheet__title', title), el('p', 'modal-sheet__body', body),
    holdButton(label, async () => { close(); await action(); }),
    el('button', 'btn btn--ghost hold-cancel', 'Cancelar', close));
  back.append(sheet);
  back.onclick = (e) => { if (e.target === back) close(); };
  document.body.append(back);
}

// ---- Multisseleção ----
function selectable(card, store, id) {
  const key = `${store}:${id}`;
  let timer = null, start = null, swallow = false;
  const cancel = () => clearTimeout(timer);
  card.classList.add('selectable');
  card.addEventListener('pointerdown', (e) => {
    swallow = false;
    if (picked.size) return;
    start = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => { swallow = true; toggle(key, card); }, 500);
  });
  card.addEventListener('pointermove', (e) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((n) => card.addEventListener(n, cancel));
  card.addEventListener('contextmenu', (e) => e.preventDefault());
  // fase de captura: em modo de seleção, o toque só marca/desmarca
  card.addEventListener('click', (e) => {
    if (!swallow && !picked.size) return;
    e.stopPropagation();
    if (!swallow) toggle(key, card);
    swallow = false;
  }, true);
}

function toggle(key, card) {
  if (picked.has(key)) picked.delete(key); else picked.set(key, card);
  card.classList.toggle('selected', picked.has(key));
  renderBar();
}

function clearSelection() {
  picked.forEach((card) => card.classList.remove('selected'));
  picked.clear();
  renderBar();
}

function selection() {
  return [...picked.keys()].map((k) => { const [store, id] = k.split(':'); return { store, id: Number(id) }; });
}

function renderBar() {
  if (!bar) { bar = el('div', 'select-bar'); document.body.append(bar); }
  bar.hidden = !picked.size;
  if (!picked.size) return;
  bar.textContent = '';
  bar.append(el('button', 'tool-btn', '✕', clearSelection), el('strong', '', `${picked.size} selecionado(s)`));
  if (state.currentView === 'trash') {
    bar.append(el('button', 'tool-btn', 'Restaurar', async () => { await restoreItems(selection()); await reloadAll(); }),
      el('button', 'tool-btn danger', 'Excluir de vez', () => {
        const items = selection();
        confirmHold('Excluir permanentemente', `${items.length} item(ns) serão apagados e não poderão ser recuperados.`,
          'Segure para apagar de vez', async () => { await purgeItems(items); await reloadAll(); });
      }));
  } else {
    bar.append(el('button', 'tool-btn danger', 'Excluir', askTrash));
  }
}

// ---- Regras da lixeira ----
// Placas que ficariam sem nenhum componente ativo vão junto
async function orphanPlates(componentIds) {
  const active = new Set((await DB.getAllComponents()).map((c) => c.id).filter((id) => !componentIds.includes(id)));
  return (await DB.getAllPlates()).filter((p) => {
    const ids = [...usedIds(p)];
    return ids.some((id) => componentIds.includes(id)) && !ids.some((id) => active.has(id));
  });
}

async function askTrash() {
  const items = selection();
  const orphans = await orphanPlates(items.filter((i) => i.store === 'components').map((i) => i.id));
  const extra = orphans.length ? ` A(s) placa(s) ${orphans.map((p) => `"${p.name}"`).join(', ')} ficariam sem componentes e vão junto.` : '';
  confirmHold('Mover para a lixeira', `${items.length} item(ns) vão para a lixeira.${extra}`, 'Segure para excluir', async () => {
    const now = Date.now();
    for (const p of orphans) await DB.patch('plates', p.id, { deletedAt: now, auto: true });
    for (const i of items) await DB.patch(i.store, i.id, { deletedAt: now });
    await reloadAll();
  });
}

async function restoreItems(items) {
  for (const i of items) await DB.patch(i.store, i.id, { deletedAt: null, auto: false });
  // placas que tinham ido junto voltam quando um componente delas volta
  const active = new Set((await DB.getAllComponents()).map((c) => c.id));
  for (const p of await DB.getTrash('plates')) {
    if (p.auto && [...usedIds(p)].some((id) => active.has(id))) await DB.patch('plates', p.id, { deletedAt: null, auto: false });
  }
}

async function purgeItems(items) {
  for (const i of items) {
    if (i.store === 'components') await DB.replaceComponentUsageWithIrrelevant(i.id);
    await DB.remove(i.store, i.id);
  }
  for (const p of await DB.getTrash('plates')) if (p.auto && !usedIds(p).size) await DB.remove('plates', p.id);
}

// ---- Telas ----
async function renderTrash() {
  const list = document.getElementById('trash-list');
  document.querySelectorAll('[data-trash-tab]').forEach((b) => b.classList.toggle('active', b.dataset.trashTab === trashTab));
  const tab = trashTab;
  const items = await DB.getTrash(tab);
  if (tab !== trashTab) return;
  list.textContent = items.length ? '' : 'Nada por aqui.';
  items.sort((a, b) => b.deletedAt - a.deletedAt).forEach((item) => {
    const card = el('div', 'card');
    card.append(el('div', 'card-title', item.name || item.plateName),
      el('div', 'card-sub', `Excluído em ${formatTimestamp(new Date(item.deletedAt))}`));
    selectable(card, tab, item.id);
    list.append(card);
  });
}

async function reloadAll() {
  clearSelection();
  await refreshComponents();
  await refreshPlates();
  await refreshHome();
  await refreshHistory();
  await renderTrash();
  updateAllTimestamps();
}

document.addEventListener('DOMContentLoaded', () => {
  document.head.append(el('style', '', `
    .selectable{user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:pointer}
    .card.selected{background:var(--brand-glow);border-color:var(--brand)}
    .title-row{display:flex;justify-content:space-between;align-items:center;gap:12px}
    .select-bar{position:fixed;left:8px;right:8px;bottom:calc(var(--nav-height) + env(safe-area-inset-bottom,0px) + 8px);z-index:25;display:flex;gap:8px;align-items:center;justify-content:space-between;background:var(--white);border:1.5px solid var(--gray);border-radius:16px;padding:8px;font-size:var(--fs-sm)}
    .select-bar[hidden]{display:none}
    .tool-btn.danger{background:var(--danger);border-color:var(--danger);color:#fff}
    .hold-btn{position:relative;overflow:hidden;background:var(--danger-bg);border:2px solid var(--danger);color:var(--black);touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
    .hold-fill{position:absolute;left:0;top:0;bottom:0;width:0;background:var(--danger);opacity:.6}
    .hold-label{position:relative}
    .hold-cancel{margin-top:10px}`));

  const view = el('section', 'view');
  view.id = 'view-trash';
  const list = el('div', 'scroll-fill');
  list.id = 'trash-list';
  const tabs = el('div', 'title-row');
  TRASH_TABS.forEach(([store, label]) => {
    const tab = el('button', 'tool-btn', label, () => { trashTab = store; clearSelection(); renderTrash(); });
    tab.dataset.trashTab = store;
    tab.style.flex = '1';
    tabs.append(tab);
  });
  view.append(el('button', 'btn btn--ghost btn--small', '‹ Voltar', () => goToView(trashFrom)),
    el('h1', 'view-title', 'Lixeira'), el('p', 'updated-at', 'Segure um item para restaurar ou apagar de vez.'), tabs, list);
  document.getElementById('main').append(view);

  ['plates', 'components', 'history'].forEach((name) => {
    const title = document.querySelector(`#view-${name} .view-title`);
    const row = el('div', 'title-row');
    title.before(row);
    row.append(title, el('button', 'btn btn--ghost btn--small', '🗑 Lixeira', async () => {
      trashFrom = name;
      trashTab = name === 'history' ? 'results' : name;
      await renderTrash();
      goToView('trash');
    }));
  });
});
