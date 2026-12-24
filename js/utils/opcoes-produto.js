/**
 * CAF-000143: grupos de opções do produto (tamanho, leite, shots, temperatura).
 * Regras, seletor guiado, linha curta para KDS/comanda e favoritas do aparelho.
 * Usado no cardápio QR/online, no Totem, no PDV, no KDS e no admin.
 * O preço e a validação que valem são os do servidor (calcular_item_com_opcoes).
 */

const CHAVE_FAVORITAS = 'cafeteria_favoritas';
const LIMITE_FAVORITAS = 12;

const escaparPadrao = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

const emCentavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (cents) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
const porOrdem = (a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0)
  || String(a.nome).localeCompare(String(b.nome), 'pt-BR');

/** Grupos na ordem de exibição (obrigatórios primeiro), sem as opções desativadas. */
export function normalizarGrupos(grupos = []) {
  return (Array.isArray(grupos) ? grupos : [])
    .filter(Boolean)
    .map((g) => ({
      ...g,
      min_escolhas: Math.max(0, parseInt(g.min_escolhas ?? 1, 10) || 0),
      max_escolhas: Math.max(1, parseInt(g.max_escolhas ?? 1, 10) || 1),
      opcoes: (g.opcoes || []).filter((o) => o && o.ativo !== false).slice().sort(porOrdem)
    }))
    .sort((a, b) => (a.min_escolhas > 0 ? 0 : 1) - (b.min_escolhas > 0 ? 0 : 1) || porOrdem(a, b));
}

/** Grupos de um produto. Combo e meio a meio não usam grupos de opções. */
export function gruposDoProduto(grupos, produto) {
  if (!produto || produto.tipo_montagem === 'combo' || produto.tipo_montagem === 'meio_a_meio') return [];
  return normalizarGrupos((grupos || []).filter((g) => String(g.produto_id) === String(produto.id)));
}

/** Lê os grupos do banco. Devolve null quando não foi possível ler (mantenha o que já tinha). */
export async function carregarGrupos(sb, produtoId = null) {
  try {
    let consulta = sb.from('produto_opcao_grupos').select('*, opcoes:produto_opcoes(*)');
    if (produtoId) consulta = consulta.eq('produto_id', produtoId);
    const { data, error } = await consulta.order('ordem');
    return !error && Array.isArray(data) ? data : null;
  } catch (err) {
    console.warn('[Opções] Falha ao carregar grupos:', err);
    return null;
  }
}

const escolhidasDoGrupo = (grupo, selecao) => grupo.opcoes.filter((o) => selecao.includes(String(o.id)));

/** Padrões disponíveis, respeitando o máximo de cada grupo. */
export function selecaoInicial(grupos) {
  return (grupos || []).flatMap((g) => g.opcoes
    .filter((o) => o.padrao && o.disponivel !== false)
    .slice(0, g.max_escolhas)
    .map((o) => String(o.id)));
}

/** Um toque numa opção: troca (máximo 1) ou liga/desliga até o máximo do grupo. */
export function alternarOpcao(grupos, selecao, opcaoId) {
  const id = String(opcaoId);
  const atual = (selecao || []).map(String);
  const grupo = (grupos || []).find((g) => g.opcoes.some((o) => String(o.id) === id));
  if (!grupo || grupo.opcoes.find((o) => String(o.id) === id).disponivel === false) return atual;

  const doGrupo = grupo.opcoes.map((o) => String(o.id));
  if (atual.includes(id)) {
    // Em grupo obrigatório de escolha única, tocar de novo não desmarca
    return grupo.max_escolhas === 1 && grupo.min_escolhas > 0 ? atual : atual.filter((x) => x !== id);
  }
  if (grupo.max_escolhas === 1) return [...atual.filter((x) => !doGrupo.includes(x)), id];
  return escolhidasDoGrupo(grupo, atual).length >= grupo.max_escolhas ? atual : [...atual, id];
}

/** Opções escolhidas, na ordem dos grupos, no formato usado nos carrinhos. */
export function opcoesSelecionadas(grupos, selecao) {
  const ids = (selecao || []).map(String);
  return (grupos || []).flatMap((g) => escolhidasDoGrupo(g, ids).map((o) => ({
    id: String(o.id),
    nome: o.nome,
    grupo_id: g.id,
    grupo_nome: g.nome,
    preco_delta: Number(o.preco_delta) || 0,
    destaque: Boolean(g.destaque_preparo)
  })));
}

export function precoOpcoesCents(grupos, selecao) {
  return opcoesSelecionadas(grupos, selecao).reduce((acc, o) => acc + emCentavos(o.preco_delta), 0);
}

export function gruposPendentes(grupos, selecao) {
  const ids = (selecao || []).map(String);
  return (grupos || []).filter((g) => escolhidasDoGrupo(g, ids).length < g.min_escolhas);
}

/**
 * Confere uma combinação guardada (carrinho, favorita, repetir rodada) com o cardápio atual.
 * `salvas` aceita ids ou objetos { id, nome, grupo_nome }.
 */
export function conferirOpcoes(grupos, salvas = []) {
  const problemas = [];
  const ids = [];
  (salvas || []).forEach((salva) => {
    const id = String(salva?.id ?? salva?.opcao_id ?? salva);
    const grupo = (grupos || []).find((g) => g.opcoes.some((o) => String(o.id) === id));
    const opcao = grupo?.opcoes.find((o) => String(o.id) === id);
    const nome = opcao?.nome || salva?.nome || 'escolhida';
    const nomeGrupo = grupo?.nome || salva?.grupo_nome || '';
    const rotulo = nomeGrupo ? `${nomeGrupo}: ${nome}` : nome;
    if (!opcao) problemas.push(`${rotulo} saiu do cardápio.`);
    else if (opcao.disponivel === false) problemas.push(`${rotulo} está esgotada.`);
    else ids.push(id);
  });
  if (problemas.length === 0) {
    gruposPendentes(grupos, ids).forEach((g) => problemas.push(`Falta escolher ${g.nome}.`));
    (grupos || []).forEach((g) => {
      if (escolhidasDoGrupo(g, ids).length > g.max_escolhas) problemas.push(`${g.nome}: escolha no máximo ${g.max_escolhas}.`);
    });
  }
  return { ok: problemas.length === 0, ids, opcoes: opcoesSelecionadas(grupos, ids), problemas };
}

export function rotuloAcrescimo(delta) {
  const cents = emCentavos(delta);
  return cents > 0 ? `+ ${reais(cents)}` : 'sem custo';
}

const emOrdem = (opcoes) => (opcoes || []).filter((o) => o && o.nome)
  .slice().sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0));

/** "G · Aveia · Gelado" */
export function descreverOpcoes(opcoes) {
  return emOrdem(opcoes).map((o) => o.nome).join(' · ');
}

/** Linha curta em HTML; o que muda o preparo (leite, temperatura) sai destacado. */
export function linhaOpcoesHtml(opcoes, escapeFn = escaparPadrao, classe = 'opc-linha') {
  const itens = emOrdem(opcoes);
  if (itens.length === 0) return '';
  const partes = itens.map((o) => (o.destaque
    ? `<strong class="opc-destaque">${escapeFn(o.nome)}</strong>`
    : escapeFn(o.nome)));
  return `<div class="${classe}">${partes.join(' · ')}</div>`;
}

/**
 * Seletor guiado: um grupo aberto por vez, obrigatórios primeiro, acréscimo visível em
 * cada opção e avanço automático nos grupos de escolha única.
 */
export function montarSeletor(container, { grupos, selecao = null, onChange, escapeFn = escaparPadrao } = {}) {
  const lista = grupos || [];
  let ids = (selecao || selecaoInicial(lista)).map(String);
  let aberto = String((gruposPendentes(lista, ids)[0] || lista[0])?.id ?? '');

  const estado = () => ({
    selecao: ids.slice(),
    opcoes: opcoesSelecionadas(lista, ids),
    acrescimoCents: precoOpcoesCents(lista, ids),
    pendente: gruposPendentes(lista, ids)[0]?.nome || ''
  });

  function regra(g) {
    if (g.min_escolhas === 0) return `Opcional · até ${g.max_escolhas}`;
    if (g.min_escolhas === g.max_escolhas) return `Obrigatório · escolha ${g.min_escolhas}`;
    return `Obrigatório · de ${g.min_escolhas} a ${g.max_escolhas}`;
  }

  function htmlGrupo(g, i) {
    const escolhidas = escolhidasDoGrupo(g, ids);
    const estaAberto = String(g.id) === aberto;
    const pendente = escolhidas.length < g.min_escolhas;
    const unico = g.max_escolhas === 1;
    const cheio = !unico && escolhidas.length >= g.max_escolhas;
    const classes = ['opc-grupo', estaAberto ? 'is-aberto' : '', pendente ? 'is-pendente' : ''].filter(Boolean).join(' ');
    const botoes = g.opcoes.map((o) => {
      const marcada = ids.includes(String(o.id));
      const esgotada = o.disponivel === false;
      return `
        <button type="button" class="opc-opcao${marcada ? ' is-marcada' : ''}${esgotada ? ' is-esgotada' : ''}"
          role="${unico ? 'radio' : 'checkbox'}" aria-checked="${marcada}" data-opcao="${escapeFn(o.id)}"
          ${esgotada || (cheio && !marcada) ? 'disabled' : ''}>
          <span class="opc-opcao__nome">${escapeFn(o.nome)}</span>
          <span class="opc-opcao__preco">${esgotada ? 'esgotado' : rotuloAcrescimo(o.preco_delta)}</span>
        </button>`;
    }).join('');
    return `
      <section class="${classes}" data-grupo="${escapeFn(g.id)}">
        <button type="button" class="opc-grupo__cab" data-abrir="${escapeFn(g.id)}" aria-expanded="${estaAberto}">
          <span class="opc-grupo__passo">${i + 1}/${lista.length}</span>
          <span class="opc-grupo__nome">${escapeFn(g.nome)}</span>
          <span class="opc-grupo__regra">${regra(g)}</span>
          <span class="opc-grupo__escolha">${escolhidas.map((o) => escapeFn(o.nome)).join(', ')}</span>
        </button>
        <div class="opc-grupo__opcoes opc-grupo__opcoes--${g.tipo_exibicao === 'lista' ? 'lista' : 'botoes'}"
          role="${unico ? 'radiogroup' : 'group'}" aria-label="${escapeFn(g.nome)}"${estaAberto ? '' : ' hidden'}>${botoes}</div>
      </section>`;
  }

  function render(focar) {
    container.innerHTML = `<div class="opc-seletor">${lista.map(htmlGrupo).join('')}</div>`;
    if (focar) {
      Array.from(container.querySelectorAll(focar.seletor))
        .find((el) => el.getAttribute(focar.atributo) === focar.valor)?.focus();
    }
  }

  function aoClicar(e) {
    const cabecalho = e.target.closest?.('[data-abrir]');
    if (cabecalho) {
      aberto = cabecalho.getAttribute('data-abrir');
      render({ seletor: '[data-abrir]', atributo: 'data-abrir', valor: aberto });
      return;
    }
    const botao = e.target.closest?.('[data-opcao]');
    if (!botao || botao.disabled) return;
    const id = botao.getAttribute('data-opcao');
    ids = alternarOpcao(lista, ids, id);

    let focar = { seletor: '[data-opcao]', atributo: 'data-opcao', valor: id };
    const indice = lista.findIndex((g) => g.opcoes.some((o) => String(o.id) === id));
    const grupo = lista[indice];
    if (grupo && ids.includes(id) && escolhidasDoGrupo(grupo, ids).length >= grupo.max_escolhas) {
      const proximo = gruposPendentes(lista, ids)[0]
        || lista.slice(indice + 1).find((g) => escolhidasDoGrupo(g, ids).length === 0);
      if (proximo) {
        aberto = String(proximo.id);
        focar = { seletor: '[data-abrir]', atributo: 'data-abrir', valor: aberto };
      }
    }
    render(focar);
    onChange?.(estado());
  }

  // O container é reaproveitado entre aberturas do modal
  container.__opcoesClique && container.removeEventListener('click', container.__opcoesClique);
  container.__opcoesClique = aoClicar;
  container.addEventListener('click', aoClicar);
  render();

  return { estado };
}

/* ---------- Minha favorita (guardada só neste aparelho) ---------- */

export function lerFavoritas(storage = globalThis.localStorage) {
  try {
    const lista = JSON.parse(storage.getItem(CHAVE_FAVORITAS) || '[]');
    return Array.isArray(lista) ? lista.filter((f) => f && f.produto_id && f.id) : [];
  } catch {
    return [];
  }
}

function gravarFavoritas(lista, storage) {
  try {
    storage.setItem(CHAVE_FAVORITAS, JSON.stringify(lista));
    return true;
  } catch {
    return false;
  }
}

export function salvarFavorita({ produto_id, nome, opcoes = [], adicionais = [] }, storage = globalThis.localStorage) {
  const favorita = {
    id: `fav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    produto_id,
    nome,
    opcoes: opcoes.map((o) => ({ id: String(o.id), nome: o.nome, grupo_nome: o.grupo_nome })),
    adicionais: adicionais.slice()
  };
  const mesma = (f) => f.produto_id === favorita.produto_id
    && f.opcoes.map((o) => o.id).sort().join() === favorita.opcoes.map((o) => o.id).sort().join()
    && (f.adicionais || []).slice().sort().join() === favorita.adicionais.slice().sort().join();
  const lista = [favorita, ...lerFavoritas(storage).filter((f) => !mesma(f))].slice(0, LIMITE_FAVORITAS);
  return gravarFavoritas(lista, storage) ? favorita : null;
}

export function removerFavorita(id, storage = globalThis.localStorage) {
  gravarFavoritas(lerFavoritas(storage).filter((f) => f.id !== id), storage);
}

if (typeof window !== 'undefined') {
  window.OpcoesProduto = {
    normalizarGrupos,
    gruposDoProduto,
    carregarGrupos,
    selecaoInicial,
    alternarOpcao,
    opcoesSelecionadas,
    precoOpcoesCents,
    gruposPendentes,
    conferirOpcoes,
    rotuloAcrescimo,
    descreverOpcoes,
    linhaOpcoesHtml,
    montarSeletor,
    lerFavoritas,
    salvarFavorita,
    removerFavorita
  };
}
