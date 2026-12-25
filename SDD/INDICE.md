# Índice Geral de SDDs — Cafeteria do Teatro

Este documento é o inventário oficial de todas as Especificações e Demandas de Desenvolvimento (SDDs) do sistema Cafeteria do Teatro, mapeando status, migrations, arquivos de testes e dependências de correção.

---

## 1. Mapeamento de SDDs

| ID | Título | Status | Migration(s) | Teste(s) | Correção / Ressalva |
|---|---|---|---|---|---|
| **CAF-000001** | [PDV] [Banco] Status "entregue" persistido no banco | Concluída | `migration_CAF-000001.sql` | — | — |
| **CAF-000002** | [PDV] [Banco] Fechamento de conta da mesa | Concluída com ressalvas | `migration_caf_000002.sql` | — | CAF-000073 |
| **CAF-000003** | [PDV] Limitar pedidos ativos carregados no PDV | Concluída | `migration_caf_000003.sql` | — | — |
| **CAF-000004** | [PDV] [Cozinha] Cancelar item individual | Concluída | `migration_caf_000004.sql` | — | — |
| **CAF-000005** | [PDV] Adicionar itens a um pedido já enviado | Concluída | `migration_caf_000005.sql` | — | — |
| **CAF-000006** | [PDV] [Admin] [Cardápio] Produto esgotado | Concluída | `migration_caf_000005.sql`<br>`migration_caf_000006_estacoes.sql` | — | — |
| **CAF-000007** | [Cozinha] [Banco] Separação por estação (bar × cozinha) | Concluída | `migration_caf_000006_estacoes.sql` | — | — |
| **CAF-000008** | [Cozinha] Marcar item a item como pronto | Concluída | `migration_caf_000008_pronto.sql` | — | — |
| **CAF-000009** | [Cozinha] Realtime da cozinha também em `pedido_itens` | Concluída | — | — | — |
| **CAF-000010** | [PDV] [Cozinha] [Impressão] Nome do cliente e pedido para viagem | Concluída | `migration_caf_000021_cliente_viagem.sql` | — | — |
| **CAF-000011** | [PDV] [Banco] Transferir e juntar mesas | Concluída | `migration_caf_000022_transferir_mesa.sql` | — | — |
| **CAF-000012** | [PDV] Dividir conta | Concluída com ressalvas | — | — | CAF-000073 |
| **CAF-000013** | [PDV] [Banco] Taxa de serviço e desconto manual | Concluída com ressalvas | `migration_caf_000023_taxa_desconto.sql` | — | CAF-000073 |
| **CAF-000014** | [Admin] Relatórios de vendas, cortesias e preparo | Concluída | `migration_caf_000024_relatorios.sql` | — | — |
| **CAF-000015** | [Admin] Fechamento de caixa do dia | Concluída com ressalvas | `migration_caf_000025_caixa.sql` | — | CAF-000079, CAF-000083 |
| **CAF-000016** | [Admin] Exportar pedidos em CSV | Concluída | — | — | — |
| **CAF-000017** | [Cardápio] Aba "Promos" no cardápio público | Concluída | — | — | — |
| **CAF-000018** | [PDV] [Cozinha] Tolerância a queda de internet | Concluída | `migration_caf_000026_idempotencia.sql` | — | — |
| **CAF-000019** | [Banco] [Admin] Log de auditoria dos pedidos | Concluída | `migration_caf_000019_log_auditoria.sql` | — | — |
| **CAF-000020** | [Admin] [PDV] [Banco] Vínculo de adicionais por produto | Concluída com ressalvas | `migration_caf_000020_vinculo_adicionais.sql` | — | CAF-000075, CAF-000072 |
| **CAF-000020A** | [UI] Menu Flutuante do WhatsApp | Concluída | — | — | — |
| **CAF-000021** | [Bug] [Home] Mapa do Google Maps não carrega na página inicial | Concluída | `migration_caf_000021_cliente_viagem.sql` | — | — |
| **CAF-000022** | [Bug] [Cozinha] Conclusão independente por estação (bar × cozinha) | Concluída | `migration_caf_000022_transferir_mesa.sql`<br>`migration_caf_000027_conclusao_estacao.sql` | — | — |
| **CAF-000023** | [Bug] [Cozinha] Comanda automática sem meio a meio, voz sem nome do cliente e botão "Chamar" quebrando com apóstrofo | Concluída | `migration_caf_000023_taxa_desconto.sql` | — | — |
| **CAF-000024** | [Cozinha] [PDV] Itens lançados depois do envio voltam para a fila, com destaque e comanda complementar | Concluída com ressalvas | `migration_caf_000024_relatorios.sql`<br>`migration_caf_000028_itens_lancados_depois.sql` | — | CAF-000084 |
| **CAF-000025** | [Cozinha] [Admin] Tempo alvo de preparo por categoria/produto e semáforo no KDS | Concluída com ressalvas | `migration_caf_000025_caixa.sql`<br>`migration_caf_000029_tempo_alvo_semaforo.sql` | — | CAF-000084 |
| **CAF-000026** | [Cozinha] Visão consolidada de produção (totais por produto) | Concluída | `migration_caf_000026_idempotencia.sql` | — | — |
| **CAF-000027** | [Salão] [Cozinha] Painel de senhas / TV de retirada para o cliente | Concluída com ressalvas | `migration_caf_000027_conclusao_estacao.sql`<br>`migration_caf_000027_painel_retirada.sql` | — | CAF-000084 |
| **CAF-000028** | [Cozinha] [Impressão] Tela responsável pela impressão e comanda por estação (sem impressão duplicada) | Concluída com ressalvas | `migration_caf_000028_itens_lancados_depois.sql`<br>`migration_caf_000028_tela_impressora.sql` | — | CAF-000082, CAF-000084 |
| **CAF-000029** | [Cozinha] [PDV] Prioridade de pedido e operação do KDS por teclado (bump bar) | Concluída | `migration_caf_000029_prioridade_teclado.sql`<br>`migration_caf_000029_tempo_alvo_semaforo.sql` | — | — |
| **CAF-000030** | [Cozinha] [Performance] Atualização incremental do KDS e coluna "Prontos" enxuta | Concluída | — | — | — |
| **CAF-000031** | [Admin] [Estoque] Controle de estoque de produtos e insumos com baixa automática na venda | Concluída com ressalvas | `migration_caf_000031_controle_estoque.sql` | — | CAF-000074 |
| **CAF-000032** | [Admin] [Estoque] Ficha técnica, custo do produto e relatório de lucro (CMV) | Concluída com ressalvas | `migration_caf_000032_ficha_tecnica.sql` | — | CAF-000074 |
| **CAF-000033** | [PDV] [Admin] Cadastro de clientes com histórico de consumo | Concluída | `migration_caf_000033_cadastro_clientes.sql` | — | — |
| **CAF-000034** | [PDV] [Financeiro] Conta do cliente: fiado (pós-pago) e créditos pré-pagos | Concluída com ressalvas | `migration_caf_000034_conta_cliente.sql` | — | CAF-000076, CAF-000083 |
| **CAF-000035** | [Admin] [Financeiro] Contas a pagar, despesas e fluxo de caixa | Concluída com ressalvas | `migration_caf_000035_financeiro_despesas.sql` | — | CAF-000078 |
| **CAF-000036** | [Admin] [Segurança] Permissões por cargo e relatório de desempenho por operador | Concluída com ressalvas | `migration_caf_000036_cargos_permissoes.sql` | — | CAF-000081 |
| **CAF-000037** | [Cardápio] [PDV] QR Code por mesa e pedido feito pelo cliente (com aprovação do barista) | Concluída com ressalvas | `migration_caf_000037_qr_pedidos_cliente.sql` | — | CAF-000081, CAF-000082 |
| **CAF-000038** | [Cardápio] [PDV] Pedido online para retirada e encomendas pelo link (WhatsApp / Instagram) | Concluída | `migration_caf_000038_pedido_online.sql` | — | — |
| **CAF-000039** | [PDV] [Financeiro] Pix com QR Code no fechamento e taxas por forma de pagamento | Concluída com ressalvas | `migration_caf_000039_pix_taxas.sql` | — | CAF-000079 |
| **CAF-000040** | [Salão] [Cardápio] Totem / tablet de autoatendimento no balcão | Concluída | `migration_caf_000040_totem.sql` | — | — |
| **CAF-000041** | [Admin] [Marketing] CRM: segmentação automática de clientes, tags e listas para campanha | Concluída com ressalvas | `migration_caf_000041_crm_campanhas.sql` | — | CAF-000081, CAF-000082 |
| **CAF-000042** | [Cardápio] [Admin] Avaliação do pedido e do atendimento pelo cliente | Concluída com ressalvas | `migration_caf_000042_avaliacoes.sql` | — | CAF-000130 |
| **CAF-000043** | [Cozinha] [Impressão] Etiqueta por item para copo e embalagem (nome do cliente e personalização) | Concluída | `migration_caf_000043_etiquetas.sql` | — | — |
| **CAF-000044** | [Bug] [Caixa] Fechamento de caixa cego e correção do contrato entre tela e banco | Concluída com ressalvas | `migration_caf_000044_caixa_fix.sql` | — | CAF-000079, CAF-000083 |
| **CAF-000045** | Exportação Completa de Produtos para Planilha (Excel e CSV) | Concluída | — | — | — |
| **CAF-000046** | Limpeza do hero da home e logo na navbar | Concluída | — | — | — |
| **CAF-000047** | Melhoria dos botões do hero da home | Concluída | — | — | — |
| **CAF-000048** | Carrossel Hero Desktop: Galeria de Artes com Cards Verticais Lado a Lado | Concluída | — | — | — |
| **CAF-000049** | Atualização de Dependências (sharp e vite) | Concluída | — | — | — |
| **CAF-000050** | Remover botão de cardápio do início do site | Concluída | — | — | — |
| **CAF-000051** | [PDV] [Mobile] Correções de formulário mobile: anti-zoom no iOS e teclados semânticos | Concluída | — | — | — |
| **CAF-000052** | [PDV] [Mobile] Seleção e visualização de mesas em grade no celular | Concluída | — | — | — |
| **CAF-000053** | [PDV] [Mobile] Aviso sonoro, tátil e notificação de pedido pronto no celular | Concluída | — | — | — |
| **CAF-000054** | [PDV] [Mobile] Fechamento de conta em etapas adaptado para telas mobile | Concluída | — | — | — |
| **CAF-000055** | [PDV] [Mobile] Barra de navegação inferior (bottom nav) e alvos de toque no celular | Concluída | — | — | — |
| **CAF-000056** | [PDV] [Mobile] Diálogos próprios (bottom sheets e toasts com desfazer) substituindo alert/confirm | Concluída | — | — | — |
| **CAF-000057** | [PDV] [Mobile] Confiabilidade móvel: carrinho salvo em rascunho e faixa de offline clara | Concluída | — | — | — |
| **CAF-000058** | [PDV] [Mobile] Lançamento rápido: favoritos, contador direto no card e repetir rodada | Concluída | — | — | — |
| **CAF-000059** | [PDV] [Mobile] Operação ágil de salão: filtro Meus Pedidos, troco rápido e envio otimista | Concluída | — | — | — |
| **CAF-000060** | Seleção Automática de "Sem Mesa" e Liberação de Envio ao Marcar "Para Viagem / Balcão" | Concluída | — | — | — |
| **CAF-000061** | Validação e Aplicação de Cupons de Desconto no Autoatendimento e PDV | Concluída com ressalvas | `migration_caf_000061_cupons_desconto.sql` | `caf-000061-cupons.test.js` | CAF-000077, CAF-000131 |
| **CAF-000062** | Modo "Dia de Espetáculo" e Reserva Antecipada para o Intervalo | Concluída | `migration_caf_000062_dia_de_espetaculo.sql` | `caf-000062-espetaculo.test.js` | — |
| **CAF-000063** | Programa de Fidelidade e Cashback Automático na Carteira do Cliente | Concluída com ressalvas | `migration_caf_000063_cashback_fidelidade.sql` | `caf-000063-cashback.test.js` | CAF-000076 |
| **CAF-000064** | Tela Sempre Ligada (`Screen Wake Lock API`) nas Telas de Operação | Concluída | — | `caf-000064-wake-lock.test.js` | — |
| **CAF-000065** | Busca Inteligente Tolerante a Acentos, Erros de Digitação e Códigos Curtos | Concluída | — | `caf-000065-smart-search.test.js` | — |
| **CAF-000066** | Compartilhamento de Comprovante Digital via WhatsApp e Web Share API | Concluída | — | `caf-000066-receipt-share.test.js` | — |
| **CAF-000067** | Gesto de Deslizar (`Swipe`) para Entregar Pedido e Ditado por Voz na Observação | Concluída | — | `caf-000067-voice-swipe.test.js` | — |
| **CAF-000068** | Lista de Compras por Fornecedor e Entrada de Estoque Integrada ao Contas a Pagar | Concluída | `migration_caf_000068_lista_compras_fornecedor.sql` | `caf-000068-compras-estoque.test.js` | — |
| **CAF-000069** | Menu Analytics: Funil de Conversão do Cardápio Digital e Desempenho de Produtos | Concluída | `migration_caf_000069_menu_analytics.sql` | `caf-000069-menu-analytics.test.js` | — |
| **CAF-000070** | Performance e UX Mobile da Home e Cardápio Público (Maps Facade, Auto-scroll de Categorias e Swipe no Hero) | Concluída | — | `caf-000070-performance-ux.test.js` | — |
| **CAF-000071** | Implementação de Ferramenta de Testes Automatizados e Regra Obrigatória de Testes Funcionais por Feature | Concluída | — | — | — |
| **CAF-000072** | Baseline do schema de produção e reconciliação com as migrations | Concluída | `migration_caf_000072_baseline_producao.sql` | `caf-000072-baseline-producao.test.js` | — |
| **CAF-000073** | Correção do fechamento de conta da mesa (RPC, cancelados, idempotência e divisão) | Concluída | `migration_caf_000073_fechamento_conta_mesa.sql` | `caf-000073-fechamento-mesa.test.js` | — |
| **CAF-000074** | Correção de estoque, ficha técnica (CMV) e lista de compras | Concluída | `migration_caf_000074_correcao_estoque_ficha_tecnica.sql` | `caf-000074-estoque-cmv.test.js` | — |
| **CAF-000075** | Fonte única de vínculo de adicionais, revalidação no servidor e XSS no PDV | Concluída | `migration_caf_000075_validacao_adicionais_xss.sql` | `caf-000075-adicionais-xss.test.js` | — |
| **CAF-000076** | Correção do cashback: carrinho quebrado, crédito no PDV, estorno e RPC segura | Concluída | `migration_caf_000076_correcao_cashback.sql` | `caf-000076-cashback-fix.test.js` | — |
| **CAF-000077** | Cupons: uso único por pedido, RPC protegida e rastreio do cupom no fechamento do PDV | Concluída | `migration_caf_000077_cupons_uso_unico.sql` | `caf-000077-cupons-uso-por-pedido.test.js` | — |
| **CAF-000078** | Financeiro: alinhar cadastro, baixa e listagem de despesas ao schema real | Concluída | `migration_caf_000078_financeiro_despesas.sql` | `caf-000078-financeiro-despesas.test.js` | — |
| **CAF-000079** | Pix no admin (salvar/testar) e taxas por forma de pagamento no fechamento de caixa | Concluída | `migration_caf_000079_pix_admin_taxas_caixa.sql` | `caf-000079-pix-admin-e-taxas-caixa.test.js` | — |
| **CAF-000080** | Fuso horário consistente (America/Sao_Paulo) e corte do dia operacional | Concluída com ressalvas | `migration_caf_000080_fuso_horario.sql` | `caf-000080-fuso-horario.test.js` | CAF-000130 |
| **CAF-000081** | Segurança: PIN com bloqueio, permissões por cargo efetivas no banco e RLS das operações do PDV/KDS | Concluída com ressalvas | `migration_caf_000081_seguranca_pin_rls.sql` | `caf-000081-seguranca-pin-permissoes.test.js` | CAF-000126, CAF-000127 |
| **CAF-000082** | Segurança: RPCs, policies e views expostas a anônimos e a qualquer autenticado | Concluída com ressalvas | `migration_caf_000082_seguranca.sql` | `caf-000082-seguranca.test.js` | CAF-000126, CAF-000131 |
| **CAF-000083** | Pendências funcionais de operação e caixa (conta do cliente, reabertura de caixa, intervalo, etiquetas, totem e tempo-alvo) | Concluída com ressalvas | `migration_caf_000083_pendencias_operacao.sql` | `caf-000083-pendencias-operacao.test.js` | CAF-000135 |
| **CAF-000084** | Pendências de UX, KDS e cardápio (diálogos nativos, busca, banner do espetáculo, destaque de adicionais, desfazer e mapa) | Concluída com ressalvas | — | `caf-000084-pendencias-ux.test.js` | CAF-000135 |
| **CAF-000085** | Saneamento da documentação das SDDs (status, critérios de aceitação, IDs e rastreabilidade) | Concluída | — | `caf-000085-sdd-docs.test.js` | — |
| **CAF-000086** | Infraestrutura de Testes, Cobertura e Teste de Contrato Front ↔ Schema | Concluída | — | `schema-contract.test.js` | — |
| **CAF-000087** | Cobertura de Testes: PDV, Mesas e Fechamento de Conta (SDDs 001–005, 010–013, 016, 018, 019) | Concluída | — | — | — |
| **CAF-000088** | Cobertura de Testes: KDS, Estações e Produção (SDDs 006–009, 022–030, 043) | Concluída | — | — | — |
| **CAF-000089** | Cobertura de Testes: Gestão e Admin (Relatórios, Caixa, Estoque, Ficha Técnica, Clientes, Financeiro, Permissões, Pix, CRM, Exportação e Compras) | Concluída | — | — | — |
| **CAF-000090** | Cobertura de Testes dos Canais do Cliente (Cardápio, QR na Mesa, Pedido Online, Totem e Avaliação) | Concluída | — | — | — |
| **CAF-000091** | Cobertura de Testes de Mobile, Site Institucional e UX do PDV | Concluída | — | — | — |
| **CAF-000092** | Testes SQL Automatizados das RPCs, Triggers e Policies (pgTAP em Banco Isolado) | Concluída | — | `caf-000092-sql-rpcs-triggers.test.js` | — |
| **CAF-000093** | Cobertura de Testes: Camada de Dados, Cache Local e Fila Offline (`db.js` e `pedidos.js`) | Concluída | — | `caf-000093-camada-dados-cache-offline.test.js` | — |
| **CAF-000094** | Cobertura de Testes: Fechamento de Caixa e Financeiro (`caixa-admin.js` e `financeiro-admin.js`) | Concluída | — | `caf-000094-caixa-financeiro.test.js` | — |
| **CAF-000095** | Cobertura de Testes: PDV do Balcão e Totem de Autoatendimento (`pedidos.js` e `totem.js`) | Concluída | — | `caf-000095-pdv-balcao-totem.test.js` | — |
| **CAF-000096** | Cobertura de Testes: KDS da Cozinha, Bar e Impressão Térmica (`cozinha.js` e `pedido-print.js`) | Concluída | — | `caf-000096-kds-impressao.test.js` | — |
| **CAF-000097** | Cobertura de Testes: Gestão de Clientes, Fiado e Produtos (`clientes-admin.js` e `products.js`) | Concluída | — | `caf-000097-clientes-produtos.test.js` | — |
| **CAF-000098** | Rodar as migrations 072–083 em produção (correções prévias, ensaio, roteiro e verificação) | Concluída | `migration_caf_000072_baseline_producao.sql` a `migration_caf_000083_pendencias_operacao.sql` | `caf-000098-migracoes-producao.test.js` | — |
| **CAF-000099** | Tornar a suíte de testes efetiva: executar o código real das páginas, contrato com colunas e parâmetros, pgTAP rodando de verdade | Concluída com ressalvas | — | `caf-000099-execucao-real-harness.test.js`, `schema-contract.test.js` | CAF-000138 |
| **CAF-000100** | Resolução de Vulnerabilidades de Segurança CodeQL e Dependabot (DOM XSS, Sanitização e happy-dom) | Concluída | — | `caf-000100-seguranca-codeql.test.js` | — |
| **CAF-000101** | Resolução dos Alertas CodeQL #14 e #19 de DOM XSS em observações do PDV (`pedidos.js`) | Concluída | — | `caf-000101-xss-pedidos-obs.test.js` | — |
| **CAF-000102** | Suíte de Testes Funcionais Combinatórios da Tela de Pedidos (PDV — `pedidos.html`) | Concluída | — | `caf-000102-*.test.js` | — |
| **CAF-000103** | [UI] Disposição dos botões mobile first nas telas de Pedidos (PDV), Cozinha (KDS) e Totem | Concluída | `migration_caf_000103_totem_animacao_fundo.sql` | `caf-000103-layout-botoes-mobile-first.test.js` | — |
| **CAF-000104** | [FIX] [Banco] Correção das Colunas prioridade e prioridade_motivo na Tabela pedidos e RPCs Associadas | Concluída | `migration_caf_000104_correcao_prioridade_pedidos.sql` | `caf-000104-prioridade-pedidos.test.js` | — |
| **CAF-000105** | [TEST] Suíte de Testes Automatizados de Fluxo Completo de Pedidos com Variações Aleatórias | Concluída | — | `caf-000105-pedidos-fluxo-completo-aleatorio.test.js` | — |
| **CAF-000106** | [FIX] Resolução de Vulnerabilidade Crítica Supabase: Habilitar Row-Level Security (RLS) e Policies em Todas as Tabelas Públicas (rls_disabled_in_public) | Concluída | `migration_caf_000106_habilitar_rls_todas_tabelas.sql` | `caf-000106-seguranca-rls-tabelas-publicas.test.js` | — |
| **CAF-000107** | [FIX] Hardening Completo do Supabase Security & Performance Advisors: Policies com Escopo Admin Real, Search Path Imutável em Funções e Security Invoker em Views | Concluída | `migration_caf_000107_hardening_supabase_advisors.sql` | `caf-000107-hardening-supabase-advisors.test.js` | — |
| **CAF-000108** | [FIX] Correção de Integridade Operacional: Transferência de Pedidos Já Entregues na Mesa, Débito Atômico da Conta do Cliente no Fechamento e Corte de Pagamento no Caixa | Concluída com ressalvas | `migration_caf_000108_integridade_transferencia_fechamento_caixa.sql` | `caf-000108-integridade-operacional-mesa-caixa.test.js` | CAF-000129 |
| **CAF-000109** | [FIX] Eliminação de Diálogos Nativos Bloqueantes (`alert`/`confirm`/`prompt`) e Modal de Recebimento de Pedidos do Totem no PDV | Concluída | — | `caf-000109-eliminacao-dialogos-nativos.test.js` | — |
| **CAF-000110** | [FEAT] Combos e Kits Configuráveis no Cardápio Digital, Totem e PDV com Separação Automática por Estação no KDS | Concluída com ressalvas | `migration_caf_000110_combos_kits.sql` | `caf-000110-combos-kits.test.js` | CAF-000136 |
| **CAF-000111** | [FEAT] Controle de Validade de Lotes (PEPS) e Sugestão Inteligente de Compras Baseada no Consumo dos Últimos 30 Dias | Concluída | `migration_caf_000111_lotes_validade_peps_sugestao_compras.sql` | `caf-000111-lotes-validade-peps-sugestao-compras.test.js` | — |
| **CAF-000112** | [FEAT] Fechamento Parcial de Conta da Mesa: Pagamento por Item Selecionado ou Abatimento Parcial no PDV | Concluída com ressalvas | `migration_caf_000112_fechamento_parcial_mesa.sql` | `caf-000112-fechamento-parcial-mesa.test.js` | CAF-000129 |
| **CAF-000113** | [FEAT] DRE Gerencial Automático, Conciliação de Recebíveis de Cartão/Pix e Meta de Vendas por Turno/Espetáculo | Concluída | `migration_caf_000113_dre_gerencial_recebiveis_metas.sql` | `caf-000113-dre-gerencial-recebiveis-metas.test.js` | — |
| **CAF-000114** | [CHORE] Atualização de Dependências de Desenvolvimento (vite, vitest, @vitest/coverage-v8 e fake-indexeddb) | Concluída | — | `caf-000114-atualizacao-dependencias.test.js` | — |
| **CAF-000115** | [CHORE] Observabilidade: captura de erros do front em produção e painel de saúde no Admin | Concluída | `migration_caf_000115_erros_cliente.sql` | `caf-000115-observabilidade-erros.test.js` | — |
| **CAF-000116** | [CHORE] Banco: backup com restauração testada, runner de migrations e rollbacks das migrations 103–115 | Concluída com ressalvas | `supabase/migrations.manifest.json` | `caf-000116-backup-migrations-runner.test.js` | CAF-000138 |
| **CAF-000117** | [FIX] Segurança do front: Content Security Policy, bibliotecas de CDN com versão fixa e SRI, e Dependabot | Concluída | — | `caf-000117-seguranca-front-csp-sri.test.js` | — |
| **CAF-000118** | [FIX] PWA: service worker com precache gerado no build, versão automática e cobertura do Totem, Retirada e Admin | Concluída | — | `caf-000118-pwa-service-worker-precache.test.js` | — |
| **CAF-000119** | [CHORE] Qualidade contínua: ESLint, cobertura medida sobre o código real das telas e limites mínimos no CI | Concluída | — | `caf-000119-qualidade-eslint-cobertura.test.js` | — |
| **CAF-000120** | [CHORE] Testes ponta a ponta em navegador real dos fluxos críticos (pedido → cozinha → fechamento → caixa) | Concluída | `00_bootstrap.sql` / `01_seed.sql` (`e2e/`) | `caf-000120-testes-e2e-navegador-real.test.js`, `e2e/fluxos-criticos.spec.js` | — |
| **CAF-000121** | [REFACTOR] Modularização do PDV (`js/pedidos.js`) e do Admin (`admin.html`) sem mudança de comportamento | Concluída | — | `caf-000121-modularizacao-pdv-admin.test.js` | — |
| **CAF-000122** | [CHORE] Higiene do repositório: arquivos pesados e temporários versionados, Node do CI e README | Concluída | — | `caf-000122-higiene-repositorio-ci-readme.test.js` | — |
| **CAF-000123** | [FEAT] Pix dinâmico com confirmação automática de pagamento no Totem, pedido online e PDV | Concluída | `migration_caf_000123_pix_dinamico.sql` | `caf-000123-pix-dinamico.test.js`, `pix_dinamico.test.sql` | — |
| **CAF-000124** | [FEAT] Emissão de NFC-e no fechamento da conta via provedor fiscal | Concluída | `migration_caf_000124_nfce.sql` | `caf-000124-nfce.test.js` | — |
| **CAF-000125** | [UI] Acessibilidade do Totem e do cardápio com pedido do cliente (WCAG 2.1 AA) | Concluída | — | `caf-000125-acessibilidade-totem-cardapio.test.js` | — |
| **CAF-000126** | [FIX] Autorização NULL-safe e revogação de `anon` nas RPCs SECURITY DEFINER | Concluída | `migration_caf_000126_autorizacao_null_safe_revogacao_anon.sql` | `caf-000126-autorizacao-null-safe-revogacao-anon.test.js` | — |
| **CAF-000127** | [FIX] Dados sensíveis legíveis: `pin_hash` com bcrypt e policies `USING (true)` de financeiro, caixa e estoque | Concluída | `migration_caf_000127_pin_bcrypt_policies_leitura.sql` | `caf-000127-pin-bcrypt-policies-leitura.test.js` | — |
| **CAF-000128** | [FIX] Integridade monetária no servidor: sinais e limites de valores, permissão de desconto por cargo e PIN de supervisor | Concluída | `migration_caf_000128_integridade_monetaria_servidor.sql` | `caf-000128-integridade-monetaria.test.js` | — |
| **CAF-000129** | [FIX] Saldo da mesa com fonte única e débitos/créditos do cliente (fiado e cashback) atômicos e idempotentes | Concluída | `migration_caf_000129_saldo_mesa_debitos_cliente.sql` | `caf-000129-saldo-mesa-debitos-cliente.test.js` | — |
| **CAF-000130** | [FIX] Regressões em produção: avaliação pós-pedido quebrada, anti-spam do QR e fuso horário | Concluída | `migration_caf_000130_regressoes_fuso_avaliacao_qr.sql` | `caf-000130-regressoes-avaliacao-fuso.test.js` | — |
| **CAF-000131** | [FIX] Pedidos públicos: cupom aplicado no servidor, horário de funcionamento e proteção contra abuso | Concluída | `migration_caf_000131_pedidos_publicos_cupom_horario.sql` | `caf-000131-pedidos-publicos-cupom-horario.test.js` | — |
| **CAF-000132** | [FIX] LGPD e exportações: consentimento, Consent Mode do GA, política de privacidade, canal do titular e injeção em CSV | Concluída | `migration_caf_000132_lgpd_consentimento_privacidade.sql` | `caf-000132-lgpd-privacidade-exportacoes.test.js` | — |
| **CAF-000133** | [FIX] PDV: envio de pedido sem perda, recebimento do totem, cancelamento por RPC, observações, toasts e fila offline | Concluída | `migration_caf_000133_pdv_envio_seguro_totem_cancelamento.sql` | `caf-000133-pdv-envio-sem-perda.test.js` | — |
| **CAF-000134** | [FIX] KDS e impressão: fila de impressão, trava por estação, ressincronização no reconnect, SLA de agendados e voz | Concluída | `migration_caf_000134_kds_impressao_confirmacao.sql` | `caf-000134-kds-impressao-trava-reconnect-sla-voz.test.js` | — |
| **CAF-000135** | [FIX] Pedido do intervalo e "adicionar itens" descartados pelo servidor; repetir rodada; promoção por categoria | Concluída | `migration_caf_000135_intervalo_adicional_promocoes.sql` | `caf-000135-intervalo-adicional-repetir-promocoes.test.js` | — |
| **CAF-000136** | [FIX] Estoque: trigger de combos quebrado, PEPS no estorno e saldo incremental com lock | Concluída | `migration_caf_000136_estoque_combos_peps_saldo.sql` | `caf-000136-estoque-combos-peps-saldo.test.js` | — |
| **CAF-000137** | [REFACTOR] PDV/KDS usando os módulos de js/utils (centavos), fim das cópias e cliente Supabase único | Concluída | — | `caf-000137-modulos-utils-centavos-cliente-unico.test.js` | — |
| **CAF-000138** | [CHORE] Banco reconstruível pelo manifesto, E2E fiel à produção, pgTAP que roda de verdade e checagem de migrations no deploy | Concluída | `supabase/migration_caf_000138_*.sql` | `caf-000138-banco-reconstruivel-e2e-pgtap-deploy.test.js` | — |
| **CAF-000139** | [FIX] Desempenho: realtime filtrado no admin e no site, paginação do admin e KPIs no fuso de SP | Concluída | `migration_caf_000139_realtime_catalogo_resumo_clientes.sql` | `caf-000139-realtime-paginacao-kpis.test.js` | — |
| **CAF-000140** | [FIX] Web: precache do SW por perfil, manifests separados, LCP e SEO do cardápio | Em revisão | — | `caf-000140-precache-perfis-manifests-seo.test.js` | — |
| **CAF-000141** | [CHORE] Retenção e telemetria: expurgo agendado, limites de payload, contador via service role e avisos de lint/build | Concluída | `migration_caf_000141_retencao_telemetria.sql` | `caf-000141-retencao-telemetria.test.js`, `caf-000141-pix-brcode-cobertura.test.js` | `pg_cron` ativo (sem `service_role` no GitHub). Conferir 1ª execução em `cron.job_run_details` (`2026-12-25 00:10 BRT`). |
| **CAF-000142** | [FIX] Segurança das páginas públicas: escape de HTML do catálogo, links, CSP do jsDelivr e tipo de chave Pix | Em revisão | — | `caf-000142-seguranca-paginas-publicas.test.js` | — |
| **CAF-000143** | [FEAT] Variações de bebida e grupos de opções obrigatórios (tamanho, leite, shots, temperatura) com ficha técnica e "minha favorita" | Concluída | `migration_caf_000143_opcoes_produto.sql` | `caf-000143-seletor-opcoes.test.js`, `caf-000143-telas-opcoes.test.js`, `caf-000143-opcoes-admin.test.js`, `caf-000143-kds-opcoes.test.js`, `opcoes_produto.test.sql` | — |
| **CAF-000144** | [FEAT] Taxa de serviço/gorjeta conforme Lei 13.419/2017: rateio entre a equipe e relatório para a folha | Rascunho | — | — | — |
| **CAF-000145** | [FEAT] Display do cliente no caixa (tela voltada ao cliente) | Rascunho | — | — | — |
| **CAF-000146** | [FEAT] Capacidade por janela do intervalo e tempo estimado de retirada dinâmico | Em revisão | `migration_caf_000146_capacidade_por_janela.sql` | `caf-000146-capacidade-janelas.test.js`, `capacidade_janelas.test.sql` | Falta aplicar em produção, teste de concorrência em banco real e definir a capacidade (D02). |
| **CAF-000147** | [FEAT] Aviso de "pedido pronto" por Web Push (PWA) no aparelho do cliente | Concluída | `migration_caf_000147_web_push_pedido_pronto.sql` | `caf-000147-web-push.test.js` | — |
| **CAF-000148** | [FEAT] Vale-presente digital sobre a carteira de créditos | Em revisão | `migration_caf_000148_vale_presente.sql` | `caf-000148-149-vale-fidelidade.test.js`, `vale_presente.test.sql`, `vale-presente.spec.js` | Desligado. Faltam resgate no totem, venda online, parecer fiscal e aplicar em produção. |
| **CAF-000149** | [FEAT] Fidelidade com níveis sobre o cashback | Em revisão | `migration_caf_000149_fidelidade_niveis.sql` | `caf-000148-149-vale-fidelidade.test.js`, `fidelidade_niveis.test.sql` | Desligado. Faltam nível no comprovante/display, definir faixas e aplicar em produção. |
| **CAF-000150** | [FEAT] Sugestão de itens (upsell) no QR, pedido online e PDV | Concluída | `migration_caf_000150_sugestoes_upsell.sql` | `caf-000150-sugestoes-upsell.test.js` | — |
| **CAF-000151** | [FEAT] Cardápio e preço por horário (dayparting) e cardápio expresso do intervalo | Concluída | `migration_caf_000151_dayparting_cardapio_expresso.sql` | `caf-000151-dayparting.test.js`<br>`faixas_horario.test.sql` | — |
| **CAF-000152** | [FEAT] Alergênicos e restrições alimentares no cardápio, totem, PDV e KDS | Concluída | `migration_caf_000152_alergenicos_restricoes.sql` | `caf-000152-alergenicos-restricoes.test.js` | — |
| **CAF-000153** | [FEAT] Voucher "ingresso + consumo" com a bilheteria do teatro | Rascunho | — | — | — |
| **CAF-000154** | [FEAT] Escala da equipe por turno/espetáculo | Concluída | `migration_caf_000154_escala_equipe.sql` | `caf-000154-escala.test.js`, `escala.test.sql` | Preencher regras (D02/D03) no Admin. |
| **CAF-000155** | [FEAT] Entrada de estoque por XML da NF-e de compra | Concluída | `migration_caf_000155_entrada_estoque_nfe_compra.sql` | `caf-000155-xml-nfe.test.js`, `nfe_compras.test.sql` | Falta preencher o CNPJ em produção e validar com XMLs reais de fornecedores (D03). |
| **CAF-000156** | [FEAT] Assinatura / clube do café com Pix Automático | Rascunho | — | — | — |
| **CAF-000157** | [FEAT] Maquininha integrada ao PDV (TEF / Smart POS) | Rascunho | — | — | — |
| **CAF-000158** | [FIX] Correção das RPCs get_resumo_financeiro (404 sem parâmetros) e admin_create_user (pgcrypto gen_salt) | Concluída | `migration_caf_000158_correcao_rpcs_pgcrypto_financeiro.sql` | `caf-000158-correcao-rpcs-get-resumo-financeiro-admin-create-user.test.js` | — |
| **CAF-000159** | [FIX] Correção da RPC criar_pedido (coluna p.estacao inexistente -> c.estacao) | Concluída | `migration_caf_000159_correcao_criar_pedido_estacao.sql` | `caf-000159-correcao-rpc-criar-pedido-estacao.test.js` | — |
| **CAF-000160** | [FIX] Sincronização de Relógio no KDS sem Erro 401 em auth/v1/health (RPC get_server_time) | Concluída | `migration_caf_000160_get_server_time.sql` | `caf-000160-kds-sincronizacao-relogio-sem-401.test.js` | — |
| **CAF-000161** | [FIX] Resolução dos Alertas Dependabot #3, #4, #5, #7 e #8 (cross-spawn e minimatch) | Concluída | — | `caf-000161-dependabot-cross-spawn-minimatch.test.js` | — |
| **CAF-000162** | [FEAT] "Como chegar" com rota direta no Google Maps | Concluída | — | `caf-000162-como-chegar-google-maps.test.js` | — |
| **CAF-000163** | [FIX] Revogar escrita de anon e authenticated nas views | Concluída | `migration_caf_000163_revoga_escrita_views.sql` | `caf-000163-revoga-escrita-views.test.js` | — |
| **CAF-000164** | [FIX] Valor da cobrança Pix decidido pelo servidor | Em andamento | `migration_caf_000164_pix_valor_no_servidor.sql` | `caf-000164-pix-valor-no-servidor.test.js` | — |
| **CAF-000165** | [UI] Usabilidade da interface do garçom (PDV no celular) | Em revisão | — | `caf-000165-usabilidade-garcom.test.js` | — |
| **CAF-000166** | [UI] Usabilidade da Cozinha/KDS: tudo alcançável no celular, legível de longe e sem toque sem volta | Em revisão | — | `caf-000166-usabilidade-kds.test.js` | — |
| **CAF-000167** | [UI] Usabilidade do Admin: modais, retorno das ações, formulários, celular, navegação e acessibilidade | Em revisão | — | `caf-000167-usabilidade-admin.test.js` | — |
| **CAF-000168** | [UI] Usabilidade da interface do Totem: pagamento, preço, carrinho e troca de cliente | Em revisão | `migration_caf_000168_totem_preco_meio_a_meio_simulacao.sql` | `caf-000168-usabilidade-totem.test.js` | — |
| **CAF-000169** | [UI] Usabilidade do cardápio no celular: pedido pelo QR da mesa e retirada sem becos sem saída | Em revisão | — | `caf-000169-usabilidade-cardapio-cliente.test.js` | — |
| **CAF-000170** | [UI] Usabilidade do painel de retirada: senhas prontas visíveis, fila inteira na TV e avisos de falha | Concluída | `migration_caf_000170_painel_retirada.sql` | `caf-000170-painel-retirada-banco.test.js`<br>`caf-000170-painel-retirada-tela.test.js` | — |
| **CAF-000171** | [FIX] Pedido com adicional de id textual e botão "Pedir" nos combos | Concluída | `migration_caf_000171_pedido_adicional_id_textual.sql` | `caf-000171-combo-pedir.test.js`<br>`pedido_adicional_id_textual.test.sql` | — |
| **CAF-000172** | [FEAT] Período de férias: loja fechada e aviso na sinaleira de horário | Em revisão | `migration_caf_000172_ferias.sql` | `caf-000172-ferias.test.js` | — |

---

## 2. Migrations com Numeração Divergente da SDD (Mapeadas)

As seguintes 11 migrations foram criadas com nomenclatura histórica anterior à padronização. Para preservar a segurança do histórico e evitar riscos de reaplicação em produção, **elas não foram renomeadas**, mas receberam no topo o comentário oficial `-- Implementa: CAF-0000NN` e estão mapeadas abaixo:

| Arquivo de Migration | SDD Correspondente | Assunto / Tema |
|---|---|---|
| `supabase/migration_caf_000005.sql` | CAF-000006 | Produto esgotado |
| `supabase/migration_caf_000006_estacoes.sql` | CAF-000007 | Estação bar × cozinha |
| `supabase/migration_caf_000021_cliente_viagem.sql` | CAF-000010 | Cliente em pedidos para viagem |
| `supabase/migration_caf_000022_transferir_mesa.sql` | CAF-000011 | Transferência de mesa |
| `supabase/migration_caf_000023_taxa_desconto.sql` | CAF-000013 | Taxa de serviço e desconto manual |
| `supabase/migration_caf_000024_relatorios.sql` | CAF-000014 | Relatórios de vendas e admin |
| `supabase/migration_caf_000025_caixa.sql` | CAF-000015 | Controle de abertura e fechamento de caixa |
| `supabase/migration_caf_000026_idempotencia.sql` | CAF-000018 | Idempotência e tolerância a queda de conexão |
| `supabase/migration_caf_000027_conclusao_estacao.sql` | CAF-000022 | Conclusão individual de estação KDS |
| `supabase/migration_caf_000028_itens_lancados_depois.sql` | CAF-000024 | Itens lançados depois em pedido em andamento |
| `supabase/migration_caf_000029_tempo_alvo_semaforo.sql` | CAF-000025 | Tempo alvo e semáforo KDS |

---

## 3. Ordem Oficial de Aplicação das Migrations

A ordem sequencial auditada e canônica é definida em:
👉 **[`supabase/migrations.manifest.json`](../supabase/migrations.manifest.json)** (CAF-000116).

Para aplicar ou auditar as migrations automaticamente com validação de checksum:
```bash
npm run db:migrate -- --dry-run
npm run db:migrate
```

A sequência compreende:
1. `pedidos_schema.sql` (schema base inicial do sistema)
2. `migration_CAF-000001.sql` até `migration_caf_000044_caixa_fix.sql`
3. `migration_caf_000061_cupons_desconto.sql` até `migration_caf_000069_menu_analytics.sql`
4. `migration_caf_000072_baseline_producao.sql` (reconciliação baseline de produção)
5. Migrations de correções e estabilização sequenciais:
   - `migration_caf_000073_fechamento_conta_mesa.sql`
   - `migration_caf_000074_correcao_estoque_ficha_tecnica.sql`
   - `migration_caf_000075_validacao_adicionais_xss.sql`
   - `migration_caf_000076_correcao_cashback.sql`
   - `migration_caf_000077_cupons_uso_unico.sql`
   - `migration_caf_000078_financeiro_despesas.sql`
   - `migration_caf_000079_pix_admin_taxas_caixa.sql`
   - `migration_caf_000080_fuso_horario.sql`
   - `migration_caf_000081_seguranca_pin_rls.sql`
   - `migration_caf_000082_seguranca.sql`
   - `migration_caf_000083_pendencias_operacao.sql`
   - `migration_caf_000103_totem_animacao_fundo.sql`
   - `migration_caf_000104_correcao_prioridade_pedidos.sql`
   - `migration_caf_000106_habilitar_rls_todas_tabelas.sql`
   - `migration_caf_000107_hardening_supabase_advisors.sql`
   - `migration_caf_000108_integridade_transferencia_fechamento_caixa.sql`
   - `migration_caf_000110_combos_kits.sql`
   - `migration_caf_000111_lotes_validade_peps_sugestao_compras.sql`
   - `migration_caf_000112_fechamento_parcial_mesa.sql`
   - `migration_caf_000113_dre_gerencial_recebiveis_metas.sql`
   - `migration_caf_000115_erros_cliente.sql`
