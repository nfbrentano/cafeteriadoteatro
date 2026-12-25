import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { createPageHarness, lerAdminHtmlCompleto } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';

/**
 * CAF-000167 — Usabilidade da interface do Admin
 */

const rootDir = process.cwd();
const FORA_DO_TESTE = ['js/admin/auth.js', 'js/utils/error-reporter.js', 'js/sw-register.js'];

let harness;

async function abrirAdmin({ dados, permissoes, admin = true } = {}) {
  window.history.replaceState(null, '', '/admin.html');
  const supabase = createSupabaseMock(dados || {
    categorias: [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true, ordem: 0 }],
    produtos: [{ id: 'cappuccino', nome: 'Cappuccino', categoria_id: 'cafes', preco: 12, ativo: true }],
    mesas: [{ id: 'm1', codigo: 'M01', ativo: true, created_at: '2026-12-01T12:00:00Z' }]
  });
  harness = createPageHarness('admin.html', { supabase });
  await harness.carregarScriptsDaPagina(src => !FORA_DO_TESTE.includes(src));

  const ui = window.cafeteriaAdmin;
  ui.session = { isLoggedIn: true, isAdmin: admin, user: { id: 'u1', email: 'a@teatro.com' } };
  ui.permissoes = permissoes || null;
  ui.appData.categorias = [{ id: 'cafes', nome: 'Cafés', icone: '☕', ativo: true }];
  ui.appData.produtos = [{ id: 'cappuccino', nome: 'Cappuccino', categoria_id: 'cafes', preco: 12, ativo: true }];
  await harness.aguardarRender();
  return { ui, supabase };
}

const $ = sel => document.querySelector(sel);
const aberto = id => document.getElementById(id).classList.contains('open');
const avisos = tipo => Array.from(document.querySelectorAll(`#toast-container .toast--${tipo}`)).map(t => t.textContent);
const tecla = (key, alvo = document.activeElement || document.body, extra = {}) =>
  alvo.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));

afterEach(() => {
  harness?.cleanup();
  harness = null;
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('CAF-000167 RF01 — abrir e fechar modais', () => {
  it('CA01: "+ Novo Produto" abre o modal com a categoria preenchível, sem erro', async () => {
    await abrirAdmin();
    window.cafeteriaAdmin.populateFilters?.();
    harness.clicar('#btn-novo-produto');
    await harness.aguardarRender();

    expect(aberto('modal-produto-overlay')).toBe(true);
    expect($('#produto-categoria').options.length).toBeGreaterThan(0);
  });

  it('CA01: os botões de mesa, QR Code, metas e nova promoção abrem o respectivo modal', async () => {
    await abrirAdmin();
    await window.initAdminMesas();
    await window.initAdminFinanceiro();
    await harness.aguardarRender();

    for (const [botao, modal] of [
      ['#btn-nova-mesa', 'modal-mesa-overlay'],
      ['.btn-qr', 'modal-qr-mesa-overlay'],
      ['.btn-edit', 'modal-mesa-overlay'],
      ['#btn-configurar-metas', 'modal-metas-overlay'],
      ['#btn-nova-promocao', 'modal-promocao-overlay']
    ]) {
      harness.clicar(botao);
      await harness.aguardarRender();
      expect(aberto(modal), botao).toBe(true);
      expect(document.getElementById(modal).style.display, botao).toBe('');
      window.cafeteriaAdmin.closeModal(modal);
    }
  });

  it('CA01/CA07: detalhes do pedido abrem e o cancelamento com motivo avisa e fecha', async () => {
    await abrirAdmin({ dados: {
      pedidos: [{ id: 'p1', numero_pedido: 7, mesa_codigo: 'M01', status: 'pendente', total: 12, created_at: new Date().toISOString(), itens_pedido: [], pedido_itens: [] }]
    } });
    window.initAdminPedidos();
    await harness.aguardarRender(60);
    harness.clicar('.btn-detalhes');
    await harness.aguardarRender(40);
    expect(aberto('modal-pedido-overlay')).toBe(true);

    harness.clicar('#btn-cancelar-pedido');
    await harness.aguardarRender();
    expect(aberto('admin-prompt-overlay')).toBe(true);
    harness.preencher('#admin-prompt-input', 'Pedido duplicado');
    harness.clicar('#admin-prompt-ok');
    await harness.aguardarRender(60);

    expect(aberto('modal-pedido-overlay')).toBe(false);
    expect(avisos('success').join(' ')).toContain('Pedido cancelado');
  });

  it('CA02: todo modal tem controle de fechamento e todos fecham por ✕, Cancelar, Esc e fundo', async () => {
    const { ui } = await abrirAdmin();
    const modais = Array.from(document.querySelectorAll('.modal-overlay'));
    expect(modais.length).toBeGreaterThan(20);

    for (const modal of modais) {
      const botoes = modal.querySelectorAll('[data-modal-close]');
      expect(botoes.length, modal.id).toBeGreaterThan(0);
      for (const botao of botoes) {
        ui.openModal(modal.id);
        harness.clicar(botao);
        await harness.aguardarRender(1);
        expect(aberto(modal.id), `${modal.id} por #${botao.id}`).toBe(false);
      }
      ui.openModal(modal.id);
      tecla('Escape');
      await harness.aguardarRender(1);
      expect(aberto(modal.id), `${modal.id} por Esc`).toBe(false);

      ui.openModal(modal.id);
      harness.clicar(modal);
      await harness.aguardarRender(1);
      expect(aberto(modal.id), `${modal.id} pelo fundo`).toBe(false);
    }
  });

  it('CA04: Esc e clique no fundo da confirmação valem como "Cancelar"', async () => {
    const { ui } = await abrirAdmin();

    const porEsc = ui.confirm({ title: 'Excluir?', msg: 'x' });
    tecla('Escape');
    await expect(porEsc).resolves.toBe(false);

    const porFundo = ui.confirm({ title: 'Excluir?', msg: 'x' });
    harness.clicar('#confirm-overlay');
    await expect(porFundo).resolves.toBe(false);
  });

  it('CA03: o diálogo de motivo não usa fundo claro nem estilos fixos', async () => {
    const { ui } = await abrirAdmin();
    const resposta = ui.prompt({ title: 'Cancelar pedido', msg: 'Motivo', options: ['Em falta'] });
    expect($('#admin-prompt-overlay').querySelectorAll('[style]').length).toBe(0);
    tecla('Escape');
    await expect(resposta).resolves.toBe(null);
  });
});

describe('CAF-000167 RF02/RF03 — avisos e botão ocupado', () => {
  it('CA06: aviso de erro permanece até ser fechado; sucesso some sozinho', async () => {
    const { ui } = await abrirAdmin();
    vi.useFakeTimers();
    try {
      ui.toast('Erro', 'Falhou', 'error');
      ui.toast('Atenção', 'Cuidado', 'warning');
      vi.advanceTimersByTime(60000);
      $('.toast--warn').dispatchEvent(new Event('animationend'));
      expect($('.toast--warn')).toBeNull();
      expect($('.toast--error')).toBeTruthy();
      harness.clicar('.toast--error .toast__close');
      expect($('.toast--error')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('CA07: "Salvar Mesa" grava, avisa e fecha o modal', async () => {
    await abrirAdmin();
    harness.clicar('#btn-nova-mesa');
    await harness.aguardarRender();
    harness.preencher('#form-mesa input[type="text"]', 'm09');
    $('#btn-salvar-mesa').click();
    await harness.aguardarRender(40);

    expect(aberto('modal-mesa-overlay')).toBe(false);
    expect(avisos('success').join(' ')).toContain('Mesa salva');
  });

  it('CA07: recusa do banco ao salvar mesa mantém o formulário e o botão volta', async () => {
    const { supabase } = await abrirAdmin();
    harness.clicar('#btn-nova-mesa');
    await harness.aguardarRender();
    harness.preencher('#form-mesa input[type="text"]', 'm09');
    supabase.from = () => ({ insert: async () => ({ error: { message: 'negado' } }) });
    $('#btn-salvar-mesa').click();
    await harness.aguardarRender(40);

    expect(aberto('modal-mesa-overlay')).toBe(true);
    expect(avisos('error').join(' ')).toContain('negado');
    expect($('#btn-salvar-mesa').textContent).toBe('Salvar Mesa');
    expect($('#btn-salvar-mesa').disabled).toBe(false);
    expect($('#form-mesa input[type="text"]').value).toBe('m09');
  });

  it('CA07: excluir mesa e copiar o link avisam sem erro', async () => {
    const { ui } = await abrirAdmin();
    await window.initAdminMesas();
    await harness.aguardarRender();

    harness.clicar('.btn-qr');
    const escrever = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: escrever }, configurable: true });
    harness.clicar('#btn-copiar-qr-link');
    await harness.aguardarRender();
    expect(escrever).toHaveBeenCalledTimes(1);
    expect(avisos('success').join(' ')).toContain('Link da mesa copiado');

    ui.closeModal('modal-qr-mesa-overlay');
    harness.clicar('.btn-delete');
    harness.clicar('#confirm-ok');
    await harness.aguardarRender(40);
    expect(avisos('success').join(' ')).toContain('Mesa excluída');
  });

  it('CA07: "Salvar Promoção" grava, avisa e fecha o modal', async () => {
    const { supabase } = await abrirAdmin();
    harness.clicar('#btn-nova-promocao');
    await harness.aguardarRender();
    const inseridos = [];
    supabase.from = tabela => ({
      insert: linhas => {
        inseridos.push({ tabela, linhas });
        return { error: null, select: () => ({ single: async () => ({ data: { id: 7 }, error: null }) }) };
      },
      select: () => ({ order: async () => ({ data: [], error: null }) })
    });
    harness.preencher('#promo-nome', 'Dia do café');
    // Happy DOM calcula mal o "step" decimal e rejeitaria um valor válido
    $('#promo-percentual').removeAttribute('step');
    harness.preencher('#promo-percentual', '10');
    $('#promo-aplicar-alvo').innerHTML = '<option value="cafes">Cafés</option>';
    $('#btn-salvar-promocao').click();
    await harness.aguardarRender(40);


    expect(inseridos.map(i => i.tabela)).toEqual(['promocoes', 'promocao_itens']);
    expect(aberto('modal-promocao-overlay')).toBe(false);
    expect(avisos('success').join(' ')).toContain('Promoção salva');
  });

  it('CA05/CA08: fornecedor enviado duas vezes grava um só e avisa', async () => {
    await abrirAdmin();
    await window.initAdminFinanceiro();
    let liberar;
    const create = vi.fn(() => new Promise(r => { liberar = r; }));
    window.cafeteriaDB.financeiro.fornecedores.create = create;
    harness.clicar('#btn-abrir-fornecedores');
    harness.preencher('#form-fornecedor-nome', 'Torrefação');
    const enviarForm = () => $('#form-novo-fornecedor').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    enviarForm();
    enviarForm();
    await harness.aguardarRender();
    expect(create).toHaveBeenCalledTimes(1);
    liberar({});
    await harness.aguardarRender(40);
    expect(avisos('success').join(' ')).toContain('cadastrado');
  });

  it('CA08: baixa e metas acionadas duas vezes gravam uma só vez', async () => {
    const { supabase } = await abrirAdmin();
    await window.initAdminFinanceiro();
    const baixar = vi.fn(() => new Promise(() => {}));
    window.cafeteriaDB.financeiro.despesas.baixar = baixar;
    $('#form-baixar-id').value = 'd1';
    $('#form-baixar-valor').value = '10';
    $('#form-baixar-data').value = '2026-12-24';
    const upsert = vi.fn(() => new Promise(() => {}));
    supabase.from = () => ({ upsert });

    for (const form of ['#form-baixar-despesa', '#form-metas']) {
      $(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      $(form).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }
    await harness.aguardarRender();
    expect(baixar).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(2); // uma gravação: as duas chaves de meta
  });

  async function prepararDespesa(create) {
    await abrirAdmin();
    window.cafeteriaDB.financeiro.despesas.create = create;
    await window.initAdminFinanceiro();
    harness.clicar('#btn-nova-despesa');
    await harness.aguardarRender();
    const categoria = $('#form-despesa-categoria');
    categoria.insertAdjacentHTML('beforeend', '<option value="1">Insumos</option>');
    harness.preencher('#form-despesa-descricao', 'Leite');
    harness.preencher('#form-despesa-valor', '10');
    harness.preencher('#form-despesa-vencimento', '2026-12-30');
    harness.preencher(categoria, '1');
  }

  const enviar = sel => $(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  it('CA08/CA05: confirmar despesa duas vezes grava uma só e avisa o sucesso', async () => {
    let liberar;
    const create = vi.fn(() => new Promise(r => { liberar = r; }));
    await prepararDespesa(create);

    enviar('#form-despesa');
    enviar('#form-despesa');
    await harness.aguardarRender();
    expect(create).toHaveBeenCalledTimes(1);
    expect($('#btn-salvar-despesa').disabled).toBe(true);
    expect($('#btn-salvar-despesa').textContent).toBe('Salvando...');

    liberar({});
    await harness.aguardarRender(40);
    expect(aberto('modal-despesa-overlay')).toBe(false);
    expect(avisos('success').join(' ')).toContain('Despesa cadastrada');
  });

  it('CA09/CA06: erro na despesa avisa, devolve o botão e mantém os dados', async () => {
    await prepararDespesa(vi.fn(async () => { throw new Error('sem permissão'); }));
    enviar('#form-despesa');
    await harness.aguardarRender(40);

    expect(aberto('modal-despesa-overlay')).toBe(true);
    expect(avisos('error').join(' ')).toContain('sem permissão');
    expect($('#btn-salvar-despesa').textContent).toBe('Salvar Despesa');
    expect($('#btn-salvar-despesa').disabled).toBe(false);
    expect($('#form-despesa-descricao').value).toBe('Leite');
  });

  it('CA05/CA06: metas recusadas pelo banco mostram erro em vez de sucesso', async () => {
    const { supabase } = await abrirAdmin();
    await window.initAdminFinanceiro();
    supabase.from = () => ({ upsert: async () => ({ error: { message: 'negado' } }) });
    enviar('#form-metas');
    await harness.aguardarRender(40);

    expect(avisos('error').join(' ')).toContain('Erro ao salvar metas');
    expect(avisos('success')).toEqual([]);
  });

  it('CA05: gravar colaborador em Usuários avisa o sucesso', async () => {
    const { supabase } = await abrirAdmin();
    await window.loadUsuarios();
    const rpc = vi.fn(async () => ({ data: { id: 'u9' }, error: null }));
    supabase.rpc = rpc;
    harness.clicar('#btn-novo-usuario');
    await harness.aguardarRender();
    harness.preencher('#usuario-nome', 'Ana');
    harness.preencher('#usuario-email', 'ana@teatro.com');
    harness.preencher('#usuario-senha', 'x'.repeat(8));
    $('#usuario-cargo').innerHTML = '<option value="c1">Caixa</option>';
    harness.clicar('#btn-salvar-usuario');
    harness.clicar('#btn-salvar-usuario');
    await harness.aguardarRender(40);

    expect(rpc.mock.calls.filter(c => c[0] === 'admin_create_user')).toHaveLength(1);
    expect(avisos('success').join(' ')).toContain('criado com sucesso');
    expect(aberto('modal-usuario-overlay')).toBe(false);
  });

  it('CA05: gravar cargo em Usuários avisa o sucesso', async () => {
    await abrirAdmin();
    const create = vi.fn(async () => ({}));
    window.cafeteriaDB.cargos.create = create;
    await window.loadUsuarios();
    harness.clicar('#btn-novo-cargo');
    await harness.aguardarRender();
    harness.preencher('#form-cargo input[type="text"]', 'Caixa');
    harness.clicar('#btn-salvar-cargo');
    await harness.aguardarRender(40);

    expect(create).toHaveBeenCalledTimes(1);
    expect(avisos('success').join(' ')).toContain('Novo cargo criado');
    expect(aberto('modal-cargo-overlay')).toBe(false);
  });
});

describe('CAF-000167 RF04/RF05 — descarte e validação', () => {
  async function abrirProduto() {
    const ambiente = await abrirAdmin();
    harness.clicar('#btn-novo-produto');
    await harness.aguardarRender();
    return ambiente;
  }

  it('CA10: com texto digitado pergunta antes de descartar e preserva o texto', async () => {
    await abrirProduto();
    harness.preencher('#produto-nome', 'Mocha');

    for (const fechar of [() => harness.clicar('#modal-produto-close'), () => harness.clicar('#modal-produto-cancel'),
      () => tecla('Escape'), () => harness.clicar('#modal-produto-overlay')]) {
      fechar();
      await harness.aguardarRender();
      expect(aberto('confirm-overlay')).toBe(true);
      expect($('#confirm-title').textContent).toBe('Descartar alterações?');
      expect($('#confirm-cancel').textContent).toBe('Continuar editando');
      harness.clicar('#confirm-cancel');
      await harness.aguardarRender();
      expect(aberto('modal-produto-overlay')).toBe(true);
      expect($('#produto-nome').value).toBe('Mocha');
    }

    harness.clicar('#modal-produto-cancel');
    await harness.aguardarRender();
    harness.clicar('#confirm-ok');
    await harness.aguardarRender();
    expect(aberto('modal-produto-overlay')).toBe(false);
  });

  it('CA11: o que o sistema preenche antes da primeira ação não conta como alteração', async () => {
    await abrirProduto();
    $('#produto-nome').value = 'carregado depois';
    $('#modal-produto-cancel').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    harness.clicar('#modal-produto-cancel');
    await harness.aguardarRender();
    expect(aberto('confirm-overlay')).toBe(false);
    expect(aberto('modal-produto-overlay')).toBe(false);
  });

  it('CA11: sem alteração ou depois de salvo não há pergunta', async () => {
    const { ui } = await abrirProduto();
    harness.clicar('#modal-produto-cancel');
    await harness.aguardarRender();
    expect(aberto('confirm-overlay')).toBe(false);
    expect(aberto('modal-produto-overlay')).toBe(false);

    ui.openModal('modal-produto-overlay');
    harness.preencher('#produto-nome', 'Mocha');
    ui.marcarFormularioLimpo('modal-produto-overlay');
    harness.clicar('#modal-produto-cancel');
    await harness.aguardarRender();
    expect(aberto('confirm-overlay')).toBe(false);
    expect(aberto('modal-produto-overlay')).toBe(false);
  });

  it('CA01: novo item de estoque abre, grava e fecha', async () => {
    await abrirAdmin();
    await window.initAdminEstoque();
    const upsertItem = vi.fn(async () => ({}));
    window.cafeteriaDB.estoque.upsertItem = upsertItem;
    harness.clicar('#btn-novo-estoque-item');
    await harness.aguardarRender();
    expect(aberto('modal-estoque-item-overlay')).toBe(true);
    harness.preencher('#estoque-item-nome', 'Leite');
    harness.clicar('#btn-salvar-estoque-item');
    await harness.aguardarRender(40);

    expect(upsertItem).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Leite' }));
    expect(upsertItem.mock.calls[0][0]).not.toHaveProperty('tipo');
    expect(aberto('modal-estoque-item-overlay')).toBe(false);
  });

  it('CA12: categoria, mesa, usuário, item de estoque, promoção e despesa validam por campo', async () => {
    const { ui } = await abrirAdmin();
    await window.initAdminFinanceiro();
    await window.loadUsuarios();
    await window.initAdminEstoque();
    const submeter = sel => () => $(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const casos = [
      ['modal-cat-overlay', 'cat-nome', () => harness.clicar('#btn-salvar-categoria')],
      ['modal-mesa-overlay', 'mesa-codigo', submeter('#form-mesa')],
      ['modal-usuario-overlay', 'usuario-nome', () => harness.clicar('#btn-salvar-usuario')],
      ['modal-estoque-item-overlay', 'estoque-item-nome', () => harness.clicar('#btn-salvar-estoque-item')],
      ['modal-promocao-overlay', 'promo-nome', submeter('#form-promocao')],
      ['modal-despesa-overlay', 'form-despesa-descricao', submeter('#form-despesa')]
    ];

    for (const [modal, campo, salvar] of casos) {
      ui.openModal(modal);
      const alvo = $(`#${campo}`) || $(`#${modal} input:not([type="hidden"])`);
      alvo.value = '';
      salvar();
      await harness.aguardarRender();
      expect(alvo.getAttribute('aria-invalid'), modal).toBe('true');
      expect(document.getElementById(alvo.getAttribute('aria-describedby')).textContent, modal).not.toBe('');
      ui.closeModal(modal);
    }
  });

  it('CA12/CA13: produto vazio destaca os campos, foca o primeiro e não envia', async () => {
    await abrirProduto();
    const upsert = vi.fn();
    window.cafeteriaDB.products.upsert = upsert;
    harness.clicar('#btn-salvar-produto');
    await harness.aguardarRender();

    for (const id of ['produto-nome', 'produto-categoria', 'produto-preco']) {
      expect($(`#${id}`).getAttribute('aria-invalid'), id).toBe('true');
    }
    expect($('#err-produto-nome').classList.contains('visible')).toBe(true);
    expect(document.activeElement.id).toBe('produto-nome');
    expect(upsert).not.toHaveBeenCalled();

    harness.preencher('#produto-nome', 'Mocha');
    expect($('#produto-nome').hasAttribute('aria-invalid')).toBe(false);
    expect($('#err-produto-nome').classList.contains('visible')).toBe(false);
  });
});

describe('CAF-000167 RF06/RF07 — cartões, menu e endereço', () => {
  it('CA14: linhas das seis listas recebem o rótulo da coluna; mensagem de lista vazia não', async () => {
    await abrirAdmin();
    const tabelas = document.querySelectorAll('table[data-cards]');
    expect(tabelas.length).toBe(6);

    window.renderProdutos();
    await harness.aguardarRender();
    const celulas = $('#produtos-table-body tr').children;
    expect(celulas[0].getAttribute('data-label')).toBe('Nome');
    expect(celulas[2].getAttribute('data-label')).toBe('Preço');

    $('#tbody-despesas').innerHTML = '<tr><td colspan="9">Nenhuma despesa</td></tr>';
    await harness.aguardarRender();
    expect($('#tbody-despesas td').hasAttribute('data-label')).toBe(false);
  });

  it('CA16/CA18: cargo sem financeiro é redirecionado sem carregar o financeiro', async () => {
    const { ui } = await abrirAdmin({ admin: false, permissoes: ['pdv.vender'] });
    const financeiro = vi.fn();
    window.initAdminFinanceiro = financeiro;
    const resumo = vi.fn(async () => ({}));
    window.cafeteriaDB.financeiro.getResumo = resumo;
    window.history.replaceState(null, '', '#financeiro');

    ui.aplicarPermissoesSidebar();
    ui.navigateTo(ui.paginaDoEndereco(), { historico: 'replace' });
    await harness.aguardarRender();

    expect(financeiro).not.toHaveBeenCalled();
    expect(resumo).not.toHaveBeenCalled();
    expect(avisos('warn').join(' ')).toContain('Acesso restrito');
    expect(window.location.hash).not.toBe('#financeiro');
    const grupos = Array.from(document.querySelectorAll('.sidebar__group'));
    const titulos = grupos.map(g => g.querySelector('.sidebar__section-title').textContent);
    expect(titulos).toEqual(['Operação', 'Cardápio', 'Gestão', 'Site', 'Sistema']);
    expect(grupos[2].hidden).toBe(true);
    expect(grupos[4].hidden).toBe(true);
    expect(grupos[0].hidden).toBe(false);
  });

  it('CA17: a aba fica no endereço e "voltar" retorna à anterior', async () => {
    await abrirAdmin();
    harness.clicar('#nav-produtos');
    expect(window.location.hash).toBe('#produtos');
    harness.clicar('#nav-pedidos');
    expect(window.location.hash).toBe('#pedidos');

    // Happy DOM não percorre o histórico: simula o endereço anterior + popstate
    window.history.replaceState(null, '', '#produtos');
    window.dispatchEvent(new Event('popstate'));
    expect($('#page-produtos').classList.contains('active')).toBe(true);
  });

  it('CA17: ao entrar, a aba do endereço é a que abre', async () => {
    window.history.replaceState(null, '', '#produtos');
    const supabase = createSupabaseMock({});
    supabase.auth = {
      ...supabase.auth,
      getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'a@teatro.com', role: 'admin' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } })
    };
    harness = createPageHarness('admin.html', { supabase });
    await harness.carregarScriptsDaPagina(src => !['js/utils/error-reporter.js', 'js/sw-register.js'].includes(src));
    await harness.aguardarRender(80);

    expect($('#page-produtos').classList.contains('active')).toBe(true);
    expect(window.location.hash).toBe('#produtos');
  });
});

describe('CAF-000167 RF08/RF09 — teclado e nomes acessíveis', () => {
  it('CA20: foco preso no modal e devolvido ao botão que abriu', async () => {
    await abrirAdmin();
    const abridor = $('#btn-novo-produto');
    abridor.focus();
    abridor.click();
    await harness.aguardarRender();

    const modal = $('#modal-produto-overlay');
    expect(modal.contains(document.activeElement)).toBe(true);
    const primeiro = document.activeElement;
    tecla('Tab', primeiro, { shiftKey: true });
    expect(modal.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(primeiro);
    tecla('Tab');
    expect(document.activeElement).toBe(primeiro);

    tecla('Escape');
    await harness.aguardarRender();
    expect(document.activeElement).toBe(abridor);
  });

  it('CA19/CA21: chaves continuam focáveis e modal fechado sai da ordem do Tab', () => {
    const css = fs.readFileSync(path.join(rootDir, 'css/admin.css'), 'utf-8');
    expect(css).not.toMatch(/\.toggle input[^{}]*\{[^}]*display:\s*none/);
    expect(css).not.toMatch(/\.badge-check input[^{}]*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.modal-overlay \{[^}]*visibility:\s*hidden/);
    expect(css).toMatch(/\.confirm-overlay \{[^}]*visibility:\s*hidden/);
  });

  it('CA22: botões de ícone informam a ação e o registro', async () => {
    await abrirAdmin();
    window.renderProdutos();
    window.renderCategorias();
    await window.initAdminMesas();
    await harness.aguardarRender();

    const nomes = Array.from(document.querySelectorAll('[aria-label]')).map(b => b.getAttribute('aria-label'));
    expect(nomes).toEqual(expect.arrayContaining([
      'Editar Cappuccino', 'Excluir Cappuccino', 'Editar Cafés', 'Editar mesa M01'
    ]));
  });

  it('CA23: toda variante de botão usada no Admin tem estilo', () => {
    const css = fs.readFileSync(path.join(rootDir, 'css/admin.css'), 'utf-8');
    const fontes = [
      lerAdminHtmlCompleto(rootDir),
      ...fs.readdirSync(path.join(rootDir, 'js/admin')).map(f => fs.readFileSync(path.join(rootDir, 'js/admin', f), 'utf-8'))
    ].join('\n');
    const classes = Array.from(fontes.matchAll(/class="([^"$]*)/g), m => m[1].split(/\s+/)).flat();
    // Variantes de aparência; as demais classes btn-* são só ganchos de script
    const variantes = new Set(classes.filter(c => /^btn--[a-z]|^btn-(sm|small|ghost-small)$/.test(c)));
    expect(variantes.size).toBeGreaterThan(8);
    for (const variante of variantes) {
      expect(css, variante).toContain(`.${variante}`);
    }
  });
});
