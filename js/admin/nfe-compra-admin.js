/* =========================================================
   ADMIN/NFE-COMPRA-ADMIN.JS — Entrada de estoque pelo XML da NF-e (CAF-000155)
   Todo texto vindo do XML ou do banco passa por escapeHtml antes do HTML.
   ========================================================= */

import {
  LIMITE_XML_BYTES, NAO_ESTOCAR, ErroNFe, parseNFe, normalizarCnpj, cnpjValido, formatarCnpj,
  ratearCustos, converterItem, planejarDespesas, fatorPadrao, sugerirInsumo
} from '../utils/nfe-parser.js';

(function () {
  'use strict';

  const admin = window.cafeteriaAdmin;
  if (!admin) return;

  const MODAL = 'modal-nfe-compra-overlay';
  const CHAVE_CNPJ = 'nfe_compra_cnpj';
  const BUCKET = 'nfe-compras';
  const PAGINA = 10;

  const porId = id => document.getElementById(id);
  const esc = valor => window.escapeHtml(valor);
  const reais = centavos => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const decimal = (valor, casas = 4) => Number(valor).toLocaleString('pt-BR', { maximumFractionDigits: casas });
  const dataBR = dia => String(dia).split('-').reverse().join('/');
  const dataHora = iso => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

  let estado = novoEstado();
  let leitura = 0;

  function novoEstado() {
    return { cnpj: '', nota: null, arquivo: null, insumos: [], fornecedor: null, historico: 0 };
  }

  async function lerCnpjCafeteria() {
    const { data, error } = await window.getSupabase()
      .from('configuracoes_sistema').select('valor').eq('chave', CHAVE_CNPJ).maybeSingle();
    if (error) throw error;
    return normalizarCnpj(typeof data?.valor === 'string' ? data.valor : '');
  }

  function mostrarAviso(id, mensagem) {
    const el = porId(id);
    el.textContent = mensagem || '';
    el.hidden = !mensagem;
  }

  function limparPrevia() {
    estado.nota = null;
    estado.arquivo = null;
    estado.fornecedor = null;
    porId('nfe-previa').hidden = true;
    porId('nfe-cabecalho').innerHTML = '';
    porId('nfe-itens').innerHTML = '';
    porId('nfe-despesas').innerHTML = '';
    porId('nfe-ratear').checked = false;
    porId('nfe-vencimento').value = '';
    porId('btn-confirmar-nfe').disabled = true;
    mostrarAviso('nfe-erro', '');
  }

  async function abrir() {
    if (!admin.podeAcessarPagina('financeiro') || !admin.podeAcessarPagina('estoque')) {
      admin.toast('Acesso restrito', 'A importação de NF-e exige acesso ao Estoque e ao Financeiro.', 'warn');
      return;
    }
    leitura++;
    estado = novoEstado();
    limparPrevia();
    porId('nfe-arquivo').value = '';
    porId('nfe-upload').hidden = true;
    porId('nfe-historico-lista').innerHTML = '';
    porId('nfe-historico-mais').hidden = true;
    mostrarAviso('nfe-bloqueio', '');
    admin.openModal(MODAL);

    try {
      estado.cnpj = await lerCnpjCafeteria();
      if (estado.cnpj) {
        porId('nfe-upload').hidden = false;
      } else {
        mostrarAviso('nfe-bloqueio',
          'Importação bloqueada: preencha o CNPJ da cafeteria em Configurações › Compras por NF-e.');
      }
    } catch (err) {
      console.error('Erro ao ler o CNPJ da cafeteria:', err);
      mostrarAviso('nfe-bloqueio', 'Não foi possível ler as configurações. Feche e tente de novo.');
    }
    await carregarHistorico();
  }

  // ── Leitura do arquivo ──────────────────────────────────────────────
  async function lerArquivo(arquivo) {
    const vez = ++leitura;
    limparPrevia();
    if (!arquivo) return;

    try {
      if (arquivo.size > LIMITE_XML_BYTES) throw new ErroNFe('O arquivo passa de 1 MB.');
      const nota = parseNFe(await arquivo.text(), { DOMParser: window.DOMParser });
      if (nota.destinatarioCnpj !== estado.cnpj) {
        throw new ErroNFe(`A nota foi emitida para outro CNPJ (${formatarCnpj(nota.destinatarioCnpj) || 'sem CNPJ'}), não para o da cafeteria.`);
      }

      const [consulta, insumos] = await Promise.all([
        window.getSupabase().rpc('consultar_nfe_compra', {
          p_payload: {
            chave_acesso: nota.chave,
            emitente_cnpj: nota.emitente.cnpj,
            codigos: nota.itens.map(i => i.codigo)
          }
        }),
        window.cafeteriaDB.estoque.allItens()
      ]);
      if (consulta.error) throw consulta.error;
      if (vez !== leitura) return;

      const jaImportada = consulta.data?.ja_importada;
      if (jaImportada) {
        throw new ErroNFe(`Nota já importada em ${dataHora(jaImportada.importado_em)} por ${jaImportada.importado_por_nome || 'usuário removido'}.`);
      }

      estado.nota = nota;
      estado.arquivo = arquivo;
      estado.insumos = insumos || [];
      estado.fornecedor = consulta.data?.fornecedor || null;
      renderPrevia(consulta.data?.mapa || []);
    } catch (err) {
      if (vez !== leitura) return;
      console.warn('NF-e recusada:', err);
      porId('nfe-arquivo').value = '';
      mostrarAviso('nfe-erro', err instanceof ErroNFe ? err.message : `Não foi possível ler a nota: ${err.message || err}`);
    }
  }

  function ligacaoInicial(item, mapa) {
    const salvo = mapa.find(m => m.codigo_produto === item.codigo);
    if (salvo?.nao_estocar) return { destino: NAO_ESTOCAR, fator: '', nota: 'Lembrado: não estocar.' };
    if (salvo) {
      const insumo = estado.insumos.find(i => String(i.id) === String(salvo.estoque_item_id));
      if (insumo) {
        const mudou = salvo.unidade_nota && salvo.unidade_nota !== item.unidade;
        return {
          destino: String(insumo.id),
          fator: mudou ? '' : Number(salvo.fator_conversao),
          nota: mudou
            ? `A unidade da nota mudou de ${salvo.unidade_nota} para ${item.unidade}: confira o fator.`
            : 'Ligação memorizada deste fornecedor.'
        };
      }
    }
    const sugestao = sugerirInsumo(item, estado.insumos);
    if (!sugestao) return { destino: '', fator: '', nota: '' };
    const insumo = estado.insumos.find(i => i.id === sugestao.id);
    return {
      destino: String(sugestao.id),
      fator: fatorPadrao(item.unidade, insumo.unidade),
      nota: `Sugestão por ${sugestao.motivo}: confira antes de confirmar.`
    };
  }

  function renderPrevia(mapa) {
    const { nota, fornecedor } = estado;
    const resumo = [
      ['Emitente', nota.emitente.nome],
      ['CNPJ', formatarCnpj(nota.emitente.cnpj)],
      ['Número / série', `${nota.numero} / ${nota.serie}`],
      ['Emissão', dataBR(nota.dataEmissao)],
      ['Total', reais(nota.totalCentavos)],
      ['Fornecedor', fornecedor ? fornecedor.nome : 'Novo: será cadastrado ao confirmar'],
      ['Chave de acesso', nota.chave]
    ];
    porId('nfe-cabecalho').innerHTML =
      `<dl class="nfe-resumo">${resumo.map(([t, v]) => `<div><dt>${t}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`
      + (nota.semProtocolo ? '<p class="nfe-aviso">Este XML não traz o protocolo de autorização da SEFAZ. Confira se é a nota final.</p>' : '');

    const ligacoes = nota.itens.map(item => ligacaoInicial(item, mapa));
    porId('nfe-itens').innerHTML = nota.itens.map((item, idx) => {
      const ligacao = ligacoes[idx];
      const opcoes = estado.insumos
        .filter(i => i.ativo !== false || String(i.id) === ligacao.destino)
        .map(i => `<option value="${esc(i.id)}">${esc(i.nome)} (${esc(i.unidade)})${i.ativo === false ? ' - desativado' : ''}</option>`)
        .join('');
      const lotes = item.lotes
        .map(l => `lote ${l.lote || 's/n'}${l.validade ? `, val. ${dataBR(l.validade)}` : ''}`)
        .join('; ');
      return `
        <div class="nfe-item" data-idx="${idx}">
          <div class="nfe-item__titulo">${item.n}. ${esc(item.descricao)}</div>
          <div class="nfe-item__dados">Cód. ${esc(item.codigo)} • ${decimal(item.quantidade)} ${esc(item.unidade)} × ${decimal(item.valorUnitario)} = ${reais(item.valorCentavos)}${lotes ? ` • ${esc(lotes)}` : ''}</div>
          <div class="nfe-item__ligacao">
            <select class="field__select nfe-item__insumo" aria-label="Insumo do item ${item.n}">
              <option value="">Escolha o insumo...</option>
              <option value="${NAO_ESTOCAR}">Não estocar (só despesa)</option>
              ${opcoes}
            </select>
            <input class="field__input nfe-item__fator" type="number" min="0.0001" step="any" value="${esc(ligacao.fator)}"
              placeholder="Fator" aria-label="Fator de conversão do item ${item.n}: quantas unidades do estoque há em 1 ${esc(item.unidade)}" />
          </div>
          <div class="nfe-item__previa" aria-live="polite"></div>
          ${ligacao.nota ? `<div class="nfe-item__previa">${esc(ligacao.nota)}</div>` : ''}
        </div>`;
    }).join('');
    linhas().forEach((linha, idx) => { linha.querySelector('.nfe-item__insumo').value = ligacoes[idx].destino; });

    porId('nfe-campo-vencimento').hidden = nota.duplicatas.length > 0;
    porId('nfe-vencimento').value = nota.dataEmissao;
    porId('nfe-previa').hidden = false;
    porId('btn-confirmar-nfe').disabled = false;
    atualizarContas();
  }

  // ── Contas da prévia ────────────────────────────────────────────────
  function linhas() {
    return Array.from(porId('nfe-itens').querySelectorAll('.nfe-item'));
  }

  function escolhas() {
    const { nota } = estado;
    const custos = ratearCustos(nota.itens, nota.totalCentavos, porId('nfe-ratear').checked);
    return linhas().map((linha, idx) => {
      const item = nota.itens[idx];
      const destino = linha.querySelector('.nfe-item__insumo').value;
      const fator = linha.querySelector('.nfe-item__fator').value;
      const naoEstocar = destino === NAO_ESTOCAR;
      const insumo = naoEstocar ? null : estado.insumos.find(i => String(i.id) === destino) || null;
      return {
        linha, item, naoEstocar, insumo, custoCentavos: custos[idx],
        conversao: insumo ? converterItem(item.quantidade, fator, custos[idx]) : null
      };
    });
  }

  function atualizarContas() {
    if (!estado.nota) return;
    escolhas().forEach(({ linha, naoEstocar, insumo, conversao }) => {
      linha.classList.remove('nfe-item--erro');
      linha.querySelector('.nfe-item__fator').disabled = naoEstocar;
      const previa = linha.querySelector('.nfe-item__previa');
      let mensagem = '';
      if (naoEstocar) mensagem = 'Entra só no valor da despesa.';
      else if (!insumo) mensagem = 'Falta escolher o insumo.';
      else if (!conversao) mensagem = `Informe quantos ${insumo.unidade} há em 1 unidade da nota.`;
      else {
        mensagem = `Entrada: ${decimal(conversao.quantidade, 3)} ${insumo.unidade} a ${conversao.custoUnitario.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 })}/${insumo.unidade}`;
      }
      previa.textContent = mensagem;
      previa.classList.toggle('nfe-item__previa--alerta', !naoEstocar && !conversao);
    });

    const plano = planoDespesas();
    porId('nfe-despesas').innerHTML = plano.erro
      ? `<p class="nfe-aviso nfe-aviso--erro">${esc(plano.erro)}</p>`
      : `<h4 class="nfe-subtitulo">Contas a pagar (${plano.parcelas.length})</h4><ul class="nfe-parcelas">${
        plano.parcelas.map(p => `<li>${reais(p.valorCentavos)} com vencimento em ${esc(dataBR(p.vencimento))}</li>`).join('')}</ul>`;
  }

  function planoDespesas() {
    const { nota } = estado;
    return planejarDespesas({
      totalCentavos: nota.totalCentavos,
      duplicatas: nota.duplicatas,
      dataEmissao: nota.dataEmissao,
      vencimentoAvista: porId('nfe-vencimento').value
    });
  }

  // ── Confirmação ─────────────────────────────────────────────────────
  function montarPayload(selecao, xmlPath) {
    const { nota } = estado;
    return {
      chave_acesso: nota.chave,
      numero: nota.numero,
      serie: nota.serie,
      data_emissao: nota.dataEmissao,
      emitente: nota.emitente,
      destinatario_cnpj: nota.destinatarioCnpj,
      total_centavos: nota.totalCentavos,
      total_produtos_centavos: nota.totalProdutosCentavos,
      duplicatas: nota.duplicatas.map(d => ({ vencimento: d.vencimento, valor_centavos: d.valorCentavos })),
      vencimento_avista: porId('nfe-vencimento').value || null,
      ratear: porId('nfe-ratear').checked,
      criar_fornecedor: !estado.fornecedor,
      xml_path: xmlPath,
      itens: selecao.map(({ item, naoEstocar, insumo, conversao }) => ({
        n: item.n,
        codigo: item.codigo,
        ean: item.ean,
        descricao: item.descricao,
        unidade: item.unidade,
        quantidade: item.quantidade,
        valor_centavos: item.valorCentavos,
        compoe_total: item.compoeTotal,
        lotes: item.lotes,
        nao_estocar: naoEstocar,
        estoque_item_id: naoEstocar ? null : insumo.id,
        fator: naoEstocar ? null : conversao.fator
      }))
    };
  }

  async function confirmar() {
    if (!estado.nota) return;
    mostrarAviso('nfe-erro', '');
    const selecao = escolhas();
    const pendentes = selecao.filter(s => !s.naoEstocar && !s.conversao);
    if (pendentes.length) {
      pendentes.forEach(s => s.linha.classList.add('nfe-item--erro'));
      mostrarAviso('nfe-erro', `Faltam insumo ou fator em ${pendentes.length} item(ns): ligue-os ou marque "Não estocar".`);
      pendentes[0].linha.querySelector('select').focus();
      return;
    }
    const plano = planoDespesas();
    if (plano.erro) {
      mostrarAviso('nfe-erro', plano.erro);
      return;
    }

    const estocados = selecao.filter(s => !s.naoEstocar).length;
    const ok = await admin.confirm({
      icon: '📥',
      title: 'Confirmar entrada da nota?',
      msg: `${estado.fornecedor ? '' : `O fornecedor ${estado.nota.emitente.nome} (${formatarCnpj(estado.nota.emitente.cnpj)}) será cadastrado. `}`
        + `${estocados} item(ns) entram no estoque e ${plano.parcelas.length} conta(s) a pagar somam ${reais(estado.nota.totalCentavos)}.`,
      okLabel: 'Confirmar entrada',
      okClass: 'btn--primary'
    });
    if (!ok || !estado.nota) return;

    await admin.comBotaoOcupado(porId('btn-confirmar-nfe'), () => gravar(selecao), 'Importando...');
  }

  async function gravar(selecao) {
    const storage = window.getSupabase().storage.from(BUCKET);
    const caminho = `${estado.nota.chave}/${Date.now()}.xml`;
    let anexado = false;
    try {
      // Mesmos bytes, com o tipo que o bucket aceita (alguns sistemas não informam o tipo do .xml)
      const xml = new Blob([estado.arquivo], { type: 'application/xml' });
      const envio = await storage.upload(caminho, xml, { contentType: 'application/xml', upsert: false });
      if (envio.error) throw envio.error;
      anexado = true;

      const { data, error } = await window.getSupabase()
        .rpc('importar_nfe_compra', { p_payload: montarPayload(selecao, caminho) });
      if (error) throw error;

      admin.closeModal(MODAL);
      admin.toast('NF-e importada',
        `${data?.itens_estocados ?? 0} item(ns) no estoque e ${data?.despesas ?? 0} conta(s) a pagar lançada(s).`, 'success');
      await window.initAdminEstoque?.();
    } catch (err) {
      console.error('Erro ao importar NF-e:', err);
      if (anexado) await storage.remove([caminho]).catch(() => {});
      const n = /^item:(\d+)$/.exec(err.details || '')?.[1];
      const comProblema = n && selecao.find(s => String(s.item.n) === n);
      if (comProblema) {
        comProblema.linha.classList.add('nfe-item--erro');
        comProblema.linha.scrollIntoView?.({ block: 'center' });
      }
      mostrarAviso('nfe-erro', `Nada foi gravado. ${err.message || err}`);
    }
  }

  // ── Notas importadas e estorno ──────────────────────────────────────
  async function carregarHistorico() {
    const inicio = estado.historico;
    const lista = porId('nfe-historico-lista');
    const { data, error } = await window.getSupabase()
      .from('nfe_compras')
      .select('id, numero, serie, emitente_nome, total_centavos, importado_em, importado_por_nome, estornado_em, motivo_estorno')
      .order('importado_em', { ascending: false })
      .range(inicio, inicio + PAGINA - 1);
    if (error) {
      console.error('Erro ao listar notas importadas:', error);
      lista.innerHTML = '<p class="hint">Não foi possível listar as notas importadas.</p>';
      return;
    }
    const notas = data || [];
    if (!inicio) lista.innerHTML = notas.length ? '' : '<p class="hint">Nenhuma nota importada ainda.</p>';
    lista.insertAdjacentHTML('beforeend', notas.map(n => `
      <div class="nfe-historico__linha">
        <span>NF-e ${esc(n.numero)}/${esc(n.serie)} • ${esc(n.emitente_nome)} • ${reais(n.total_centavos)}<br>
          Importada em ${esc(dataHora(n.importado_em))} por ${esc(n.importado_por_nome || 'usuário removido')}${
            n.estornado_em ? `<br>Estornada: ${esc(n.motivo_estorno)}` : ''}</span>
        ${n.estornado_em ? '' : `<button type="button" class="btn btn--ghost btn-sm nfe-estornar" data-id="${esc(n.id)}" data-nota="${esc(n.numero)}">Estornar</button>`}
      </div>`).join(''));
    estado.historico = inicio + notas.length;
    porId('nfe-historico-mais').hidden = notas.length < PAGINA;
  }

  async function estornar(id, numeroNota) {
    const motivo = await admin.prompt({
      title: `Estornar a NF-e ${numeroNota}`,
      msg: 'Informe o motivo. O estoque recebe saídas de ajuste e as contas ainda não pagas são canceladas.',
      placeholder: 'Ex.: mercadoria devolvida',
      okLabel: 'Estornar'
    });
    if (motivo === null) return;
    if (motivo.trim().length < 3) {
      admin.toast('Atenção', 'Informe o motivo do estorno.', 'warn');
      return;
    }
    const { data, error } = await window.getSupabase()
      .rpc('estornar_importacao_nfe', { p_nfe_compra_id: id, p_motivo: motivo.trim() });
    if (error) {
      console.error('Erro ao estornar NF-e:', error);
      admin.toast('Erro', error.message || 'Não foi possível estornar.', 'error');
      return;
    }
    const pagas = data?.despesas_pagas_mantidas
      ? ` ${data.despesas_pagas_mantidas} conta(s) já paga(s) foram mantidas.` : '';
    admin.toast('Importação estornada', `${data?.despesas_canceladas ?? 0} conta(s) em aberto cancelada(s).${pagas}`, 'success');
    estado.historico = 0;
    await carregarHistorico();
    await window.initAdminEstoque?.();
  }

  // ── Configuração do CNPJ ────────────────────────────────────────────
  window.renderConfigNfeCompra = async function () {
    const campo = porId('config-nfe-compra-cnpj');
    if (!campo || !window.getSupabase?.()) return;
    try {
      const cnpj = await lerCnpjCafeteria();
      campo.value = cnpj ? formatarCnpj(cnpj) : '';
    } catch (err) {
      console.warn('Erro ao carregar o CNPJ das compras:', err);
    }
  };

  async function salvarCnpj() {
    const campo = porId('config-nfe-compra-cnpj');
    const cnpj = normalizarCnpj(campo.value);
    if (!admin.validarCampos([
      { id: campo.id, valido: !campo.value.trim() || cnpjValido(cnpj), mensagem: 'CNPJ inválido: confira os 14 caracteres.' }
    ])) return;

    await admin.comBotaoOcupado(porId('btn-salvar-config-nfe-compra'), async () => {
      const { error } = await window.getSupabase().from('configuracoes_sistema')
        .upsert({ chave: CHAVE_CNPJ, valor: cnpj, updated_at: new Date().toISOString() });
      if (error) {
        console.error('Erro ao salvar o CNPJ:', error);
        admin.toast('Erro', 'Não foi possível salvar o CNPJ.', 'error');
        return;
      }
      campo.value = cnpj ? formatarCnpj(cnpj) : '';
      admin.toast('Sucesso', cnpj ? 'CNPJ salvo. A importação de NF-e está liberada.' : 'CNPJ removido: a importação de NF-e ficou bloqueada.', 'success');
    });
  }

  porId('btn-estoque-importar-nfe')?.addEventListener('click', abrir);
  porId('btn-salvar-config-nfe-compra')?.addEventListener('click', salvarCnpj);
  porId('nfe-arquivo')?.addEventListener('change', e => lerArquivo(e.target.files?.[0]));
  porId('nfe-itens')?.addEventListener('change', e => {
    // Ao trocar o insumo, o fator volta ao óbvio pela unidade (ou fica em branco)
    if (e.target.matches('.nfe-item__insumo') && estado.nota) {
      const linha = e.target.closest('.nfe-item');
      const item = estado.nota.itens[Number(linha.dataset.idx)];
      const insumo = estado.insumos.find(i => String(i.id) === e.target.value);
      linha.querySelector('.nfe-item__fator').value = insumo ? fatorPadrao(item.unidade, insumo.unidade) : '';
    }
    atualizarContas();
  });
  porId('nfe-itens')?.addEventListener('input', atualizarContas);
  porId('nfe-ratear')?.addEventListener('change', atualizarContas);
  porId('nfe-vencimento')?.addEventListener('change', atualizarContas);
  porId('btn-confirmar-nfe')?.addEventListener('click', confirmar);
  porId('nfe-historico-mais')?.addEventListener('click', carregarHistorico);
  porId('nfe-historico-lista')?.addEventListener('click', e => {
    const botao = e.target.closest('.nfe-estornar');
    if (botao) estornar(botao.dataset.id, botao.dataset.nota);
  });
})();
