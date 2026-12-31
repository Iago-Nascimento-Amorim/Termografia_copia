// motion.js — comportamento de app: voltar do celular, gestos e rolagem
(() => {
const TABS = ['home', 'plates', 'components'];
const main = document.getElementById('main');
const expand = document.getElementById('canvas-expand');
const scrolls = {};
let stack = ['home'], depth = 0, ignorePop = false;

const openModal = () => [...document.querySelectorAll('.modal-backdrop.active')].pop();
const busy = () => openModal() || !expand.hidden || picked.size;
const plateName = () => document.getElementById('plate-name').value;

// ---- Rascunho da placa: continua aberto até concluir ou descartar ----
state.draft = null;
const dirty = () => !!state.draft && (state.undoStack.length > 0
  || plateName() !== state.draft.name || state.bg !== state.draft.bg);

function discard() {
  const d = state.draft;
  state.draft = null;
  if (!d?.savedId) return;
  // "Sair sem salvar" também desfaz o que foi salvo automaticamente
  (d.original ? DB.updatePlate(d.original) : DB.remove('plates', d.savedId)).then(refreshPlates);
}

function leaveEditor() {
  if (dirty() && !confirm('Sair sem salvar a placa?')) return false;
  discard();
  return true;
}

// Saiu do app ou fechou a janela: salva como se tivesse concluído
function autoSave() {
  const d = state.draft;
  if (!d || !(dirty() || d.savedId) || !componentesUsadosNaGrade().length) return;
  const area = state.bg ? state.bg.rect : FULL_RECT;
  d.savedId = state.editingPlateId = state.editingPlateId || Date.now(); // mesmo id: nunca duplica
  DB.updatePlate({
    id: d.savedId,
    createdAt: d.original?.createdAt || d.savedId,
    name: plateName().trim() || `Placa sem nome (${formatTimestamp()})`,
    grid: state.grid.map((v, i) => (v === null && insideRect(i, area) ? 'IRRELEVANT' : v)),
    stamp: state.stamp,
    bg: state.bg
  }).then(refreshPlates);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autoSave(); });
addEventListener('pagehide', autoSave);

const openEditor = window.openPlateEditor;
window.openPlateEditor = (plate) => {
  if (dirty() && !confirm('Descartar a placa em andamento e começar outra?')) return goToView('newplate');
  discard();
  state.draft = { original: plate, away: false };
  openEditor(plate);
  state.draft.name = plateName();
  state.draft.bg = state.bg;
};

const finalize = window.finalizeSavePlate;
window.finalizeSavePlate = () => { state.draft = null; return finalize(); };

// ---- Telas: direção da animação, rolagem lembrada e pilha do "voltar" ----
const original = window.goToView;
window.goToView = (name) => {
  const from = state.currentView;
  // Com uma placa em andamento, a aba Placas volta para o editor
  const toDraft = name === 'plates' && !!state.draft;
  if (toDraft) name = 'newplate';
  if (name === from) return original(name);
  if (from === 'newplate' && state.draft) state.draft.away = true;
  scrolls[from] = [main.scrollTop, document.querySelector(`#view-${from} .scroll-fill`)?.scrollTop || 0];

  const before = stack.length;
  if (toDraft) stack = ['home', 'plates', 'newplate'];
  else if (name === 'home') stack = ['home'];
  else if (TABS.includes(name)) stack = ['home', name];
  else if (stack.includes(name)) stack = stack.slice(0, stack.indexOf(name) + 1);
  else stack.push(name);

  const view = document.getElementById(`view-${name}`);
  view.dataset.enter = TABS.includes(name) && TABS.includes(from)
    ? (TABS.indexOf(name) > TABS.indexOf(from) ? 'fwd' : 'back')
    : stack.length < before ? 'back' : stack.length > before ? 'fwd' : 'fade';
  original(name);

  // Abas e listas voltam onde estavam; editor e análise abrem no topo
  const [y, inner] = ['newplate', 'result'].includes(name) ? [0, 0] : scrolls[name] || [0, 0];
  main.scrollTop = y;
  const list = view.querySelector('.scroll-fill');
  if (list) list.scrollTop = inner;
  if (name === 'newplate' && state.draft?.away) {
    state.draft.away = false;
    // Componentes podem ter mudado enquanto esteve fora; mantém o que estava escolhido
    const chosen = state.selectedComponentId;
    renderComponentSelectForEditor();
    if (state.components.some((c) => c.id === chosen)) {
      state.selectedComponentId = chosen;
      document.getElementById('plate-component-select').value = chosen;
    }
    redrawCanvasFull();
    followOrientation();
  }
  sync();
};

// ---- Botão/gesto de voltar: uma entrada no histórico por camada aberta ----
const wanted = () => stack.length - 1 + document.querySelectorAll('.modal-backdrop.active').length
  + (expand.hidden ? 0 : 1) + (picked.size ? 1 : 0);

function sync() {
  if (ignorePop) return;
  const target = wanted();
  while (depth < target) history.pushState({ depth: ++depth }, '');
  if (depth > target) { ignorePop = true; history.go(target - depth); depth = target; }
}

function back() {
  const modal = openModal();
  if (modal) modal.click();               // mesmo caminho do toque fora
  else if (picked.size) clearSelection();
  else if (!expand.hidden) closeCanvasExpand();
  else if (stack.length > 1) {
    if (state.currentView === 'newplate' && !leaveEditor()) return;
    goToView(stack[stack.length - 2]);
  }
}

// Botão "Voltar" nas telas que não tinham, igual ao do histórico
['plates', 'components', 'newplate', 'result'].forEach((name) => {
  const row = document.createElement('div');
  row.className = 'btn-row';
  row.style.marginBottom = '4px';
  row.innerHTML = '<button class="btn btn--ghost btn--small">‹ Voltar</button>';
  row.firstChild.onclick = back;
  document.getElementById(`view-${name}`).prepend(row);
});

// Na tela do editor, tocar em "Placas" sai dele (com a mesma confirmação)
document.querySelector('.nav-item[data-view="plates"]').addEventListener('click', (e) => {
  if (state.currentView !== 'newplate') return;
  e.stopImmediatePropagation();
  if (leaveEditor()) goToView('plates');
}, true);

history.replaceState({ depth: 0 }, '');
addEventListener('popstate', (e) => {
  if (ignorePop) { ignorePop = false; sync(); return; }
  depth = e.state?.depth || 0;
  back();
  sync();
});
new MutationObserver((records) => {
  if (records.some((r) => r.target.matches?.('.modal-backdrop, .select-bar, #canvas-expand') || r.target === document.body)) {
    if (!openModal() && document.activeElement?.closest('.modal-backdrop')) document.activeElement.blur();
    sync();
  }
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
addEventListener('keydown', (e) => { if (e.key === 'Escape') back(); });

// ---- Toque fora ----
let downOn = null;
addEventListener('pointerdown', (e) => { downOn = e.target; }, true);
addEventListener('click', (e) => {
  // arrastar de dentro do modal e soltar fora não fecha mais
  if (e.isTrusted && e.target.classList.contains('modal-backdrop') && downOn !== e.target) return e.stopPropagation();
  // tocar numa área vazia cancela a seleção
  if (e.isTrusted && picked.size && !e.target.closest('.selectable,.select-bar,.modal-backdrop,button')) clearSelection();
}, true);

// Tocar na aba atual rola para o topo
document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.view !== state.currentView) return;
  [main, document.querySelector(`#view-${state.currentView} .scroll-fill`)]
    .forEach((el) => el?.scrollTo({ top: 0, behavior: 'smooth' }));
}, true));

// ---- Gestos: arrastar modal para baixo e deslizar entre as abas ----
let g = null;
addEventListener('touchstart', (e) => {
  g = null;
  if (e.touches.length > 1 || e.target.closest('input,select,canvas,.hold-btn')) return;
  const t = e.touches[0], sheet = e.target.closest('.modal-sheet');
  if (sheet ? sheet.scrollTop > 0 : busy() || !main.contains(e.target) || !TABS.includes(state.currentView)) return;
  g = { x: t.clientX, y: t.clientY, dx: 0, dy: 0, sheet, axis: null };
}, { passive: true });

addEventListener('touchmove', (e) => {
  if (!g) return;
  if (e.touches.length > 1 || (!g.sheet && picked.size)) return end(true);
  g.dx = e.touches[0].clientX - g.x;
  g.dy = e.touches[0].clientY - g.y;
  if (!g.axis && Math.hypot(g.dx, g.dy) > 8) g.axis = Math.abs(g.dx) > Math.abs(g.dy) * 1.6 ? 'x' : 'y';
  if (g.sheet && g.axis === 'y' && g.dy > 0) {
    e.preventDefault();
    g.sheet.style.transition = 'none';
    g.sheet.style.transform = `translateY(${g.dy}px)`;
  }
}, { passive: false });

function end(cancelled) {
  if (!g) return;
  const { sheet, axis, dx, dy } = g;
  g = null;
  if (sheet) {
    sheet.style.transition = sheet.style.transform = '';
    if (!cancelled && axis === 'y' && dy > 90) sheet.parentElement.click();
  } else if (!cancelled && axis === 'x' && Math.abs(dx) > 70) {
    const next = TABS[TABS.indexOf(state.currentView) + (dx < 0 ? 1 : -1)];
    if (next) goToView(next);
  }
}
addEventListener('touchend', () => end(false));
addEventListener('touchcancel', () => end(true));
})();
