/**
 * CAF-000162: "Como chegar" com rota direta no Google Maps.
 * Monta as URLs oficiais do Google Maps (Maps URLs API, sem chave) e
 * controla o seletor de transporte e o botão "Copiar endereço" da home.
 */

export const LOCAL_CAFETERIA = Object.freeze({
  nome: 'Cafeteria do Teatro',
  enderecoLinha: 'Rua Avelino Tallini, 171 - Universitário, Lajeado - RS, 95914-014',
  enderecoCompleto: 'Cafeteria do Teatro — Teatro da Univates, Rua Avelino Tallini, 171 — Universitário, Lajeado - RS, 95914-014',
  latitude: -29.4455235,
  longitude: -51.9534421,
  // D01 (SDD CAF-000162): preencher com o place_id "ChIJ…" da ficha no Google, quando houver.
  placeId: null
});

export const MODOS_TRANSPORTE = Object.freeze(['driving', 'walking', 'transit']);

export const MENSAGEM_COPIADO = 'Endereço copiado!';
export const MENSAGEM_FALHA_COPIA = 'Não foi possível copiar. Selecione o endereço acima.';

const BASE_ROTA = 'https://www.google.com/maps/dir/';

export function normalizarModo(modo) {
  return MODOS_TRANSPORTE.includes(modo) ? modo : null;
}

/**
 * URL de rota do Google Maps até a cafeteria. Sem `origin`: o Maps usa a
 * localização atual do aparelho.
 */
export function montarUrlRota({ modo = null, local = LOCAL_CAFETERIA } = {}) {
  const params = new URLSearchParams();
  params.set('api', '1');
  params.set('destination', `${local.nome}, ${local.enderecoLinha}`);
  if (local.placeId) params.set('destination_place_id', local.placeId);
  const modoValido = normalizarModo(modo);
  if (modoValido) params.set('travelmode', modoValido);
  return `${BASE_ROTA}?${params.toString()}`;
}

/**
 * Copia o endereço para a área de transferência. Nunca lança: devolve true/false.
 */
export async function copiarEndereco(texto = LOCAL_CAFETERIA.enderecoCompleto, clipboard) {
  const cb = clipboard !== undefined
    ? clipboard
    : (typeof navigator !== 'undefined' ? navigator.clipboard : null);
  if (!cb || typeof cb.writeText !== 'function') return false;
  try {
    await cb.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

function rastrear(win, evento, params) {
  if (win && typeof win.gtag === 'function') {
    win.gtag('event', evento, params);
  }
}

function selecionarTexto(doc, el) {
  if (!el || !doc.createRange) return;
  const win = doc.defaultView;
  const sel = win && win.getSelection ? win.getSelection() : null;
  if (!sel) return;
  const range = doc.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Liga o seletor de transporte, o botão de rota e o botão de copiar da seção #chegar.
 * Devolve o estado atual (útil para testes) ou null se a seção não existir.
 */
export function iniciarComoChegar(doc = document, opcoes = {}) {
  const win = opcoes.window || doc.defaultView || (typeof window !== 'undefined' ? window : null);
  const local = opcoes.local || LOCAL_CAFETERIA;
  const rotaBtn = doc.getElementById('chegar-maps-btn');
  if (!rotaBtn) return null;
  if (rotaBtn.dataset.comoChegarIniciado === '1') return null;
  rotaBtn.dataset.comoChegarIniciado = '1';

  const estado = { modo: null };

  const atualizarLink = () => {
    rotaBtn.href = montarUrlRota({ modo: estado.modo, local });
    rotaBtn.dataset.travelMode = estado.modo || 'default';
  };

  doc.querySelectorAll('input[name="chegar-modo"]').forEach((radio) => {
    if (radio.checked) estado.modo = normalizarModo(radio.value);
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      estado.modo = normalizarModo(radio.value);
      atualizarLink();
    });
  });
  atualizarLink();

  rotaBtn.addEventListener('click', () => {
    rastrear(win, 'click_google_maps', {
      button_id: rotaBtn.id,
      travel_mode: estado.modo || 'default'
    });
  });

  const copiarBtn = doc.getElementById('chegar-copiar-btn');
  const feedback = doc.getElementById('chegar-copiar-feedback');
  if (copiarBtn) {
    copiarBtn.addEventListener('click', async () => {
      const clipboard = opcoes.clipboard !== undefined
        ? opcoes.clipboard
        : (win && win.navigator ? win.navigator.clipboard : null);
      const ok = await copiarEndereco(local.enderecoCompleto, clipboard);
      if (feedback) feedback.textContent = ok ? MENSAGEM_COPIADO : MENSAGEM_FALHA_COPIA;
      if (!ok) selecionarTexto(doc, doc.getElementById('chegar-endereco-texto'));
      rastrear(win, 'copy_address', { button_id: copiarBtn.id, success: ok });
    });
  }

  return estado;
}

if (typeof document !== 'undefined' && !globalThis.__COMO_CHEGAR_SEM_AUTOINIT__) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => iniciarComoChegar(document), { once: true });
  } else {
    iniciarComoChegar(document);
  }
}
