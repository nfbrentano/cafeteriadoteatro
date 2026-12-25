/**
 * js/vale.js — consulta pública de saldo do vale-presente (CAF-000148)
 */
(function () {
  'use strict';

  const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const SITUACOES = { cancelado: 'Vale cancelado.', vencido: 'Vale vencido.', usado: 'Vale já usado por inteiro.' };

  function dispositivo() {
    try {
      let id = localStorage.getItem('cafeteria_vale_dispositivo');
      if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem('cafeteria_vale_dispositivo', id);
      }
      return id;
    } catch (_) {
      return null;
    }
  }

  async function consultar(codigo) {
    const saida = document.getElementById('vale-resultado');
    saida.textContent = 'Consultando...';
    const { data, error } = await window.cafeteriaSupabase.rpc('consultar_vale', {
      p_codigo: codigo,
      p_dispositivo: dispositivo()
    });
    if (error) {
      saida.textContent = 'Não foi possível consultar agora. Tente de novo.';
    } else if (data.bloqueado) {
      saida.textContent = 'Muitas tentativas. Aguarde um minuto.';
    } else if (!data.encontrado) {
      saida.textContent = 'Código não encontrado. Confira e tente de novo.';
    } else {
      const validade = String(data.validade).split('-').reverse().join('/');
      saida.textContent = `${SITUACOES[data.situacao] || `Saldo: ${reais(data.saldo)}.`} Validade: ${validade}.`;
    }
  }

  function init() {
    const form = document.getElementById('form-vale');
    const campo = document.getElementById('vale-codigo');
    if (!form || !campo) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      consultar(campo.value);
    });
    const codigo = new URLSearchParams(window.location.search).get('c');
    if (codigo) {
      campo.value = codigo.slice(0, 20);
      consultar(campo.value);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
