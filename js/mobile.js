// mobile.js — tela cheia ao virar o celular e imagem recebida pelo "Compartilhar"
let autoExpanded = false;

const isLandscape = () => matchMedia('(pointer: coarse)').matches && !!screen.orientation && screen.orientation.type.startsWith('landscape');

function followOrientation() {
  const expanded = !document.getElementById('canvas-expand').hidden;
  if (isLandscape()) {
    if (!expanded && state.currentView === 'newplate') { openCanvasExpand(); autoExpanded = true; }
  } else if (expanded && autoExpanded) {
    closeCanvasExpand(); autoExpanded = false;
  }
}
screen.orientation?.addEventListener('change', followOrientation);

// O service worker deixa o arquivo recebido no cache; aqui ele vira um File, byte a byte igual
async function receiveShared() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  history.replaceState(null, '', location.pathname);
  const cache = await caches.open('ewolf-shared');
  const response = await cache.match('shared-image');
  if (!response) { alert('Não recebi nenhuma imagem no compartilhamento.'); return; }
  await cache.delete('shared-image');
  const name = decodeURIComponent(response.headers.get('X-File-Name') || 'compartilhada.jpg');
  const file = new File([await response.blob()], name, { type: 'image/jpeg' });

  await refreshComponents();
  await refreshPlates();
  openNewImageModal();

  const modal = document.getElementById('modal-new-image');
  const select = document.getElementById('btn-new-image-upload');
  const button = document.createElement('button');
  button.className = 'btn btn--primary';
  button.textContent = 'Analisar imagem recebida';
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = 'Alinhando imagens…';
    await handleImageFileSelected({ target: { files: [file], value: '' } });
    button.disabled = false;
    button.textContent = 'Analisar imagem recebida';
  };
  select.before(button);
  select.hidden = true;
  new MutationObserver((_, observer) => {
    if (modal.classList.contains('active')) return;
    button.remove();
    select.hidden = false;
    observer.disconnect();
  }).observe(modal, { attributes: true });
}
document.addEventListener('DOMContentLoaded', receiveShared);
