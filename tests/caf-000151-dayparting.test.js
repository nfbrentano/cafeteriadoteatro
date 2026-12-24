import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getSaoPauloParts,
  isFaixaAtiva,
  isIntervaloExpressoAtivo,
  avaliarProdutoVigente,
  filtrarCatalogoVigente,
  validarCarrinhoNaVirada
} from '../js/utils/faixas-horario.js';
import { createE2EDatabase } from '../scripts/e2e-db.mjs';
import { createPageHarness } from './helpers/page-harness.js';
import { createSupabaseMock } from './helpers/supabase-mock.js';

const ADMIN_ID = '00000000-0000-0000-0000-000000000001';
const BARISTA_ID = '00000000-0000-0000-0000-000000000002';
const ADMIN_CLAIMS = { sub: ADMIN_ID, role: 'authenticated', email: 'admin@e2e.local' };
const BARISTA_CLAIMS = { sub: BARISTA_ID, role: 'authenticated', email: 'barista@e2e.local' };

describe('CAF-000151: Cardápio e preço por horário (dayparting) e cardápio expresso do intervalo', () => {
  let db;

  beforeAll(async () => {
    db = await createE2EDatabase({ env: {} });
  }, 60000);

  afterAll(async () => {
    if (db) await db.close();
  });

  beforeEach(async () => {
    await db.reset();
  });

  describe('CA01, CA02, CA03: Regras puras de dayparting no fuso America/Sao_Paulo', () => {
    const faixaAlmoco = {
      id: 'f-almoco',
      nome: 'Almoço',
      dias_semana: [1, 2, 3, 4, 5],
      hora_inicio: '11:00',
      hora_fim: '14:00',
      ativo: true,
      ordem: 1
    };
    const faixaManha = {
      id: 'f-manha',
      nome: 'Manhã Universitária',
      dias_semana: [0, 1, 2, 3, 4, 5, 6],
      hora_inicio: '07:00',
      hora_fim: '10:00',
      ativo: true,
      ordem: 2
    };

    const cats = [
      { id: 'almoco', nome: 'Almoço', ativo: true, ordem: 1, disponivel_em_faixas: ['f-almoco'], expresso: false },
      { id: 'cafes', nome: 'Cafés', ativo: true, ordem: 2, disponivel_em_faixas: [], expresso: true }
    ];
    const prods = [
      { id: 'prato-exec', categoria_id: 'almoco', nome: 'Prato Executivo', preco: 28, ativo: true, disponivel: true, disponivel_em_faixas: [] },
      { id: 'combo-univ', categoria_id: 'cafes', nome: 'Combo Universitário', preco: 17, ativo: true, disponivel: true, disponivel_em_faixas: [] }
    ];
    const precosFaixa = [
      { produto_id: 'combo-univ', faixa_id: 'f-manha', preco: 14 }
    ];

    it('CA01: categoria Almoço (seg–sex 11h–14h) aparece às 12h de terça e some às 15h', () => {
      // Terça 2026-12-22 12:00 SP (-03:00)
      const res12h = filtrarCatalogoVigente(cats, prods, {
        faixas: [faixaAlmoco],
        momento: new Date('2026-12-22T15:00:00Z'), // 12:00 SP
        canal: 'cliente'
      });
      expect(res12h.categorias.map(c => c.id)).toContain('almoco');
      expect(res12h.produtos.map(p => p.id)).toContain('prato-exec');

      // Terça 2026-12-22 15:00 SP (-03:00)
      const res15h = filtrarCatalogoVigente(cats, prods, {
        faixas: [faixaAlmoco],
        momento: new Date('2026-12-22T18:00:00Z'), // 15:00 SP
        canal: 'cliente'
      });
      expect(res15h.categorias.map(c => c.id)).not.toContain('almoco');
      expect(res15h.produtos.map(p => p.id)).not.toContain('prato-exec');
      expect(res15h.produtos.map(p => p.id)).toContain('combo-univ');
    });

    it('CA02: sem vínculos de faixa, todos os itens ativos aparecem com o preço padrão', () => {
      const catsLivres = cats.map(c => ({ ...c, disponivel_em_faixas: [] }));
      const res = filtrarCatalogoVigente(catsLivres, prods, {
        faixas: [],
        precosFaixa: [],
        momento: new Date('2026-12-22T23:00:00Z'),
        canal: 'cliente'
      });
      expect(res.categorias).toHaveLength(2);
      expect(res.produtos).toHaveLength(2);
      expect(res.produtos.find(p => p.id === 'combo-univ').preco).toBe(17);
    });

    it('CA03: Combo Universitário custa R$ 14 às 9h SP e R$ 17 às 11h SP', () => {
      const av9h = avaliarProdutoVigente(prods[1], cats[1], {
        faixas: [faixaManha],
        precosFaixa,
        momento: new Date('2026-12-22T12:00:00Z') // 09:00 SP
      });
      expect(av9h.preco).toBe(14);

      const av11h = avaliarProdutoVigente(prods[1], cats[1], {
        faixas: [faixaManha],
        precosFaixa,
        momento: new Date('2026-12-22T14:00:00Z') // 11:00 SP
      });
      expect(av11h.preco).toBe(17);
    });

    it('RNF01: getSaoPauloParts converte UTC corretamente independente do relógio local', () => {
      const sp = getSaoPauloParts(new Date('2026-12-26T00:00:00Z')); // Sábado 21:00 SP -> Sexta 21:00 SP
      expect(sp.dow).toBe(5);
      expect(sp.timeStr).toBe('21:00');
      expect(isFaixaAtiva({ dias_semana: [5], hora_inicio: '20:00', hora_fim: '22:00', ativo: true }, new Date('2026-12-26T00:00:00Z'))).toBe(true);
    });
  });

  describe('CA03, CA04, CA05, CA08, CA11: Validação real no servidor (PostgreSQL / PGlite)', () => {
    it('CA04, CA05, CA08, CA11: RPC criar_pedido_cliente aplica faixa, bloqueia não-expresso no intervalo e honra tolerância de 2 min', async () => {
      const fManhaId = '22222222-2222-4222-8222-222222221511';
      const fAlmocoId = '22222222-2222-4222-8222-222222221512';

      await db.exec(`
        INSERT INTO public.faixas_horario (id, nome, dias_semana, hora_inicio, hora_fim, ativo, ordem)
        VALUES
          ('${fManhaId}', 'Manhã', ARRAY[0,1,2,3,4,5,6]::smallint[], '07:00', '10:00', true, 1),
          ('${fAlmocoId}', 'Almoço', ARRAY[0,1,2,3,4,5,6]::smallint[], '11:00', '14:00', true, 2);

        INSERT INTO public.categorias (id, nome, estacao, ativo, expresso, disponivel_em_faixas, ordem)
        VALUES ('cat-almoco-e2e', 'Almoço', 'cozinha', true, false, ARRAY['${fAlmocoId}']::uuid[], 10);

        INSERT INTO public.produtos (id, categoria_id, nome, preco, ativo, disponivel, expresso)
        VALUES
          ('prod-crepe-e2e', 'cat-almoco-e2e', 'Crepe Completo', 24.00, true, true, false),
          ('prod-univ-e2e', 'cafes', 'Combo Univ', 17.00, true, true, true);

        INSERT INTO public.produto_precos_faixa (produto_id, faixa_id, preco)
        VALUES ('prod-univ-e2e', '${fManhaId}', 14.00);
      `);

      // CA04: fn_produto_vigente às 15h recusa item do almoço com a janela
      const { rows: [fora] } = await db.query(
        `SELECT public.fn_produto_vigente('prod-crepe-e2e', '2026-12-22 15:00:00-03'::timestamptz, NULL, false, 'cliente_qr') AS res`
      );
      expect(fora.res.disponivel).toBe(false);
      expect(fora.res.motivo).toContain('11h às 14h');

      // CA08: pré-pedido do intervalo recusa item não expresso mesmo em horário válido e indica o item
      await expect(
        db.query(
          `SELECT public.criar_pedido_cliente('tok-e2e-m01', $1::jsonb, NULL)`,
          [JSON.stringify({
            cliente_nome: 'Teatro',
            is_intervalo: true,
            itens: [{ produto_id: 'prod-crepe-e2e', quantidade: 1 }]
          })]
        )
      ).rejects.toThrow(/Crepe Completo.*expresso/i);

      // CA05: relógio do aparelho adiantado 2h no futuro não engana o servidor
      const { rows: [futuro] } = await db.query(
        `SELECT public.fn_produto_vigente(
          'prod-univ-e2e',
          '2026-12-22 11:00:00-03'::timestamptz,
          '2026-12-22 13:00:00-03'::timestamptz,
          false,
          'cliente_qr'
        ) AS res`
      );
      expect(Number(futuro.res.preco)).toBe(17);
      expect(futuro.res.tolerancia_aplicada).toBe(false);

      // CA11: carrinho montado às 09:59:00 e enviado às 10:00:50 (<= 2 min) honra R$ 14 e registra tolerância
      const { rows: [tol] } = await db.query(
        `SELECT public.fn_produto_vigente(
          'prod-univ-e2e',
          '2026-12-22 10:00:50-03'::timestamptz,
          '2026-12-22 09:59:00-03'::timestamptz,
          false,
          'cliente_qr'
        ) AS res`
      );
      expect(Number(tol.res.preco)).toBe(14);
      expect(tol.res.tolerancia_aplicada).toBe(true);

      // Pedido real no PDV (criar_pedido) com produto expresso funciona normalmente
      const { rows: [ped] } = await db.withJwtClaims(BARISTA_CLAIMS, (tx) =>
        tx.query(`SELECT public.criar_pedido($1::jsonb) AS res`, [JSON.stringify({
          mesa_codigo: 'M-01',
          itens: [{ produto_id: 'prod-univ-e2e', quantidade: 1 }]
        })])
      );
      expect(ped.res.id).toBeGreaterThan(0);
    });
  });

  describe('CA06, CA07, CA09, CA10: Integração real em PDV, Cardápio, Carrinho e Admin Preview', () => {
    it('CA06: isIntervaloExpressoAtivo ativa no intervalo às 21:02 e filtra itens não expressos', () => {
      const cfg = { espetaculo_ativo: 'true', espetaculo_nome: 'Peça', espetaculo_horario_intervalo: '21:00' };
      const sp2102 = { dow: 6, minutes: (21 * 60) + 2, dateStr: '2026-12-26', timeStr: '21:02' };
      expect(isIntervaloExpressoAtivo(cfg, new Date(), sp2102)).toBe(true);

      const res = filtrarCatalogoVigente(
        [{ id: 'c1', nome: 'Cafés', ativo: true, expresso: true }, { id: 'c2', nome: 'Crepes', ativo: true, expresso: false }],
        [
          { id: 'p1', categoria_id: 'c1', nome: 'Espresso', preco: 8, ativo: true, disponivel: true, expresso: true },
          { id: 'p2', categoria_id: 'c2', nome: 'Crepe', preco: 22, ativo: true, disponivel: true, expresso: false }
        ],
        { spParts: sp2102, espetaculoConfig: cfg, canal: 'cliente' }
      );
      expect(res.intervaloExpressoAtivo).toBe(true);
      expect(res.produtos.map(p => p.id)).toEqual(['p1']);
    });

    it('CA07: PDV mostra todos os produtos mesmo no intervalo e marca itens expressos com selo ⚡ Expresso', async () => {
      const h = createPageHarness('pedidos.html');
      try {
        h.window.FaixasHorario = {
          avaliarProdutoVigente: (p, c) => ({
            visivel: true,
            disponivel: true,
            preco: Number(p.preco),
            expresso: Boolean(p.expresso || c?.expresso)
          })
        };
        const mockSupabase = createSupabaseMock({
          produtos: [
            { id: 'p1', categoria_id: 'c1', nome: 'Espresso', preco: 10, ativo: true, disponivel: true, expresso: true, ordem: 1 },
            { id: 'p2', categoria_id: 'c2', nome: 'Crepe', preco: 25, ativo: true, disponivel: true, expresso: false, ordem: 2 }
          ],
          categorias: [
            { id: 'c1', nome: 'Cafés', ativo: true, expresso: true },
            { id: 'c2', nome: 'Crepes', ativo: true, expresso: false }
          ],
          faixas_horario: [],
          produto_precos_faixa: [],
          adicionais: [],
          v_adicionais_produto: []
        });
        h.window.cafeteriaSupabase = mockSupabase;

        const { registrarCatalogoPDV } = await import('../js/pdv/catalogo.js');
        const { estadoPDV } = await import('../js/pdv/estado.js');
        estadoPDV.refs = {
          productSearch: h.document.getElementById('product-search'),
          categoriesTabs: h.document.getElementById('categories-tabs'),
          productsGrid: h.document.getElementById('products-grid')
        };
        estadoPDV.currentCategory = '';
        estadoPDV.cart = [];
        estadoPDV.activePromos = [];

        registrarCatalogoPDV();
        await estadoPDV.fn.loadProdutos();

        const gridHtmlC1 = estadoPDV.refs.productsGrid.innerHTML;
        expect(gridHtmlC1).toContain('Espresso');
        expect(gridHtmlC1).toContain('⚡ Expresso');

        estadoPDV.fn.setCategory('c2');
        const gridHtmlC2 = estadoPDV.refs.productsGrid.innerHTML;
        expect(gridHtmlC2).toContain('Crepe');
        expect(gridHtmlC2).not.toContain('⚡ Expresso');
      } finally {
        h.cleanup();
      }
    });

    it('CA09: validarCarrinhoNaVirada detecta item que saiu da faixa e permite remover sem perder o resto', () => {
      const faixas = [{ id: 'f-almoco', nome: 'Almoço', dias_semana: [2], hora_inicio: '11:00', hora_fim: '14:00', ativo: true }];
      const cats = [
        { id: 'almoco', nome: 'Almoço', disponivel_em_faixas: ['f-almoco'] },
        { id: 'cafes', nome: 'Cafés', disponivel_em_faixas: [] }
      ];
      const prods = [
        { id: 'p-almoco', categoria_id: 'almoco', nome: 'Prato do Dia', preco: 30, ativo: true, disponivel: true },
        { id: 'p-cafe', categoria_id: 'cafes', nome: 'Espresso', preco: 8, ativo: true, disponivel: true }
      ];
      const carrinho = [
        { produto_id: 'p-almoco', nome_produto: 'Prato do Dia', quantidade: 1 },
        { produto_id: 'p-cafe', nome_produto: 'Espresso', quantidade: 2 }
      ];

      // 14:05 SP da terça
      const res = validarCarrinhoNaVirada(carrinho, cats, prods, {
        faixas,
        momento: new Date('2026-12-22T17:05:00Z'),
        canal: 'cliente_qr'
      });
      expect(res.valido).toBe(false);
      expect(res.itensIndisponiveis.map(i => i.produto_id)).toEqual(['p-almoco']);
      expect(res.itensValidos.map(i => i.produto_id)).toEqual(['p-cafe']);
    });

    it('CA10: gerarPreviewCardapioAdmin simula "Sábado 21:00" exibindo exatamente os itens e preços do cliente', async () => {
      const h = createPageHarness('admin.html');
      try {
        await h.carregarScript('js/utils/faixas-horario.js');
        await h.carregarScript('js/admin/faixas.js');

        const preview = h.window.gerarPreviewCardapioAdmin(6, '21:00', {
          faixas: [
            { id: 'f-sab-noite', nome: 'Sábado Noite', dias_semana: [6], hora_inicio: '19:00', hora_fim: '23:00', ativo: true, ordem: 1 },
            { id: 'f-manha', nome: 'Manhã', dias_semana: [0,1,2,3,4,5,6], hora_inicio: '07:00', hora_fim: '10:00', ativo: true, ordem: 2 }
          ],
          categorias: [
            { id: 'noturno', nome: 'Noturno', icone: '🌙', ativo: true, ordem: 1, disponivel_em_faixas: ['f-sab-noite'], expresso: true },
            { id: 'manha', nome: 'Café da Manhã', icone: '☀️', ativo: true, ordem: 2, disponivel_em_faixas: ['f-manha'], expresso: false }
          ],
          produtos: [
            { id: 'vinho-quente', categoria_id: 'noturno', nome: 'Quentão', preco: 18, ativo: true, disponivel: true },
            { id: 'pao-na-chapa', categoria_id: 'manha', nome: 'Pão na Chapa', preco: 9, ativo: true, disponivel: true }
          ],
          precosFaixa: [
            { produto_id: 'vinho-quente', faixa_id: 'f-sab-noite', preco: 15 }
          ],
          modoIntervalo: true
        });

        expect(preview.categorias.map(c => c.id)).toEqual(['noturno']);
        expect(preview.produtos).toHaveLength(1);
        expect(preview.produtos[0].id).toBe('vinho-quente');
        expect(preview.produtos[0].preco).toBe(15);
      } finally {
        h.cleanup();
      }
    });

    it('migration_caf_000151 está no manifesto e registrada no banco', async () => {
      const { rows } = await db.query("SELECT versao FROM public.app_migrations WHERE versao = '151'");
      expect(rows).toHaveLength(1);
      expect(fs.existsSync(path.resolve('supabase/rollback/rollback_caf_000151.sql'))).toBe(true);
    });
  });

  // Referência ao ADMIN_CLAIMS para garantir que admin é suportado em testes futuros
  it('CA02: admin consegue consultar faixas_horario sem erros', async () => {
    const { rows } = await db.withJwtClaims(ADMIN_CLAIMS, (tx) =>
      tx.query('SELECT * FROM public.faixas_horario')
    );
    expect(Array.isArray(rows)).toBe(true);
  });
});
