// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPageHarness } from './helpers/page-harness.js';
import {
  LOCAL_CAFETERIA,
  MODOS_TRANSPORTE,
  MENSAGEM_COPIADO,
  MENSAGEM_FALHA_COPIA,
  normalizarModo,
  montarUrlRota,
  copiarEndereco,
  iniciarComoChegar
} from '../js/utils/como-chegar.js';

const lerParams = (url) => new URL(url).searchParams;

describe('CAF-000162 — "Como chegar" com rota direta no Google Maps', () => {
  describe('montarUrlRota (RF01, RF02, RF04)', () => {
    it('CA01: usa a URL de rotas oficial, destino na cafeteria e sem origin', () => {
      const url = montarUrlRota();
      expect(url.startsWith('https://www.google.com/maps/dir/?api=1')).toBe(true);
      const p = lerParams(url);
      expect(p.get('api')).toBe('1');
      expect(p.get('destination')).toContain('Cafeteria do Teatro');
      expect(p.get('destination')).toContain('Rua Avelino Tallini, 171');
      expect(p.get('destination')).toContain('Lajeado');
      expect(p.has('origin')).toBe(false);
      expect(p.has('travelmode')).toBe(false);
      expect(p.has('destination_place_id')).toBe(false);
    });

    it('CA03: inclui destination_place_id apenas quando o placeId está preenchido', () => {
      const comPlace = montarUrlRota({ local: { ...LOCAL_CAFETERIA, placeId: 'ChIJteste123' } });
      expect(lerParams(comPlace).get('destination_place_id')).toBe('ChIJteste123');

      for (const vazio of [null, undefined, '']) {
        const url = montarUrlRota({ local: { ...LOCAL_CAFETERIA, placeId: vazio } });
        expect(lerParams(url).has('destination_place_id')).toBe(false);
      }
    });

    it('CA05: aplica travelmode para cada meio de transporte válido', () => {
      expect(MODOS_TRANSPORTE).toEqual(['driving', 'walking', 'transit']);
      for (const modo of MODOS_TRANSPORTE) {
        expect(lerParams(montarUrlRota({ modo })).get('travelmode')).toBe(modo);
      }
    });

    it('CA06: descarta modos inválidos em vez de enviar valor desconhecido', () => {
      for (const invalido of ['teletransporte', 'DRIVING', '', null, undefined, 42, {}]) {
        expect(normalizarModo(invalido)).toBeNull();
        expect(lerParams(montarUrlRota({ modo: invalido })).has('travelmode')).toBe(false);
      }
    });

    it('RNF03: codifica caracteres especiais do destino com segurança', () => {
      const url = montarUrlRota({ local: { ...LOCAL_CAFETERIA, nome: 'Café & Cia "#1"', enderecoLinha: 'Rua X?y=1' } });
      const p = lerParams(url);
      expect(p.get('destination')).toBe('Café & Cia "#1", Rua X?y=1');
      expect(p.get('api')).toBe('1');
      expect([...p.keys()]).toEqual(['api', 'destination']);
    });
  });

  describe('copiarEndereco (RF05)', () => {
    it('CA07: escreve o endereço completo e devolve true', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      await expect(copiarEndereco(undefined, { writeText })).resolves.toBe(true);
      expect(writeText).toHaveBeenCalledWith(LOCAL_CAFETERIA.enderecoCompleto);
      expect(LOCAL_CAFETERIA.enderecoCompleto).toBe(
        'Cafeteria do Teatro — Teatro da Univates, Rua Avelino Tallini, 171 — Universitário, Lajeado - RS, 95914-014'
      );
    });

    it('CA08: devolve false sem Clipboard API, sem writeText ou quando a escrita é rejeitada', async () => {
      await expect(copiarEndereco('x', null)).resolves.toBe(false);
      await expect(copiarEndereco('x', {})).resolves.toBe(false);
      const writeText = vi.fn().mockRejectedValue(new DOMException('negado', 'NotAllowedError'));
      await expect(copiarEndereco('x', { writeText })).resolves.toBe(false);
    });
  });

  describe('Seção #chegar da home (integração com index.html real)', () => {
    let harness;
    let gtag;

    beforeEach(() => {
      globalThis.__COMO_CHEGAR_SEM_AUTOINIT__ = true;
      harness = createPageHarness('index.html');
      gtag = vi.fn();
      window.gtag = gtag;
    });

    afterEach(() => {
      harness.cleanup();
      delete globalThis.__COMO_CHEGAR_SEM_AUTOINIT__;
      vi.restoreAllMocks();
    });

    const rotaBtn = () => document.getElementById('chegar-maps-btn');
    const marcarModo = (valor) => {
      const radio = document.querySelector(`input[name="chegar-modo"][value="${valor}"]`);
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const eventos = (nome) => gtag.mock.calls.filter((c) => c[0] === 'event' && c[1] === nome).map((c) => c[2]);

    it('CA01 / CA04: href estático do HTML já é a rota oficial, com target e rel seguros', () => {
      const btn = rotaBtn();
      expect(btn).not.toBeNull();
      expect(btn.getAttribute('href')).toBe(montarUrlRota());
      expect(btn.getAttribute('target')).toBe('_blank');
      expect(btn.getAttribute('rel')).toBe('noopener noreferrer');
      expect(btn.textContent).toContain('Traçar rota no Google Maps');
    });

    it('RNF02: seletor de transporte é um fieldset com legend e rádios nativos', () => {
      const fieldset = document.querySelector('fieldset.chegar__modos');
      expect(fieldset.querySelector('legend').textContent.trim()).toBe('Como você vem?');
      const valores = [...fieldset.querySelectorAll('input[type="radio"][name="chegar-modo"]')].map((r) => r.value);
      expect(valores).toEqual(MODOS_TRANSPORTE);
      const feedback = document.getElementById('chegar-copiar-feedback');
      expect(feedback.getAttribute('aria-live')).toBe('polite');
    });

    it('CA05: escolher o transporte atualiza o href do botão de rota', () => {
      expect(iniciarComoChegar(document)).not.toBeNull();
      expect(rotaBtn().dataset.travelMode).toBe('default');

      marcarModo('walking');
      expect(lerParams(rotaBtn().href).get('travelmode')).toBe('walking');
      marcarModo('transit');
      expect(lerParams(rotaBtn().href).get('travelmode')).toBe('transit');
      marcarModo('driving');
      expect(lerParams(rotaBtn().href).get('travelmode')).toBe('driving');
      expect(rotaBtn().dataset.travelMode).toBe('driving');
    });

    it('CA06: rádio com valor adulterado não gera travelmode inválido', () => {
      iniciarComoChegar(document);
      const radio = document.querySelector('input[name="chegar-modo"][value="walking"]');
      radio.value = 'foguete';
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      expect(lerParams(rotaBtn().href).has('travelmode')).toBe(false);
    });

    it('CA09: clique na rota envia click_google_maps com travel_mode (via analytics.js + módulo, sem duplicar)', async () => {
      await harness.carregarScript('js/analytics.js');
      harness.dispararDOMContentLoaded();
      iniciarComoChegar(document);

      rotaBtn().addEventListener('click', (e) => e.preventDefault());
      harness.clicar('#chegar-maps-btn');
      expect(eventos('click_google_maps')).toEqual([{ button_id: 'chegar-maps-btn', travel_mode: 'default' }]);

      marcarModo('transit');
      harness.clicar('#chegar-maps-btn');
      expect(eventos('click_google_maps')).toEqual([
        { button_id: 'chegar-maps-btn', travel_mode: 'default' },
        { button_id: 'chegar-maps-btn', travel_mode: 'transit' }
      ]);
    });

    it('CA07 / CA10: copiar com sucesso mostra aviso e envia copy_address success=true', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      iniciarComoChegar(document, { clipboard: { writeText } });
      harness.clicar('#chegar-copiar-btn');
      await harness.aguardarRender();
      expect(writeText).toHaveBeenCalledWith(LOCAL_CAFETERIA.enderecoCompleto);
      expect(document.getElementById('chegar-copiar-feedback').textContent).toBe(MENSAGEM_COPIADO);
      expect(eventos('copy_address')).toEqual([{ button_id: 'chegar-copiar-btn', success: true }]);
    });

    it('CA08 / CA10: sem Clipboard API avisa a falha, seleciona o endereço e envia success=false', async () => {
      const erros = vi.spyOn(console, 'error');
      iniciarComoChegar(document, { clipboard: null });
      harness.clicar('#chegar-copiar-btn');
      await harness.aguardarRender();
      expect(document.getElementById('chegar-copiar-feedback').textContent).toBe(MENSAGEM_FALHA_COPIA);
      expect(window.getSelection().toString()).toContain('Rua Avelino Tallini, 171');
      expect(eventos('copy_address')).toEqual([{ button_id: 'chegar-copiar-btn', success: false }]);
      expect(erros).not.toHaveBeenCalled();
    });

    it('CA08: escrita rejeitada pelo navegador também cai no aviso de falha', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('negado'));
      iniciarComoChegar(document, { clipboard: { writeText } });
      harness.clicar('#chegar-copiar-btn');
      await harness.aguardarRender();
      expect(document.getElementById('chegar-copiar-feedback').textContent).toBe(MENSAGEM_FALHA_COPIA);
    });

    it('RF06: não inicia duas vezes nem quebra sem a seção', () => {
      expect(iniciarComoChegar(document)).not.toBeNull();
      expect(iniciarComoChegar(document)).toBeNull();
      rotaBtn().remove();
      document.querySelectorAll('[data-como-chegar-iniciado]').forEach((el) => delete el.dataset.comoChegarIniciado);
      expect(iniciarComoChegar(document)).toBeNull();
    });

    it('CA11 / CA12: carregar a página inteira não chama google.com/maps nem geolocalização', async () => {
      delete globalThis.__COMO_CHEGAR_SEM_AUTOINIT__;
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const geo = { getCurrentPosition: vi.fn(), watchPosition: vi.fn() };
      Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });

      await harness.carregarScriptsDaPagina();
      await harness.aguardarRender(40);

      expect(harness.loadedScripts).toContain('js/utils/como-chegar.js');
      expect(rotaBtn().dataset.comoChegarIniciado).toBe('1');
      const chamadasMaps = fetchSpy.mock.calls.filter(([u]) => String(u).includes('google.com/maps'));
      expect(chamadasMaps).toHaveLength(0);
      expect(document.querySelector('#chegar-map-container iframe')).toBeNull();
      expect(geo.getCurrentPosition).not.toHaveBeenCalled();
      expect(geo.watchPosition).not.toHaveBeenCalled();

      for (const [, , params] of gtag.mock.calls) {
        const texto = JSON.stringify(params || {});
        expect(texto).not.toMatch(/latitude|longitude|-29\.44|-51\.95/);
      }
    });
  });
});
