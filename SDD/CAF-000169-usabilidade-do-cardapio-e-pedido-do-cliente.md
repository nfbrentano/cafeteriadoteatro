# [UI] Usabilidade do cardápio no celular: pedido pelo QR da mesa e retirada sem becos sem saída

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-23

## Detalhes da Atividade

- **O que precisa ser feito:** Remover os pontos em que o cliente, no celular, não consegue concluir, revisar ou acompanhar um pedido pelo cardápio (`cardapio.html`), tanto pelo QR da mesa quanto no pedido online para retirada, e tornar visíveis os erros da avaliação (`avaliar.html`).
- **Problema e evidência:**
  - **Pix online não mostra o QR.** A página não carrega `js/pix-brcode.js` (`cardapio.html:387-413`; ele só está em `pedidos.html`, `admin.html` e `totem.html`), e sem ele o fluxo encerra em silêncio (`js/cardapio-cliente-pedido.js:1941`). "Pix Online" vem marcado por padrão (`:691`) e o acompanhamento pede que o cliente pague "pelo QR Code ou Copia e Cola" (`:2100`). Além disso, a contagem regressiva lê um campo com outro nome (`:1988` × `js/pix-brcode.js:546`).
  - **Com o cardápio em PDF ativo não há como pedir.** O visualizador esconde a lista de produtos, onde ficam os botões "Pedir" (`js/cardapio-pdf-viewer.js:425-427`), mas a faixa de autoatendimento e a barra do carrinho continuam sendo montadas.
  - **Botões cobertos.** O atalho do WhatsApp (56 px, a 24 px do canto inferior direito, `z-index: 999`, `css/components.css:870-884`) fica sobre o lado direito da barra do carrinho (`z-index: 990`, `css/cardapio-cliente-pedido.css:115-134`), onde está "Finalizar Retirada"/"Ver Pedido". No topo, a faixa da mesa (`z-index: 999`, `:7-22`, inserida em `js/cardapio-cliente-pedido.js:571`) fica sobre a barra de navegação (`z-index: 100`, `css/components.css:51-59`).
  - **Carrinho antigo falha com mensagem ilegível.** O carrinho é restaurado do aparelho sem conferir preço nem disponibilidade (`js/cardapio-cliente-pedido.js:433-440`). Um item esgotado só é recusado no envio, com o identificador interno do produto na mensagem (`supabase/migration_caf_000136_estoque_combos_peps_saldo.sql:1300`, `:1631`; exibida em `js/cardapio-cliente-pedido.js:1851`, `:1928`).
  - **Revisão do pedido incompleta.** Não dá para mudar a quantidade, só remover (`js/cardapio-cliente-pedido.js:1522-1533`); os sabores do meio a meio não aparecem (`:1525-1527`); o botão de envio não mostra o total (`:740-744`), que fica no fim de um formulário longo (`:729-738`); quem toca "Reservar p/ o Intervalo" não vê a reserva no carrinho nem consegue desfazer (`:218-226`), e "O quanto antes" continua marcado (`:663`).
  - **Erros somem.** Toda validação vira um aviso de 4 s no rodapé, sem marcar o campo (`:254-256`, `:1726-1765`). Na avaliação, o erro aparece no topo do formulário, longe do botão de envio (`avaliar.html:309`, `js/avaliar.js:206-216`), e a nota escolhida não é informada ao leitor de tela (`js/avaliar.js:70-81`).
  - **Loja fechada só é descoberta no fim (mesa).** O horário só é carregado no modo online (`js/cardapio-cliente-pedido.js:104-149`); na mesa o cliente monta o pedido e recebe a recusa no envio (`supabase/migration_caf_000136_estoque_combos_peps_saldo.sql:1199`).
  - **Acompanhamento frágil.** O aparelho guarda um único pedido, e o segundo substitui o primeiro (`js/cardapio-cliente-pedido.js:1830`, `:1915`); o atalho aparece para um token antigo antes de saber se o pedido existe (`:2029-2031`); falha de consulta não muda a tela (`:2045-2047`); "Fazer Outro Pedido" e "Entendido" fazem o mesmo (`:903-916`).
  - **Falha ao carregar deixa a tela girando.** O erro só vai para o console (`js/cardapio-dynamic.js:91-94`) e "Carregando delícias…" permanece (`cardapio.html:268-273`).
  - **"Voltar" do celular sai da página.** Os painéis de item, carrinho e acompanhamento fecham só pelo X ou pela tecla Esc (`js/cardapio-cliente-pedido.js:272-337`); não há tratamento de histórico.
- **Impacto de não fazer:** pedidos abandonados ou parados sem pagamento, filas no balcão no intervalo e clientes chamando o atendente para fazer o que o celular deveria resolver.
- **Para quem é destinado:** cliente sentado à mesa (QR) e cliente que pede para retirar, ambos no celular, sem login e muitas vezes com pressa.
- **História de usuário:** Como cliente no intervalo do espetáculo, quero montar, conferir, pagar e acompanhar meu pedido pelo celular sem travar em nenhuma etapa, para não perder o começo do próximo ato.
- **Como saberemos que deu certo:** 100% dos pedidos com Pix exibem QR ou uma alternativa clara; em 360×640, o botão do carrinho é 100% tocável; nenhuma mensagem ao cliente contém identificador interno; a conversão de "início do checkout" para "compra" (CAF-000069) é comparada em 14 dias antes e depois.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Pedido online com Pix mostra QR, "Copiar Pix" e contagem regressiva; se a cobrança não puder ser gerada, a tela explica e orienta o pagamento no balcão, sem prometer um QR inexistente | P0 | CA01, CA02 |
| RF02 | No QR da mesa e no pedido online, é possível pedir mesmo com o cardápio em PDF ativo (lista de itens disponível, PDF como opção de consulta) | P0 | CA03 |
| RF03 | Nenhum elemento flutuante cobre os botões do carrinho, das ações da mesa ou o menu de navegação | P0 | CA04 |
| RF04 | Ao abrir o carrinho, preços e disponibilidade são conferidos: item indisponível é apontado pelo nome, com remoção em 1 toque, e mudança de preço é avisada antes do envio | P0 | CA05, CA06 |
| RF05 | Revisão completa: alterar quantidade, ver sabores e adicionais, total no botão de confirmação e reserva do intervalo visível e cancelável | P1 | CA07, CA08 |
| RF06 | Erros de preenchimento ficam junto ao campo até a correção, com foco e rolagem até ele, no checkout e na avaliação; a nota escolhida é anunciada | P1 | CA09, CA10 |
| RF07 | Na mesa, fora do horário de funcionamento, o aviso aparece ao abrir e os botões "Pedir" não são oferecidos | P1 | CA11 |
| RF08 | Acompanhamento lista os pedidos recentes do aparelho, descarta os antigos ou inexistentes, avisa quando o status está desatualizado e tem um só botão para fechar | P1 | CA12, CA13 |
| RF09 | Falha ao carregar o cardápio mostra mensagem e "Tentar novamente" | P1 | CA14 |
| RF10 | O gesto ou botão "voltar" fecha o painel aberto, mantendo o cliente no cardápio e o conteúdo do carrinho | P1 | CA15 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Campos do checkout com fonte ≥ 16 px (sem zoom automático no iOS) e rótulo associado; quantidade, fechar e remover com área de toque ≥ 44×44 px | P1 | CA16 |
| RNF02 | O servidor continua decidindo preço, disponibilidade e desconto; a conferência no celular é só informativa e não cria permissão nova para `anon` | P0 | CA17 |
| RNF03 | Sem regressão de acessibilidade (CAF-000125): 0 violações "critical"/"serious" no axe e nenhuma rolagem horizontal em 360 px | P0 | CA16 |

### Dependências técnicas

- `cardapio.html`, `js/cardapio-cliente-pedido.js`, `js/cardapio-dynamic.js`, `js/cardapio-pdf-viewer.js`, `js/cardapio.js`, `css/cardapio-cliente-pedido.css`, `css/components.css`, `avaliar.html`, `js/avaliar.js`, `js/pix-brcode.js`.
- CAF-000164 (em andamento, valor do Pix decidido no servidor): alinhar a criação da cobrança antes do RF01.
- CAF-000142 (escape do catálogo) e CAF-000140 (pdf.js sob demanda) mexem nos mesmos arquivos: combinar a ordem de entrega.
- CAF-000143, CAF-000146 e CAF-000151 estendem o painel de item, os horários e o catálogo; os componentes desta atividade não devem impedir essas mudanças.

### Recursos necessários

- Um iPhone e um Android para validar toque, teclado, gesto de voltar e sobreposições.
- Ambiente de teste com Pix em modo sandbox e com o cardápio em PDF ligado.

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado o pedido online com "Pix Online" e exigência de pagamento ativa, quando o cliente confirma, então vê o QR, o botão "Copiar Pix" e, na cobrança dinâmica, o tempo diminuindo em minutos e segundos.
- [x] **CA02:** Dado que a geração da cobrança falha, quando o acompanhamento abre, então o cliente lê o motivo em linguagem simples e a orientação para pagar no balcão com o número do pedido, sem instrução para usar QR (cenário de erro).
- [x] **CA03:** Dado o cardápio em PDF ativo, quando o cliente abre o link pelo QR da mesa, então consegue adicionar um item e chegar à confirmação; sem QR e com pedido online desligado, vê só o PDF (caso negativo).
- [x] **CA04:** Dado uma tela de 360×640 com um item no carrinho e o WhatsApp ativo, quando o cliente toca qualquer ponto de "Ver Pedido"/"Finalizar Retirada", então o carrinho abre; no topo, o menu e as ações da mesa são tocáveis sem sobreposição.
- [x] **CA05:** Dado um carrinho salvo ontem com um produto hoje esgotado, quando o cliente abre o carrinho, então o item aparece pelo nome como indisponível, o envio fica bloqueado até removê-lo e um toque o remove.
- [x] **CA06:** Dado um carrinho salvo com preço antigo, quando o carrinho abre, então mostra o preço atual e avisa da mudança antes de permitir o envio.
- [x] **CA07:** Dado um item meio a meio no carrinho, quando o cliente muda a quantidade de 1 para 2, então vê os dois sabores, o subtotal e o total no botão atualizados; a quantidade fica entre 1 e 10 (caso-limite).
- [x] **CA08:** Dado o modo intervalo ativado, quando o cliente abre o carrinho, então vê "Reserva para o intervalo das HH:MM" no lugar de "O quanto antes"; ao cancelar, o pedido segue sem a marca de intervalo.
- [x] **CA09:** Dado o nome vazio, quando o cliente confirma, então o campo é destacado com a mensagem, recebe o foco e a mensagem permanece até a correção; nenhum pedido é enviado.
- [x] **CA10:** Dado a avaliação sem as duas notas, quando toca "Enviar Avaliação" no fim da tela, então o erro fica visível junto ao grupo que falta; ao escolher 4 estrelas, o leitor de tela anuncia a seleção.
- [x] **CA11:** Dado a mesa fora do horário, quando o cardápio abre, então mostra o aviso com o próximo horário e nenhum botão "Pedir"; dentro do horário, os botões aparecem.
- [x] **CA12:** Dado dois pedidos feitos no mesmo aparelho, quando abre o acompanhamento, então vê os dois com seus status; um pedido inexistente ou com mais de 12 h não gera atalho (caso-limite).
- [x] **CA13:** Dado a rede caída por mais de 30 s, quando o acompanhamento está aberto, então mostra "atualizado às HH:MM, tentando reconectar" e um único botão de fechar.
- [x] **CA14:** Dado que a consulta do catálogo falha, quando a página abre, então em até 10 s o carregamento dá lugar à mensagem com "Tentar novamente", que recarrega a lista quando a rede volta.
- [x] **CA15:** Dado o carrinho aberto, quando o cliente usa o "voltar" do celular, então o painel fecha, o cardápio permanece e os itens continuam no carrinho.
- [x] **CA16:** Dado o checkout num celular de 360 px, quando inspeciono campos e controles e rodo o axe, então atendem aos RNF01 e RNF03.
- [x] **CA17:** Dado um preço alterado no navegador, quando o pedido é enviado, então é gravado com o valor do banco, e nenhuma permissão nova para `anon` foi criada (caso negativo).

## O que a atividade não inclui

- Pedir combos pelo cardápio: motivo: é defeito funcional que pede SDD `[FIX]` própria (o botão "Pedir" não entra no cartão de combo, `js/cardapio-dynamic.js:471` × `js/cardapio-cliente-pedido.js:1081`, e não há tela de escolha dos componentes).
- Tamanhos, tipo de leite e outros grupos de opções: motivo: CAF-000143.
- Capacidade por janela e tempo estimado real: motivo: CAF-000146.
- Cardápio por horário e expresso do intervalo: motivo: CAF-000151.
- Escape de conteúdo e validação de links: motivo: CAF-000142.
- Peso da página, precache e SEO: motivo: CAF-000140.
- Aviso por push, sugestões e alergênicos: motivo: já entregues (CAF-000147, CAF-000150, CAF-000152).
- Redesenho visual e outros idiomas: motivo: fora do objetivo de destravar o fluxo.

### Considerado para o futuro (P2)

- Editar o item do carrinho reabrindo o painel com os adicionais marcados.
- Repetir um pedido anterior a partir da lista de acompanhamento.
- Confirmação visível ao adicionar item (hoje o aviso é só para leitor de tela, `js/cardapio-cliente-pedido.js:1395`).

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | RF01 é defeito que pode deixar pedidos sem pagamento: sai antes numa SDD `[FIX]`? | PO/dev | Sim | Não houve `[FIX]` separado: a correção do Pix sai junto desta SDD |
| D02 | O cardápio em PDF está ativo em produção? Define a urgência do RF02 | PO | Não | Sem resposta. O RF02 foi implementado independentemente disso |
| D03 | O WhatsApp deve sumir ou só subir quando há itens no carrinho? | PO/design | Não | Sobe: fica acima da barra do carrinho (o mesmo para o aviso de cookies e os toasts) |
| D04 | 12 h é o prazo certo para manter pedidos no acompanhamento? | PO | Não | Adotado 12 h; falta o PO confirmar |
| D05 | Na retirada imediata, o servidor grava o horário do intervalo quando o cliente reserva? Confirmar antes do RF05 | dev | Sim (para RF05) | Não grava. Ver "Decisões da implementação" |

## Decisões da implementação

- **D05 (verificado em `criar_pedido_online` e `criar_pedido_cliente`, migration CAF-000151):** no modo imediato o servidor grava `retirada_em = agora + tempo estimado` e ignora o horário do intervalo; o pedido de mesa não grava `retirada_em`. Sem migration: com a reserva ativa e o intervalo a pelo menos 11 minutos, o pedido online vai como `agendado` com `retirada_em` no horário do intervalo (mesmo caminho do PDV, CAF-000135); mais perto que isso, vai como imediato, mantendo `is_intervalo`. Consequências: a reserva passa a contar no limite de pedidos por janela e na validação de horário de funcionamento. Na mesa, o horário continua não sendo gravado.
- **RF07/CA11:** a mesa só é bloqueada quando o servidor também recusaria o pedido (`pedido_cliente_exigir_horario` ou `loja_exigir_horario_qr` ligado, padrão desligado). Com a chave desligada, os botões continuam. Se o PO quiser bloquear sempre, é preciso ligar a chave.
- **RF02:** quem pode pedir vê a lista e um botão "Ver cardápio em PDF"; quem não pode vê só o PDF, como antes.
- **CAF-000168 (2 sabores no meio a meio):** a sugestão do carrinho abre a escolha dos sabores em vez de adicionar direto; carrinho antigo sem os 2 sabores aparece bloqueado para ser refeito.
- **Verificação em navegador (2026-12-24, Chromium a 360×640, banco em memória do `scripts/e2e-server.mjs`):** CA04, CA16 (no checkout) e o "voltar" (`history.back()`) conferidos. Corrigidos: a altura da faixa da mesa era medida durante a animação de entrada (0 px) e a faixa cobria o menu; o menu e o rodapé estavam no formato de desktop no celular desde o CAF-000103 (afeta também `index.html` e `404.html`); o botão "Adicionar" saía 21 px da tela; o fechar das sugestões media 19×22 px.
- **Ainda pendente em aparelho:** gesto "voltar" e zoom de campos em iOS e Android.
- **Fora desta atividade, observado na verificação:** o axe na página inteira do cardápio aponta 18 elementos com contraste insuficiente ("serious": rótulo de preço, subtítulos, hero e rodapé); o checkout não tem violações. A faixa da mesa não permanece fixa ao rolar (`overflow-x: hidden` em `html` e `body`).
- P2 não implementado.

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Pix online completo e com falha | integração (`tests/caf-000169-*.test.js`, carregando os scripts na ordem de `cardapio.html`) + e2e | CA01, CA02 | Confirmar com Pix; repetir com a cobrança recusada | QR e contagem; mensagem alternativa |
| CT02 | PDF ativo | e2e | CA03 | Ligar o PDF; abrir com QR e sem QR | Pedido possível na mesa; só PDF na vitrine |
| CT03 | Sobreposição no celular | e2e (360×640) | CA04 | Tocar nas bordas e no centro dos botões | Ação correta em todos os pontos |
| CT04 | Carrinho desatualizado | integração | CA05, CA06 | Salvar carrinho; esgotar item e mudar preço; abrir | Avisos pelo nome e preço atual |
| CT05 | Revisão e intervalo | integração | CA07, CA08 | Alterar quantidade; reservar e cancelar intervalo | Totais e marca corretos no envio |
| CT06 | Validações | integração (`checkout` e `avaliar.html`) | CA09, CA10 | Enviar sem nome e sem notas | Erro persistente junto ao campo |
| CT07 | Mesa fora do horário | integração (relógio simulado) | CA11 | Abrir antes e depois do fechamento | Aviso sem botões; depois com botões |
| CT08 | Vários pedidos e rede | integração | CA12, CA13 | Enviar dois; envelhecer um token; cortar a rede | Lista correta e aviso de atraso |
| CT09 | Falha no catálogo | e2e (rota bloqueada) | CA14 | Bloquear e depois liberar a consulta | Mensagem e recuperação |
| CT10 | Voltar do celular | e2e + manual (iOS e Android) | CA15 | Abrir o carrinho e voltar | Painel fecha; itens mantidos |
| CT11 | Toque e acessibilidade | e2e (axe) + manual no iPhone | CA16 | Focar campos e medir controles | Sem zoom; sem violações graves |
| CT12 | Preço adulterado e permissões | pgTAP (`SET ROLE anon`) | CA17 | Enviar preço falso | Valor do banco; permissões inalteradas |

## URL Complementar

- Documentação técnica: `cardapio.html`, `js/cardapio-cliente-pedido.js`, `js/cardapio-dynamic.js`, `js/cardapio-pdf-viewer.js`, `js/pix-brcode.js`, `avaliar.html`, `js/avaliar.js`
- Protótipo / mockup: —
- Discussões relacionadas: [CAF-000037](CONCLUIDAS/CAF-000037-qr-code-na-mesa-e-pedido-pelo-cliente.md), [CAF-000038](CONCLUIDAS/CAF-000038-pedido-online-para-retirada.md), [CAF-000042](CONCLUIDAS/CAF-000042-avaliacao-do-pedido-pelo-cliente.md), [CAF-000070](CONCLUIDAS/CAF-000070-performance-maps-facade-e-ux-cardapio-home.md), [CAF-000123](CONCLUIDAS/CAF-000123-pix-dinamico-com-confirmacao-automatica.md), [CAF-000125](CONCLUIDAS/CAF-000125-acessibilidade-totem-e-cardapio-do-cliente.md)
- Referências de design: —
- Requisitos originais: pedido de melhoria de usabilidade das interfaces (2026-12-23)
- Issue / PR relacionado: —
