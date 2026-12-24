# [UI] Usabilidade da interface do garçom (PDV no celular)

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-24

## Detalhes da Atividade

- **O que precisa ser feito:** corrigir os pontos da tela `pedidos.html` que, no celular, fazem o garçom errar, se perder ou demorar ao lançar, conferir e entregar pedidos.
- **Problema e evidência:** as propostas de `CONCLUIDAS/ANALISE_PEDIDOS_MOBILE.md` e `CONCLUIDAS/MELHORIAS_UX.md` foram implementadas, mas um novo teste em 2026-12-23 (viewport 375×812, servidor E2E local com banco de teste) mostrou problemas que restam ou surgiram depois:

| # | Problema | Como foi verificado | Evidência no código |
|---|----------|---------------------|---------------------|
| P1 | Na gaveta do pedido, a lista de itens fica com **27 px de altura** (para 239 px de conteúdo) e o formulário com 589 px. O garçom não consegue conferir o pedido antes de enviar. | Medido no navegador, 2 itens no carrinho | `pedidos.html:176-312`, `css/pedidos.css:2018-2027` |
| P2 | Quando um card mostra o contador `– 1 +`, a grade passa a **410 px em tela de 375 px** e a coluna direita fica cortada. | Medido no navegador (`scrollWidth`) | `css/pedidos.css:1825-1827` |
| P3 | O aviso "Adicionando itens à X" continua na tela depois de trocar para outra mesa, mostrando a **mesa errada**. | Reproduzido: aviso "BALCAO" com "BALCÃO" selecionado | `js/pdv/mesas.js:89-111` |
| P4 | Tocar numa mesa livre na aba Mesas, com itens no carrinho, leva ao pedido com **"Enviar para Cozinha" desabilitado**, sem explicação. | Reproduzido com M-02 e 1 item | `js/pdv/mesas.js:361-365` (não dispara `change`) |
| P5 | O botão de envio é habilitado só com o nome do cliente, mas o envio é recusado por falta de mesa. | Leitura do código | `js/pdv/carrinho.js:527-534` e `:973-975` |
| P6 | "Cancelar adição" **apaga o carrinho inteiro** sem confirmar e sem desfazer. | Leitura do código | `js/pdv/mesas.js:877-888` |
| P7 | Na aba Mesas, "Pedidos em Andamento" começa a **1.259 px** do topo (14 mesas no banco de teste). Pedido pronto fica a mais de uma tela de rolagem. | Medido no navegador | `pedidos.html:268-303` |
| P8 | O filtro "Prontos p/ Servir" e o contador de prontos consideram só `concluido`, mas os cards também tratam `pronto` como pronto. | Leitura do código | `js/pdv/mesas.js:221`, `:390`, `:402` |
| P9 | "Fechar Conta", "Adicionar Itens", "Mais ações", "Cancelar", "Voltar" e as sugestões aparecem como **botões cinza padrão do navegador**, sem ação principal destacada. As classes `btn--*` não têm estilo em `pedidos.css`. | Observado; fundo computado `rgb(239,239,239)` | `pedidos.html:404-406`, `css/pedidos.css` |
| P10 | O botão "⚡ Priorizar" tem **25 px de altura**. | Medido no navegador | `css/pedidos.css:3333-3346` |
| P11 | Segurar 800 ms sobre um produto abre "marcar como esgotado". É um gesto escondido e fácil de disparar sem querer durante o atendimento. | Leitura do código (não testado em aparelho) | `js/pdv/catalogo.js:361-379` |
| P12 | No seletor de mesas, códigos quebram em duas linhas ("M- / 03"). | Observado | `css/pedidos.css` (`.mesa-btn-card`) |
| P13 | Transferir/juntar mesas usa lista só com códigos, sem indicar quais estão ocupadas. | Leitura do código | `js/pdv/mesas.js:685-693` |

- **Impacto de não fazer:** pedido lançado na mesa errada, itens conferidos de memória, carrinho perdido e pedido pronto esfriando no balcão, principalmente no intervalo do espetáculo.
- **Para quem é destinado:** garçom ou barista que atende em pé, com uma mão, no celular.
- **História de usuário:** Como garçom, quero ver o que estou enviando, para qual mesa e o que já está pronto, para atender rápido sem errar.
- **Como saberemos que deu certo:**
  - Em 375×812, pelo menos 3 itens do carrinho visíveis sem rolar.
  - 0 rolagem horizontal em 360, 375 e 430 px.
  - Pedido pronto visível em no máximo 1 toque, sem rolar.
  - Nenhum botão do fluxo com menos de 44 px de altura.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | A gaveta do pedido prioriza itens, total e envio. Cliente, viagem, prioridade, intervalo, observação e pagamento ficam numa seção "Mais opções" recolhida, que mostra um resumo do que foi marcado. | P0 | CA01, CA02 |
| RF02 | A grade de produtos não ultrapassa a largura da tela em nenhum estado do card. | P0 | CA03 |
| RF03 | A mesa exibida (seletor, etiqueta do carrinho e aviso de adição) é sempre a mesma para a qual o pedido será enviado, venha a escolha da grade, da aba Mesas ou de "Adicionar Itens". | P0 | CA04, CA05 |
| RF04 | Quando o envio está bloqueado, a tela diz o motivo e leva à correção (ex.: "Escolher mesa"). A regra que habilita o botão é a mesma que valida o envio. | P0 | CA06 |
| RF05 | "Cancelar adição" não descarta itens sem chance de desfazer. | P0 | CA07 |
| RF06 | Pedidos prontos aparecem no topo da aba Mesas, antes da grade de mesas, com "Entregue" à mão. Contador e filtro usam o mesmo critério dos cards. | P1 | CA08, CA09 |
| RF07 | Ações das telas de mesa, fechamento de conta e carrinho têm estilo próprio, com uma ação principal destacada e altura mínima de 44 px. | P1 | CA10 |
| RF08 | Marcar produto como esgotado passa a ser uma ação explícita e visível para quem tem permissão, em vez de só o toque longo. | P1 | CA11 |
| RF09 | Seletor de mesas e transferir/juntar mostram código em uma linha e a situação (livre/ocupada). | P1 | CA12 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Layout correto em 360×640, 375×812 e 430×932, respeitando `env(safe-area-inset-bottom)`. | P0 | CA01, CA03 |
| RNF02 | Fila offline, rascunho do carrinho e envio otimista continuam funcionando como hoje. | P0 | CA13 |
| RNF03 | Desktop (≥ 900 px) sem regressão de layout. | P1 | CA14 |

### Dependências técnicas

- `pedidos.html`, `css/pedidos.css`, `js/pdv/carrinho.js`, `js/pdv/mesas.js`, `js/pdv/catalogo.js`.
- Coordenar com a CAF-000137 (PDV usando módulos utils) para não editar os mesmos trechos em paralelo.
- Coordenar com a CAF-000143 (grupos de opções obrigatórios), que altera o modal de montagem. Esse modal fica fora daqui.
- Sem migrations.

### Recursos necessários

- Um celular Android e um iPhone para validar toque longo, teclado aberto e área segura.
- Meia hora de observação ou conversa com quem atende, para confirmar a ordem das prioridades.

## Critérios de Aceitação / Entregas

- [ ] **CA01:** Dado um carrinho com 5 itens em tela de 375×812, quando abro o pedido, então vejo pelo menos 3 itens, o total e o botão de envio sem rolar.
- [x] **CA02:** Dado que marquei "Para viagem" e escrevi uma observação, quando recolho "Mais opções", então o resumo indica as duas escolhas.
- [ ] **CA03:** Dado um celular de 360 a 430 px, quando há produtos com contador no card, então não existe rolagem horizontal nem conteúdo cortado.
- [x] **CA04:** Dado que o aviso "Adicionando itens à M-01" está visível, quando escolho a M-02, então o aviso some ou passa a citar M-02, e o pedido é gravado na M-02.
- [x] **CA05:** Dado um carrinho com itens e sem mesa, quando toco numa mesa livre na aba Mesas, então volto ao pedido com a mesa preenchida e o envio habilitado.
- [x] **CA06:** Dado um carrinho com itens, nome de cliente e sem mesa nem viagem, quando olho o botão de envio, então ele informa que falta a mesa e um toque abre o seletor. Com carrinho vazio, continua desabilitado.
- [x] **CA07:** Dado que estou adicionando itens a uma mesa e já escolhi 2 produtos, quando toco em "Cancelar adição", então posso desfazer por 5 s e recuperar os 2 itens e a mesa.
- [x] **CA08:** Dado um pedido pronto e 14 mesas cadastradas, quando abro a aba Mesas, então o pedido pronto e o botão "Entregue" aparecem sem rolar.
- [x] **CA09:** Dado pedidos com status `concluido` e `pronto`, quando filtro "Prontos p/ Servir", então ambos aparecem e entram no contador.
- [ ] **CA10:** Dado o modal da mesa ou o fechamento de conta, quando inspeciono os botões, então há uma ação principal destacada, nenhum botão com estilo padrão do navegador e nenhum com menos de 44 px de altura.
- [ ] **CA11:** Dado um usuário sem permissão de alterar disponibilidade, quando segura um produto, então nada muda. Com permissão, existe uma ação visível para esgotar e reativar, e o toque longo não adiciona o item ao carrinho.
- [ ] **CA12:** Dado o seletor de mesas em 360 px, quando há mesa "M-10" ocupada, então o código aparece numa linha e a ocupação é indicada também na lista de transferir/juntar.
- [x] **CA13:** Dado o aparelho sem internet, quando envio um pedido com "Mais opções" recolhido, então ele entra na fila com todos os dados e é sincronizado depois.
- [ ] **CA14:** Dado uma tela de 1280 px, quando uso o PDV, então carrinho lateral e grade continuam como antes.

## O que a atividade não inclui

- Modal de montagem (adicionais, sabores): motivo: tratado pela CAF-000143.
- Mudanças em regras de pagamento, Pix ou fechamento: motivo: a tarefa é de interface.
- Refatoração do PDV: motivo: é a CAF-000137.
- KDS, admin, totem, cardápio e retirada: motivo: SDDs próprias (CAF-000166 a 000170).

### Considerado para o futuro (P2)

- Categoria "Rápidos" pelos mais vendidos. Hoje é uma lista fixa de palavras (`js/pdv/catalogo.js:7-18`).
- Menu único na barra superior para Som, Tela acesa e Sair, liberando altura.
- Setor/"minhas mesas" para salões maiores.

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Em produção existem também as "mesas" BALCAO, BALCÃO, RETIRADA e VIAGEM, como no banco de teste? Devem sair da grade do salão? | PO/dev | Não | Em aberto. A grade não foi alterada; depende dos dados de produção. |
| D02 | Quem pode marcar produto como esgotado: qualquer atendente ou só com permissão específica? | PO | Não (define CA11) | Decisão da implementação (a confirmar pelo PO): a mesma regra da RPC `toggle_produto_disponivel`, papel `barista` ou `admin`. Sem permissão nova, pois não há migrations. |
| D03 | "Cancelar adição" deve descartar só os itens da adição ou manter o rascunho anterior? | PO | Não | Decisão da implementação (a confirmar pelo PO): descarta só o que entrou durante a adição, mantém o rascunho anterior e oferece "Desfazer" por 5 s. |

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Conferência no celular | e2e | CA01, CA02 | Viewport 375×812, 5 itens, marcar viagem e observação | 3+ itens visíveis; resumo das opções |
| CT02 | Largura da grade | e2e | CA03 | Adicionar produtos em 360, 375 e 430 px | `scrollWidth` igual a `clientWidth` |
| CT03 | Troca de mesa durante adição | e2e | CA04 | Escolher mesa ocupada e depois outra | Aviso coerente; pedido na mesa certa |
| CT04 | Mesa livre pela aba Mesas | e2e | CA05 | Item no carrinho, tocar mesa livre | Envio habilitado |
| CT05 | Envio bloqueado | unit/e2e | CA06 | Só nome do cliente; carrinho vazio | Motivo exibido; vazio desabilitado |
| CT06 | Desfazer cancelamento | e2e | CA07 | Adicionar 2 itens, cancelar, desfazer | Itens e mesa restaurados |
| CT07 | Prontos no topo | e2e | CA08, CA09 | Criar pedidos `concluido` e `pronto` | Ambos no topo, no filtro e no contador |
| CT08 | Botões | e2e | CA10 | Medir altura e estilo nos modais | ≥ 44 px, ação principal destacada |
| CT09 | Esgotado | manual | CA11 | Segurar produto com e sem permissão, Android e iPhone | Conforme CA11 |
| CT10 | Seletor de mesas | manual | CA12 | Abrir seletor e transferir em 360 px | Código em uma linha e situação |
| CT11 | Offline | e2e | CA13 | Desligar rede, enviar, religar | Pedido sincronizado completo |
| CT12 | Desktop | manual | CA14 | Abrir em 1280 px | Sem regressão |

## Notas da implementação (2026-12-24)

- Testes em `tests/caf-000165-usabilidade-garcom.test.js`. Os CAs marcados têm teste de comportamento no DOM.
- CA01, CA03, CA10, CA12 e CA14 dependem de medida em navegador (há apenas teste de estrutura e de regra CSS). CA11 depende de validar o toque longo em Android e iPhone.
- O toque longo foi mantido como atalho para quem tem permissão; a ação visível é o botão "Esgotados" ao lado da busca.
- A faixa de prontos mostra todos os pedidos prontos, sem o filtro "Meus Pedidos"; os cards completos continuam na lista.
- Em telas de 900 px ou mais, "Mais opções" fica sempre aberta, como antes.

## URL Complementar

- Documentação técnica: `js/pdv/`
- Protótipo / mockup: a definir
- Discussões relacionadas: —
- Referências de design: —
- Requisitos originais: `SDD/CONCLUIDAS/ANALISE_PEDIDOS_MOBILE.md`, `SDD/CONCLUIDAS/MELHORIAS_UX.md`
- Issue / PR relacionado: —
