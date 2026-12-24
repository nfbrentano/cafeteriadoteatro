/* =========================================================
   DISPLAY.JS — Display do cliente no balcão (CAF-000145)
   Somente leitura e sem login: recebe o estado completo do PDV pareado.
   Nada do pedido é gravado no aparelho; só o token do pareamento.
   ========================================================= */

import { conectarCanal, criarReceptor } from './utils/display-sync.js';
import { setupAutoWakeLock } from './utils/wake-lock.js';

export const CHAVE_TOKEN = 'cafeteria_display_token';
export const TEMPOS = Object.freeze({
  repousoMs: 30000,
  semSinalMs: 12000,
  validarMs: 20000,
  cadastroOciosoMs: 60000
});

const reais = (cents) => `R$ ${(Number(cents || 0) / 100).toFixed(2).replace('.', ',')}`;

const MOTIVOS = {
  CODIGO_INVALIDO: 'Código inválido ou expirado. Peça um novo no Admin.',
  MUITAS_TENTATIVAS: 'Muitas tentativas. Aguarde alguns minutos.',
  TELEFONE_INVALIDO: 'Confira o celular: DDD e número.',
  SEM_PDV: 'O cadastro está indisponível agora. Fale com o atendente.',
  PROCURE_O_ATENDENTE: 'Fale com o atendente para concluir o cadastro.'
};

export function iniciarDisplayCliente() {
  const byId = (id) => document.getElementById(id);
  const sb = () => window.getSupabase();
  const receptor = criarReceptor();

  let token = localStorage.getItem(CHAVE_TOKEN);
  let canal = null;
  let link = null;
  let estado = null;
  let ultimoSinal = 0;
  let relogios = { repouso: null, cadastro: null };
  let tela = null;

  function mostrar(nome) {
    tela = nome;
    ['pareamento', 'negado', 'repouso', 'pedido', 'pagamento', 'final'].forEach((t) => {
      byId(`tela-${t}`).hidden = t !== nome;
    });
  }

  const elemento = (tag, texto, classe) => {
    const el = document.createElement(tag);
    if (texto !== undefined) el.textContent = texto;
    if (classe) el.className = classe;
    return el;
  };

  // ── Telas ───────────────────────────────────────────────────────────
  function renderDestaques(destaques) {
    byId('destaques').replaceChildren(...(destaques || []).map((d) => {
      const li = elemento('li');
      li.append(elemento('strong', d.nome), elemento('span', d.descricao || ''), elemento('b', reais(Math.round(Number(d.preco) * 100))));
      return li;
    }));
  }

  function renderPedido(dados) {
    byId('itens').replaceChildren(...(dados.itens || []).map((item) => {
      const li = elemento('li');
      const descricao = elemento('div', `${item.quantidade}x ${item.nome}`);
      (item.detalhes || []).forEach((d) => descricao.append(elemento('small', d)));
      li.append(descricao, elemento('span', reais(item.totalCents), 'valor'));
      return li;
    }));
    byId('pedido-vazio').hidden = dados.fase !== 'vazio';

    const linhas = [];
    const linha = (rotulo, valor) => {
      const div = elemento('div');
      div.append(elemento('dt', rotulo), elemento('dd', valor));
      linhas.push(div);
    };
    if (dados.fase !== 'vazio') {
      linha('Subtotal', reais(dados.subtotalCents));
      (dados.descontos || []).forEach((d) => linha(d.rotulo, `- ${reais(d.valorCents)}`));
      if (dados.taxaCents > 0) linha('Taxa de serviço', reais(dados.taxaCents));
      if (dados.jaPagoCents > 0) linha('Já pago', `- ${reais(dados.jaPagoCents)}`);
      if (dados.trocoCents > 0) linha('Troco', reais(dados.trocoCents));
    }
    byId('resumo').replaceChildren(...linhas);
    byId('total-valor').textContent = reais(dados.totalCents);

    const cliente = dados.cliente;
    byId('cliente-box').hidden = !cliente;
    if (cliente) {
      byId('cliente-nome').textContent = [`Olá, ${cliente.primeiroNome}!`, cliente.telefone].filter(Boolean).join(' ');
      byId('cliente-saldo').textContent = cliente.saldoCents === null ? '' : `Seu saldo: ${reais(cliente.saldoCents)}`;
      byId('cliente-ganha').textContent = cliente.ganhaCents > 0 ? `Você ganha ${reais(cliente.ganhaCents)} de cashback` : '';
    }
    byId('btn-cadastro').hidden = !dados.convidarCadastro;
  }

  function renderPagamento(dados) {
    byId('pix-valor').textContent = reais(dados.pix.valorCents);
    byId('pix-qr').innerHTML = window.cafeteriaPix?.gerarQrSvg(dados.pix.payload, 6, 2) || '';
    byId('pix-total-conta').textContent = dados.totalCents !== dados.pix.valorCents
      ? `Total da conta: ${reais(dados.totalCents)}`
      : '';
  }

  function renderFinal(final) {
    byId('final-forma').textContent = final?.formas?.length ? `Pagamento: ${final.formas.join(' + ')}` : '';
    byId('final-total').textContent = reais(final?.totalCents);
    byId('final-troco').textContent = final?.trocoCents > 0 ? `Troco: ${reais(final.trocoCents)}` : '';
  }

  function agendarRepouso() {
    if (relogios.repouso) return;
    relogios.repouso = setTimeout(() => {
      relogios.repouso = null;
      mostrar('repouso');
    }, TEMPOS.repousoMs);
  }

  function cancelarRepouso() {
    clearTimeout(relogios.repouso);
    relogios.repouso = null;
  }

  function aplicarEstado(novo) {
    estado = novo;
    if (!novo.convidarCadastro) fecharCadastro();

    if (novo.fase === 'pagamento' && novo.pix) {
      cancelarRepouso();
      renderPagamento(novo);
      mostrar('pagamento');
    } else if (novo.fase === 'carrinho') {
      cancelarRepouso();
      renderPedido(novo);
      mostrar('pedido');
    } else if (novo.fase === 'concluido') {
      renderFinal(novo.final);
      if (tela !== 'final') {
        cancelarRepouso();
        mostrar('final');
      }
      agendarRepouso();
    } else if (tela === 'pedido' || tela === 'pagamento') {
      // Sem carrinho: a tela esvazia na hora e o repouso entra depois de 30 s
      renderPedido(novo);
      mostrar('pedido');
      agendarRepouso();
    } else if (tela !== 'final' && tela !== 'repouso') {
      mostrar('repouso');
    }
  }

  // ── Sinal do PDV ────────────────────────────────────────────────────
  function aviso(semConexao) {
    byId('aviso-conexao').hidden = !semConexao;
  }

  function aoReceber(msg) {
    if (!receptor.aceitar(msg)) return;
    ultimoSinal = Date.now();
    aviso(false);
    aplicarEstado(msg.estado);
  }

  const pedirEstado = () => link?.enviar({ t: 'pedir_estado' });

  // Sem sinal, nada do carrinho antigo fica na tela (sem itens fantasmas)
  function vigiar() {
    if (!link || Date.now() - ultimoSinal < TEMPOS.semSinalMs) return;
    aviso(true);
    if (estado) {
      estado = null;
      receptor.reiniciar();
      cancelarRepouso();
      fecharCadastro();
      byId('itens').replaceChildren();
      byId('pix-qr').replaceChildren();
      mostrar('repouso');
    }
    pedirEstado();
  }

  // ── Sessão ──────────────────────────────────────────────────────────
  function desconectar() {
    link?.fechar();
    link = null;
    canal = null;
    estado = null;
    receptor.reiniciar();
    cancelarRepouso();
    fecharCadastro();
    byId('itens').replaceChildren();
    byId('pix-qr').replaceChildren();
    byId('cliente-box').hidden = true;
  }

  function negar() {
    desconectar();
    token = null;
    localStorage.removeItem(CHAVE_TOKEN);
    aviso(false);
    mostrar('negado');
  }

  async function validar() {
    if (!token) return;
    const usado = token;
    try {
      const { data, error } = await sb().rpc('validar_sessao_display', { p_token: usado });
      if (usado !== token) return;
      if (error) throw error;
      if (!data?.valido) {
        negar();
        return;
      }
      renderDestaques(data.destaques);
      if (tela === null || tela === 'pareamento' || tela === 'negado') mostrar('repouso');
      if (data.canal !== canal) {
        link?.fechar();
        canal = data.canal;
        ultimoSinal = Date.now();
        link = conectarCanal(canal, { supabase: sb(), aoReceber, aoConectar: pedirEstado });
        pedirEstado();
      }
    } catch (err) {
      console.warn('[Display] Sem conexão para validar a sessão:', err);
      if (tela === null) mostrar('repouso');
      aviso(true);
    }
  }

  async function parear(evento) {
    evento.preventDefault();
    const codigo = byId('codigo-pareamento').value.replace(/\D/g, '');
    const msg = byId('pareamento-msg');
    if (codigo.length !== 6) {
      msg.textContent = 'Digite os 6 dígitos.';
      return;
    }
    msg.textContent = '';
    try {
      const { data, error } = await sb().rpc('parear_display', { p_codigo: codigo });
      if (error) throw error;
      if (!data?.sucesso) {
        msg.textContent = MOTIVOS[data?.motivo] || MOTIVOS.CODIGO_INVALIDO;
        return;
      }
      token = data.token;
      localStorage.setItem(CHAVE_TOKEN, token);
      byId('codigo-pareamento').value = '';
      await validar();
    } catch (err) {
      console.warn('[Display] Falha ao parear:', err);
      msg.textContent = 'Sem conexão. Tente de novo.';
    }
  }

  // ── Cadastro pelo próprio cliente ───────────────────────────────────
  function fecharCadastro() {
    clearTimeout(relogios.cadastro);
    byId('cadastro').hidden = true;
    byId('form-cadastro').reset();
    byId('cadastro-aceite').checked = false;
    byId('cadastro-msg').textContent = '';
    byId('btn-cadastro-enviar').disabled = false;
  }

  // O celular digitado não fica na tela para o próximo cliente
  function adiarFechamentoDoCadastro() {
    clearTimeout(relogios.cadastro);
    relogios.cadastro = setTimeout(fecharCadastro, TEMPOS.cadastroOciosoMs);
  }

  function abrirCadastro() {
    fecharCadastro();
    byId('cadastro').hidden = false;
    adiarFechamentoDoCadastro();
    byId('cadastro-telefone').focus();
  }

  async function cadastrar(evento) {
    evento.preventDefault();
    const msg = byId('cadastro-msg');
    const telefone = byId('cadastro-telefone').value.replace(/\D/g, '');
    if (telefone.length < 10 || telefone.length > 11) {
      msg.textContent = MOTIVOS.TELEFONE_INVALIDO;
      return;
    }
    const botao = byId('btn-cadastro-enviar');
    botao.disabled = true;
    msg.textContent = '';
    try {
      const { data, error } = await sb().rpc('registrar_cliente_display', {
        p_token: token,
        p_telefone: telefone,
        p_nome: byId('cadastro-nome').value.trim() || null,
        p_aceita_contato: byId('cadastro-aceite').checked
      });
      if (error) throw error;
      if (!data?.sucesso) {
        if (data?.motivo === 'NAO_AUTORIZADO') {
          negar();
          return;
        }
        msg.textContent = MOTIVOS[data?.motivo] || 'Não foi possível cadastrar.';
        botao.disabled = false;
        return;
      }
      fecharCadastro();
      byId('btn-cadastro').hidden = true;
      link?.enviar({ t: 'cadastro' });
    } catch (err) {
      console.warn('[Display] Falha no cadastro:', err);
      msg.textContent = 'Sem conexão. Tente de novo.';
      botao.disabled = false;
    }
  }

  byId('form-pareamento').addEventListener('submit', parear);
  byId('btn-parear-novamente').addEventListener('click', () => mostrar('pareamento'));
  byId('btn-cadastro').addEventListener('click', abrirCadastro);
  byId('btn-cadastro-fechar').addEventListener('click', fecharCadastro);
  byId('form-cadastro').addEventListener('submit', cadastrar);
  byId('form-cadastro').addEventListener('input', adiarFechamentoDoCadastro);

  const aoVoltarRede = () => { validar(); pedirEstado(); };
  const aoCairRede = () => aviso(true);
  window.addEventListener('online', aoVoltarRede);
  window.addEventListener('offline', aoCairRede);

  const vigia = setInterval(vigiar, 1000);
  const revalidacao = setInterval(validar, TEMPOS.validarMs);
  setupAutoWakeLock({ defaultActive: true });

  if (token) validar();
  else mostrar('pareamento');

  return {
    parar() {
      clearInterval(vigia);
      clearInterval(revalidacao);
      window.removeEventListener('online', aoVoltarRede);
      window.removeEventListener('offline', aoCairRede);
      desconectar();
    }
  };
}

if (typeof document !== 'undefined' && document.getElementById('display-app')) {
  window.cafeteriaDisplay = iniciarDisplayCliente();
}
