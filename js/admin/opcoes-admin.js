/* =========================================================
   ADMIN/OPCOES-ADMIN.JS — Grupos de opções do produto (CAF-000143)
   Editor no modal do produto: grupos, opções, ficha por opção,
   cópia de outro produto e prévia. Grava por salvar_opcoes_produto.
   ========================================================= */

import { montarSeletor, normalizarGrupos } from '../utils/opcoes-produto.js';

(function () {
  'use strict';

  const SELECT_GRUPOS = '*, opcoes:produto_opcoes(*, insumos:produto_opcao_insumos(*))';

  let grupos = [];
  let produtoAtual = null;
  let carregado = false;
  let tinhaGrupos = false;
  let sequencia = 0;

  const el = (id) => document.getElementById(id);
  const esc = (v) => window.escapeHtml(v ?? '');
  const toast = (...args) => window.cafeteriaAdmin?.toast?.(...args);
  const chave = () => `novo-${++sequencia}`;
  const porOrdem = (a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0);
  const aplicavel = () => (el('produto-tipo-montagem')?.value || 'padrao') === 'padrao';

  function novaOpcao() {
    return { chave: chave(), nome: '', preco_delta: 0, padrao: false, ativo: true, disponivel: true, insumos: [] };
  }

  function novoGrupo() {
    return { chave: chave(), nome: '', min_escolhas: 1, max_escolhas: 1, tipo_exibicao: 'botoes', destaque_preparo: false, opcoes: [novaOpcao()] };
  }

  // Cópia sem os ids: o salvamento cria grupos e opções novos neste produto
  function doBanco(linhas, { copia = false } = {}) {
    return (linhas || []).slice().sort(porOrdem).map((g) => ({
      chave: chave(),
      ...(copia ? {} : { id: g.id }),
      nome: g.nome,
      min_escolhas: g.min_escolhas,
      max_escolhas: g.max_escolhas,
      tipo_exibicao: g.tipo_exibicao || 'botoes',
      destaque_preparo: Boolean(g.destaque_preparo),
      opcoes: (g.opcoes || []).slice().sort(porOrdem).map((o) => ({
        chave: chave(),
        ...(copia ? {} : { id: o.id }),
        nome: o.nome,
        preco_delta: Number(o.preco_delta) || 0,
        padrao: Boolean(o.padrao),
        ativo: o.ativo !== false,
        disponivel: o.disponivel !== false,
        insumos: (o.insumos || []).map((i) => ({
          acao: i.acao,
          estoque_item_id: i.estoque_item_id ?? '',
          substitui_item_id: i.substitui_item_id ?? '',
          quantidade: i.quantidade ?? '',
          fator: i.fator ?? ''
        }))
      }))
    }));
  }

  async function buscarGrupos(produtoId) {
    const { data, error } = await window.getSupabase()
      .from('produto_opcao_grupos')
      .select(SELECT_GRUPOS)
      .eq('produto_id', produtoId)
      .order('ordem');
    if (error) throw error;
    return data || [];
  }

  async function carregarOrigens() {
    const select = el('opc-copiar-origem');
    if (!select) return;
    const { data } = await window.getSupabase().from('produto_opcao_grupos').select('produto_id');
    const comGrupos = new Set((data || []).map((g) => String(g.produto_id)));
    const produtos = (window.cafeteriaAdmin?.appData?.produtos || [])
      .filter((p) => comGrupos.has(String(p.id)) && String(p.id) !== String(produtoAtual));
    select.innerHTML = '<option value="">Copiar grupos de outro produto...</option>'
      + produtos.map((p) => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('');
  }

  /* ---------- Desenho ---------- */

  function itensDeEstoque(selecionado) {
    const itens = window.cafeteriaAdmin?.appData?.estoqueItens || [];
    return '<option value="">Insumo...</option>' + itens.map((i) =>
      `<option value="${esc(i.id)}"${String(i.id) === String(selecionado) ? ' selected' : ''}>${esc(i.nome)} (${esc(i.unidade || i.unidade_medida || 'un')})</option>`
    ).join('');
  }

  function htmlInsumo(insumo, ref, indice) {
    const dados = `${ref} data-i="${indice}"`;
    const opcaoAcao = (valor, rotulo) => `<option value="${valor}"${insumo.acao === valor ? ' selected' : ''}>${rotulo}</option>`;
    const quantidade = `<input type="number" class="field__input" min="0" step="0.001" value="${esc(insumo.quantidade)}" data-campo="quantidade" ${dados}
      aria-label="Quantidade" placeholder="${insumo.acao === 'substituir' ? 'Mesma quantidade' : 'Quantidade'}" />`;
    let campos = '';
    if (insumo.acao === 'fator') {
      campos = `<input type="number" class="field__input" min="0" step="0.05" value="${esc(insumo.fator)}" data-campo="fator" ${dados} aria-label="Fator sobre a receita" placeholder="Ex: 1,5" />`;
    } else if (insumo.acao === 'substituir') {
      campos = `<select class="field__input" data-campo="substitui_item_id" ${dados} aria-label="Insumo da receita que sai">${itensDeEstoque(insumo.substitui_item_id)}</select>
        <span>por</span>
        <select class="field__input" data-campo="estoque_item_id" ${dados} aria-label="Insumo que entra">${itensDeEstoque(insumo.estoque_item_id)}</select>
        ${quantidade}`;
    } else {
      campos = `<select class="field__input" data-campo="estoque_item_id" ${dados} aria-label="Insumo somado">${itensDeEstoque(insumo.estoque_item_id)}</select>
        ${quantidade}`;
    }
    return `
      <div class="opc-adm-insumo">
        <select class="field__input" data-campo="acao" ${dados} aria-label="Efeito no estoque">
          ${opcaoAcao('somar', 'Somar insumo')}${opcaoAcao('substituir', 'Trocar insumo')}${opcaoAcao('fator', 'Multiplicar receita')}
        </select>
        ${campos}
        <button type="button" class="btn btn--ghost btn--sm" data-acao="remover-insumo" ${dados} aria-label="Remover efeito no estoque">✕</button>
      </div>`;
  }

  function marca(campo, rotulo, valor, ref) {
    return `<label class="opc-adm-marca"><input type="checkbox" data-campo="${campo}" ${ref}${valor ? ' checked' : ''} /> ${rotulo}</label>`;
  }

  function htmlOpcao(opcao, gi, oi) {
    const ref = `data-g="${gi}" data-o="${oi}"`;
    return `
      <div class="opc-adm-opcao">
        <div class="opc-adm-linha">
          <input type="text" class="field__input opc-adm-nome" maxlength="60" value="${esc(opcao.nome)}" data-campo="nome" ${ref} aria-label="Nome da opção" placeholder="Ex: Grande, Aveia, Gelado" />
          <label class="opc-adm-marca">+ R$ <input type="number" class="field__input opc-adm-num" min="0" step="0.01" value="${esc(opcao.preco_delta)}" data-campo="preco_delta" ${ref} aria-label="Acréscimo em reais" /></label>
          ${marca('padrao', 'Padrão', opcao.padrao, ref)}
          ${marca('disponivel', 'Disponível', opcao.disponivel, ref)}
          ${marca('ativo', 'Ativa', opcao.ativo, ref)}
          <button type="button" class="btn btn--ghost btn--sm" data-acao="remover-opcao" ${ref} aria-label="Remover opção">✕</button>
        </div>
        ${opcao.insumos.map((i, ii) => htmlInsumo(i, ref, ii)).join('')}
        <button type="button" class="btn btn--ghost btn--sm" data-acao="novo-insumo" ${ref}>+ Efeito no estoque</button>
      </div>`;
  }

  function htmlGrupo(grupo, gi) {
    const ref = `data-g="${gi}"`;
    const opcaoTipo = (valor, rotulo) => `<option value="${valor}"${grupo.tipo_exibicao === valor ? ' selected' : ''}>${rotulo}</option>`;
    return `
      <fieldset class="opc-adm-grupo">
        <legend>Grupo ${gi + 1}</legend>
        <div class="opc-adm-linha">
          <input type="text" class="field__input opc-adm-nome" maxlength="60" value="${esc(grupo.nome)}" data-campo="nome" ${ref} aria-label="Nome do grupo" placeholder="Ex: Tamanho, Leite, Temperatura" />
          <label class="opc-adm-marca">Mín. <input type="number" class="field__input opc-adm-num" min="0" step="1" value="${esc(grupo.min_escolhas)}" data-campo="min_escolhas" ${ref} /></label>
          <label class="opc-adm-marca">Máx. <input type="number" class="field__input opc-adm-num" min="1" step="1" value="${esc(grupo.max_escolhas)}" data-campo="max_escolhas" ${ref} /></label>
          <select class="field__input" data-campo="tipo_exibicao" ${ref} aria-label="Tipo de exibição">${opcaoTipo('botoes', 'Botões')}${opcaoTipo('lista', 'Lista')}</select>
          ${marca('destaque_preparo', 'Destacar no preparo', grupo.destaque_preparo, ref)}
          <button type="button" class="btn btn--ghost btn--sm" data-acao="subir-grupo" ${ref} aria-label="Mover grupo para cima"${gi === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" class="btn btn--ghost btn--sm" data-acao="remover-grupo" ${ref} aria-label="Remover grupo">✕</button>
        </div>
        ${grupo.opcoes.map((o, oi) => htmlOpcao(o, gi, oi)).join('')}
        <button type="button" class="btn btn--secondary btn--sm" data-acao="nova-opcao" ${ref}>+ Opção</button>
      </fieldset>`;
  }

  function desenharPrevia() {
    const previa = el('opc-previa');
    if (!previa) return;
    const amostra = normalizarGrupos(grupos.map((g, gi) => ({
      ...g,
      id: g.id || g.chave,
      ordem: gi + 1,
      nome: g.nome || `Grupo ${gi + 1}`,
      opcoes: g.opcoes.map((o, oi) => ({ ...o, id: o.id || o.chave, ordem: oi + 1, nome: o.nome || 'Opção' }))
    })));
    if (amostra.length === 0) {
      previa.innerHTML = '';
      return;
    }
    montarSeletor(previa, { grupos: amostra, escapeFn: esc });
  }

  function desenhar() {
    const lista = el('opc-grupos-lista');
    if (!lista) return;
    if (!carregado) {
      lista.innerHTML = '<p class="hint">Não foi possível carregar os grupos. Feche e abra o produto para tentar de novo; nada será alterado.</p>';
    } else if (grupos.length === 0) {
      lista.innerHTML = '<p class="hint">Sem grupos: o produto é pedido como hoje.</p>';
    } else {
      lista.innerHTML = grupos.map(htmlGrupo).join('');
    }
    const btnNovo = el('btn-add-opcao-grupo');
    if (btnNovo) btnNovo.disabled = !carregado;
    desenharPrevia();
  }

  /* ---------- Edição ---------- */

  function alvo(elemento) {
    const g = grupos[Number(elemento.dataset.g)];
    const o = g?.opcoes[Number(elemento.dataset.o)];
    const i = o?.insumos[Number(elemento.dataset.i)];
    return { g, o, i };
  }

  function aoDigitar(evento) {
    const campo = evento.target.dataset?.campo;
    if (!campo) return;
    const { g, o, i } = alvo(evento.target);
    const destino = evento.target.dataset.i !== undefined ? i : (evento.target.dataset.o !== undefined ? o : g);
    if (!destino) return;
    destino[campo] = evento.target.type === 'checkbox' ? evento.target.checked : evento.target.value;
    if (campo === 'acao') desenhar();
    else desenharPrevia();
  }

  function aoClicar(evento) {
    const botao = evento.target.closest?.('[data-acao]');
    if (!botao) return;
    const { g, o } = alvo(botao);
    const gi = Number(botao.dataset.g);
    switch (botao.dataset.acao) {
      case 'nova-opcao': g.opcoes.push(novaOpcao()); break;
      case 'remover-opcao': g.opcoes.splice(Number(botao.dataset.o), 1); break;
      case 'novo-insumo': o.insumos.push({ acao: 'somar', estoque_item_id: '', substitui_item_id: '', quantidade: '', fator: '' }); break;
      case 'remover-insumo': o.insumos.splice(Number(botao.dataset.i), 1); break;
      case 'remover-grupo': grupos.splice(gi, 1); break;
      case 'subir-grupo': grupos.splice(gi - 1, 0, grupos.splice(gi, 1)[0]); break;
      default: return;
    }
    desenhar();
  }

  async function copiar() {
    const origem = el('opc-copiar-origem')?.value;
    if (!origem || !carregado) return toast('Atenção', 'Escolha o produto de origem.', 'warning');
    try {
      const copiados = doBanco(await buscarGrupos(origem), { copia: true });
      const nomes = new Set(grupos.map((g) => g.nome.trim().toLowerCase()));
      const novos = copiados.filter((g) => !nomes.has(g.nome.trim().toLowerCase()));
      grupos = grupos.concat(novos);
      desenhar();
      toast('Grupos copiados', `${novos.length} grupo(s) adicionados. Salve o produto para gravar.`, 'success');
    } catch (err) {
      console.error('Erro ao copiar grupos de opções:', err);
      toast('Erro', 'Não foi possível copiar os grupos.', 'error');
    }
  }

  function ligar() {
    const secao = el('field-produto-opcoes');
    if (!secao || secao.dataset.ligado) return;
    secao.dataset.ligado = 'true';
    const lista = el('opc-grupos-lista');
    lista.addEventListener('input', aoDigitar);
    lista.addEventListener('change', aoDigitar);
    lista.addEventListener('click', aoClicar);
    el('btn-add-opcao-grupo')?.addEventListener('click', () => {
      grupos.push(novoGrupo());
      desenhar();
    });
    el('btn-copiar-opcoes')?.addEventListener('click', copiar);
    el('produto-tipo-montagem')?.addEventListener('change', atualizarVisibilidade);
  }

  function atualizarVisibilidade() {
    const secao = el('field-produto-opcoes');
    if (secao) secao.hidden = !aplicavel();
  }

  /* ---------- Interface usada por products.js ---------- */

  async function abrir(produtoId) {
    ligar();
    grupos = [];
    produtoAtual = produtoId || null;
    carregado = !produtoId;
    tinhaGrupos = false;
    atualizarVisibilidade();
    if (produtoId) {
      try {
        grupos = doBanco(await buscarGrupos(produtoId));
        tinhaGrupos = grupos.length > 0;
        carregado = true;
      } catch (err) {
        console.warn('Erro ao carregar grupos de opções:', err);
      }
    }
    desenhar();
    try { await carregarOrigens(); } catch (err) { console.warn('Erro ao listar origens de cópia:', err); }
  }

  /** Mensagem do primeiro problema do formulário, ou null. */
  function validar() {
    if (!carregado || !aplicavel()) return null;
    for (const g of grupos) {
      const nome = String(g.nome).trim();
      if (!nome) return 'Todo grupo de opções precisa de um nome.';
      const min = Number(g.min_escolhas);
      const max = Number(g.max_escolhas);
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 1 || max < min) {
        return `Grupo "${nome}": confira o mínimo e o máximo de escolhas.`;
      }
      if (g.opcoes.filter((o) => o.ativo).length < Math.max(1, min)) {
        return `Grupo "${nome}": cadastre pelo menos ${Math.max(1, min)} opção(ões) ativa(s).`;
      }
      for (const o of g.opcoes) {
        if (!String(o.nome).trim()) return `Grupo "${nome}": toda opção precisa de um nome.`;
        if (!(Number(o.preco_delta) >= 0)) return `Opção "${o.nome}": o acréscimo não pode ser negativo.`;
        for (const i of o.insumos) {
          const completo = i.acao === 'fator'
            ? Number(i.fator) > 0
            : i.acao === 'substituir'
              ? Boolean(i.estoque_item_id && i.substitui_item_id)
              : Boolean(i.estoque_item_id && Number(i.quantidade) > 0);
          if (!completo) return `Opção "${o.nome}": complete o efeito no estoque ou remova a linha.`;
        }
      }
    }
    return null;
  }

  function insumoParaSalvar(i) {
    const numero = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
    return {
      acao: i.acao,
      estoque_item_id: i.acao === 'fator' ? null : numero(i.estoque_item_id),
      substitui_item_id: i.acao === 'substituir' ? numero(i.substitui_item_id) : null,
      quantidade: i.acao === 'fator' ? null : numero(i.quantidade),
      fator: i.acao === 'fator' ? numero(i.fator) : null
    };
  }

  function montarPayload() {
    return grupos.map((g) => ({
      ...(g.id ? { id: g.id } : {}),
      nome: String(g.nome).trim(),
      min_escolhas: Number(g.min_escolhas),
      max_escolhas: Number(g.max_escolhas),
      tipo_exibicao: g.tipo_exibicao,
      destaque_preparo: Boolean(g.destaque_preparo),
      opcoes: g.opcoes.map((o) => ({
        ...(o.id ? { id: o.id } : {}),
        nome: String(o.nome).trim(),
        preco_delta: Math.round(Number(o.preco_delta || 0) * 100) / 100,
        padrao: Boolean(o.padrao),
        ativo: Boolean(o.ativo),
        disponivel: Boolean(o.disponivel),
        insumos: o.insumos.map(insumoParaSalvar)
      }))
    }));
  }

  async function salvar(produtoId) {
    // Sem leitura confirmada, ou produto que nunca teve grupos: não grava nada
    if (!carregado || !aplicavel() || (!tinhaGrupos && grupos.length === 0)) return;
    const { error } = await window.getSupabase().rpc('salvar_opcoes_produto', {
      p_produto_id: produtoId,
      p_grupos: montarPayload()
    });
    if (error) throw error;
  }

  window.cafeteriaOpcoesAdmin = { abrir, validar, salvar };
})();
