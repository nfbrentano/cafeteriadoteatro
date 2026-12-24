# [UI] Usabilidade da Cozinha/KDS: tudo alcançável no celular, legível de longe e sem toque sem volta

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** — · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-24

## Detalhes da Atividade

- **O que precisa ser feito:** Corrigir e melhorar a interface do KDS (`cozinha.html`) para o uso real no intervalo do espetáculo: celular Android (dispositivo principal, CAF-000103 D01), mãos ocupadas ou molhadas, tela olhada de longe e muitos pedidos ao mesmo tempo. Nenhuma função nova de negócio: a atividade trata do que a equipe consegue ver, alcançar, perceber e desfazer.
- **Problema e evidência:** levantamento por leitura do código em 2026-12-23. As janelas "Esta Tela", "Atalhos" e "Histórico" sem estilo foram confirmadas no servidor E2E local (abrem como `position: static`, abaixo da área visível); os demais itens visuais precisam ser confirmados em aparelho.
  - *Janelas sem estilo:* `cozinha.html:16-17` carrega só `cozinha.css` e `cozinha-itens-prontos.css`, e nenhum dos dois define `.modal-overlay`, `.modal-card` ou `.modal-content` (a definição existe em `css/admin.css:962`, que o KDS não carrega). Assim, "Esta Tela" (`cozinha.html:190`), "Atalhos" (`:273`) e "Histórico" (`:348`) entram no fluxo da página, abaixo de um app de altura total (`css/cozinha.css:114-119`) num `body` com `overflow: hidden` (`:29`): ao tocar, a janela tende a não aparecer.
  - *Histórico inexistente no celular:* o botão fica dentro do cabeçalho da coluna "Prontos" (`cozinha.html:159-163`), e abaixo de 900 px `.column-header` é `display: none !important` (`css/cozinha.css:1210-1212`).
  - *Reimprimir do Histórico não faz nada para pedido entregue:* `cozinhaReimprimir` procura só nos pedidos ativos e retorna em silêncio (`js/cozinha.js:3041-3043`); os entregues saem dessa lista (`:1271`).
  - *Tela em branco entre 861 e 899 px:* o JS trata essa faixa como desktop (`js/cozinha.js:1126`, `:1187`), o CSS só mostra as três colunas a partir de 900 px (`css/cozinha.css:1199-1207`, `:1372-1382`). Ao abrir ou recarregar nessa largura, nenhuma coluna recebe `active-col` (faixa comum em celular deitado).
  - *Controles sem efeito no celular:* os botões "📋 Pedidos" e "📊 Produção" da sub-barra (`cozinha.html:91-101`) só trocam a visão acima de 860 px (`js/cozinha.js:1121-1135`); no celular apenas mudam de cor.
  - *Pedido prioritário ilegível:* o card prioritário tem fundo que escurece até `#1e1e1e` (`css/cozinha.css:1603-1607`) e os itens usam texto `#1C1008`: contraste calculado de 1,12:1, justamente no pedido mais urgente.
  - *Selos e botões claros em fundo claro:* "Priorizar" 1,49:1 (`css/cozinha.css:1631-1637`), "Reimprimir" em alerta 1,49:1 (`:1572-1577`), selo de retirada 1,41:1 (`:1579-1590`), "impresso" 1,60:1 e "não impresso" 2,19:1 (`:1559-1569`).
  - *Lista que volta sozinha:* cada renderização seleciona o primeiro card e chama `scrollIntoView` (`js/cozinha.js:1528`, `:2621-2638`), inclusive para quem usa toque. Há renderização a cada 30 s (`:802-807`, `:1997-1999`) e a cada evento em tempo real, então quem rolou a fila é levado de volta.
  - *Toque sem volta:* um toque na linha marca o item (`js/cozinha.js:1676-1678`) e, no último, o pedido é concluído (`:2371-2373`). O desfazer rápido só existe na tecla Backspace (`:3005-3009`). O botão "Desfazer" desmarca todos os itens da estação (`:2495-2499`), e "Marcar N como prontos" na Produção não tem confirmação nem desfazer (`:2225-2281`).
  - *Falha de gravação parece sucesso:* a conclusão é desenhada antes de gravar; no erro, a tela recarrega (`js/cozinha.js:2476-2479`), mas a recarga sai sem redesenhar se a rede estiver fora (`:1253-1256`). O erro usa o mesmo aviso âmbar de "item novo" por 8 s (`:2283-2285`).
  - *Cancelamento passa despercebido:* há um único aviso, com temporizadores que não são limpos (`js/cozinha.js:1198-1215`), e ele empurra o board para baixo quando aparece (`cozinha.html:126-130`, `css/cozinha.css:247-257`). O aviso de item cancelado exige `payload.old.cancelado === false` (`js/cozinha.js:3516`), mas nenhuma migration define `REPLICA IDENTITY FULL` para `pedido_itens`; com a configuração padrão, a condição não é atendida (confirmar em produção).
  - *Pedido novo fácil de perder:* o som toca para qualquer pedido, inclusive de outra estação ou agendado para mais tarde (`js/cozinha.js:3461-3466`), e não toca quando o agendado entra na fila (`:802-807`). O estado "Mudo" fica escondido em Ferramentas no celular (`cozinha.html:73`).
  - *Letra pequena para ler de longe:* número do pedido em 14 px cinza (`js/cozinha.js:1883`), itens em 16 px (`css/cozinha.css:454-457`), observações em 13 px (`:492-503`), adicionais em 12 px (`js/cozinha.js:1687`). O selo do intervalo lê `horario_retirada`, que não é coluna do pedido, e cai no texto fixo "21:00" (`js/utils/theater-mode.js:76`).
  - *Produção e filtros enganam:* a Produção soma pedidos agendados que ainda não aparecem no board (`js/cozinha.js:2012-2014`), o botão de lote (`white-space: nowrap`, `css/cozinha.css:955-972`) não tem regra para celular, e com o filtro "Intervalo" ativo a coluna diz "Nenhum pedido pendente." mesmo havendo outros ocultos (`js/cozinha.js:1447-1450`, `:1538`).
- **Impacto de não fazer:** Configuração de impressão, histórico e recall inacessíveis no aparelho principal; pedido urgente ilegível; cliente chamado por engano sem pedido pronto; comida preparada para pedido cancelado; pedidos esquecidos no pico.
- **Para quem é destinado:** Barista e cozinheiro, que operam o KDS no celular Android durante o intervalo.
- **História de usuário:** Como cozinheiro com as mãos ocupadas, quero ver de relance o que fazer, ser avisado do que mudou e voltar atrás num toque errado, para não atrasar nem errar pedidos no intervalo.
- **Como saberemos que deu certo:** em 360, 880 e 1280 px, as 3 janelas e as 4 visões são alcançáveis e visíveis; 100% dos textos do card com contraste ≥ 4,5:1; posição de rolagem igual após 2 min de atualizações; toda marcação de preparo reversível em 1 toque; no roteiro manual de pico (20 pedidos, 3 cancelamentos), 3 de 3 cancelamentos percebidos.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | "Esta Tela", "Atalhos" e "Histórico" abrem como sobreposição visível em qualquer largura, com conteúdo rolável, fechamento por ✕, toque fora e Esc, e fechando antes o menu "Ferramentas" | P0 | CA01, CA02 |
| RF02 | Navegação completa no celular: Histórico acessível (com "Reimprimir" funcionando também para entregues), board nunca vazio em nenhuma largura (um único ponto de corte entre uma e três colunas) e nenhum controle visível sem efeito | P0 | CA03, CA04, CA05, CA06 |
| RF03 | Todo texto de card, selo e botão do card legível sobre o próprio fundo, incluindo o card prioritário | P0 | CA07, CA08 |
| RF04 | Atualizações não mexem na rolagem de quem está usando; destaque e rolagem automática de foco só valem para operação por teclado/bump bar | P0 | CA09, CA10 |
| RF05 | Toda ação de preparo por toque (iniciar, concluir, marcar item, marcar lote) oferece "Desfazer" visível, que restaura exatamente o estado anterior; se a gravação falhar, a tela volta ao estado anterior e o erro fica visível até ser fechado | P0 | CA11, CA12, CA13 |
| RF06 | Cancelamento de item ou pedido gera aviso com mesa, número e item, que permanece até "Ciente", não é substituído por outros avisos e não desloca os cards | P0 | CA14, CA15 |
| RF07 | Pedido novo da estação desta tela (inclusive agendado que entra na fila) tem destaque visual até ser visto, além do som; outras estações não alertam; "Mudo" aparece na barra superior | P1 | CA16, CA17, CA18, CA19 |
| RF08 | Hierarquia de leitura à distância: número e mesa, quantidade e item em destaque; adicionais, sabores e observações legíveis; horário do intervalo correto | P1 | CA20, CA21 |
| RF09 | Produção usável no celular e coerente com o board (só pedidos liberados); coluna vazia por causa de filtro diz quantos pedidos estão ocultos e permite limpar o filtro | P1 | CA22, CA23, CA24 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Contraste ≥ 4,5:1 para texto e ≥ 3:1 para texto grande (≥ 24 px), ícones e bordas de controles (WCAG 2.2 AA) | P0 | CA07, CA08 |
| RNF02 | Ações novas ("Desfazer", "Ciente", "Histórico", limpar filtro) com alvo ≥ 44 × 44 px e ≥ 8 px entre alvos | P0 | CA03, CA11, CA14, CA24 |
| RNF03 | Sem rolagem horizontal de 320 a 1920 px | P0 | CA05, CA20, CA22 |
| RNF04 | "Desfazer" fica disponível por pelo menos 8 s e não cobre o botão de ação do card seguinte | P0 | CA11 |
| RNF05 | Sem regressão: atalhos e bump bar (CAF-000029), impressão e trava por estação (CAF-000134), bottom nav e Ferramentas (CAF-000103) e suítes do KDS continuam passando; sem biblioteca nova e sem `onclick` inline (CSP) | P0 | CA25 |

### Dependências técnicas

- `cozinha.html`, `js/cozinha.js`, `css/cozinha.css`, `css/cozinha-itens-prontos.css`, `js/utils/theater-mode.js` (CA21) e `js/utils/kds-regras.js` (liberação de agendados).
- Base entregue: [CAF-000029](CONCLUIDAS/CAF-000029-prioridade-e-operacao-por-teclado.md), [CAF-000030](CONCLUIDAS/CAF-000030-atualizacao-incremental-do-kds.md), [CAF-000103](CONCLUIDAS/CAF-000103-layout-botoes-mobile-first-pedidos-cozinha-totem.md), [CAF-000134](CONCLUIDAS/CAF-000134-kds-fila-de-impressao-trava-por-estacao-ressincronizacao-sla-e-voz.md).
- [CAF-000137](CAF-000137-pdv-kds-usando-modulos-utils-em-centavos-e-cliente-supabase-unico.md) e [CAF-000143](CAF-000143-variacoes-de-bebida-e-grupos-de-opcoes-obrigatorios.md) alteram os mesmos arquivos: combinar a ordem dos PRs. O destaque das opções de preparo é da CAF-000143.
- [CAF-000147](CONCLUIDAS/CAF-000147-aviso-de-pedido-pronto-por-web-push.md): a conclusão avisa o cliente (ver D02).
- Nenhuma migration prevista. A detecção de cancelamento (RF06) não deve depender de `payload.old` completo.

### Recursos necessários

- Um celular Android do porte usado na cozinha (testar em pé e deitado) e, se houver, o tablet ou monitor da estação.
- Teclado numérico ou bump bar e impressora (ou "Salvar como PDF") para a regressão.
- Uma simulação de intervalo com quem trabalha na cozinha, para validar tamanhos de letra na distância real.

## Critérios de Aceitação / Entregas

- [ ] **CA01:** Dado o KDS em 360 px, quando abro Ferramentas e toco "Esta Tela", então o menu fecha e a configuração aparece sobre o board, dentro da área visível, com "Salvar Configuração" alcançável por rolagem.
- [ ] **CA02:** Dado o KDS em 360, 880 ou 1280 px, quando abro "Atalhos" ou "Histórico" e fecho por ✕, toque fora ou Esc, então a janela aparece por inteiro e, ao fechar, o board está como antes.
- [ ] **CA03:** Dado um celular de 360 px, quando procuro o Histórico, então há um acesso visível de no mínimo 44 × 44 px que abre a lista, sem precisar aumentar a tela.
- [x] **CA04:** Dado um pedido já entregue no Histórico, quando toco "Reimprimir", então a comanda entra na fila de impressão ou aparece uma mensagem de erro; nunca fica sem resposta.
- [x] **CA05:** Dado 3 pedidos pendentes, quando abro ou recarrego o KDS em 860, 861, 880, 899 ou 900 px, então os pedidos aparecem sem nenhum toque.
- [x] **CA06:** Dado um celular, quando toco em qualquer controle de visão visível, então a visão correspondente é exibida; não há controle que só mude de cor.
- [ ] **CA07:** Dado um pedido prioritário com adicionais, sabores e observação, quando aparece em qualquer coluna, então nomes, quantidades e complementos têm contraste ≥ 4,5:1 e o card continua identificável como prioritário sem depender só da cor.
- [x] **CA08:** Dado um card com selos de impressão (ambos os estados) e de retirada e os botões "Priorizar" e "Reimprimir", quando meço o contraste, então cada um tem ≥ 4,5:1.
- [x] **CA09:** Dado que rolei a fila até o 8º pedido por toque, quando chega um pedido novo, um item é atualizado e passam 60 s, então o card que eu via continua visível na mesma posição (a lista não volta ao primeiro).
- [x] **CA10:** Dado que não usei teclado, quando o board é desenhado, então nenhum card tem contorno de foco; quando pressiono uma seta, o foco aparece e a lista rola até ele, como hoje.
- [x] **CA11:** Dado um pedido em preparo com 1 de 3 itens marcado, quando toco "Pronto!" e em seguida "Desfazer" (disponível por ≥ 8 s), então o pedido volta a "Em Preparo" com o mesmo item marcado e os outros 2 desmarcados.
- [x] **CA12:** Dado um toque num item ou em "Marcar N como prontos", quando toco "Desfazer", então só os itens afetados por aquela ação voltam ao estado anterior, assim como o status dos pedidos.
- [x] **CA13:** Dado o aparelho sem rede, quando toco "Iniciar Preparo" ou "Pronto!", então o card volta à coluna anterior e um aviso de erro, visualmente diferente do aviso de item novo, permanece até eu fechar; o card não fica em "Prontos".
- [x] **CA14:** Dado um item cancelado no PDV seguido de um item adicionado em outra mesa, quando olho o KDS 1 minuto depois, então o aviso de cancelamento (mesa, número, quantidade e item) continua visível até eu tocar "Ciente".
- [x] **CA15:** Dado um pedido inteiro cancelado enquanto a fila está na tela, quando o aviso aparece, então o número e a mesa ficam identificados e os demais cards não mudam de posição por causa do aviso.
- [x] **CA16:** Dado a tela filtrada em "Bar", quando chega um pedido só de cozinha, então não há som, voz de chegada nem destaque.
- [x] **CA17:** Dado que estou na aba "Em Preparo", quando chega um pedido da minha estação, então a aba "Pendentes" e o card ficam destacados até eu abrir a aba e tocar no card ou iniciar o preparo.
- [x] **CA18:** Dado um pedido agendado, quando é criado fora da janela de antecedência, então não alerta; quando entra na janela, então alerta uma única vez.
- [x] **CA19:** Dado o som silenciado, quando olho a barra superior no celular, então vejo o estado "Mudo" sem abrir Ferramentas.
- [ ] **CA20:** Dado um card em 360 px, quando é exibido, então número e mesa têm ≥ 24 px, quantidade e nome do item ≥ 20 px e adicionais, sabores e observações ≥ 16 px, sem corte nem rolagem horizontal.
- [x] **CA21:** Dado um pedido do intervalo com `retirada_em` às 20h40, quando aparece no KDS, então o selo mostra 20:40; sem `retirada_em`, mostra "INTERVALO" sem horário inventado.
- [ ] **CA22:** Dado a Produção em 360 px com um grupo de 12 unidades de nome longo, quando é exibido, então quantidade e nome são legíveis por inteiro e o botão de lote não sobrepõe nem espreme o texto.
- [x] **CA23:** Dado um pedido agendado ainda não liberado, quando abro a Produção, então seus itens não entram nos totais nem são marcados pelo botão de lote.
- [x] **CA24:** Dado o filtro "Intervalo" ativo, nenhum pedido de intervalo pendente e 4 pendentes comuns, quando olho "Pendentes", então a tela informa que há 4 pedidos ocultos pelo filtro e oferece limpá-lo.
- [ ] **CA25:** Dado o KDS após a mudança, quando rodo as suítes do KDS e uso os atalhos `←→↑↓`, `1-9`, `Enter`, `Backspace`, `P`, `C` e `?`, então o comportamento é o mesmo de antes e não há erro no console.

## O que a atividade não inclui

- Redesenho de cores, marca ou disposição dos botões do card: motivo: a disposição foi entregue na CAF-000103; aqui só se corrige o que não se lê ou não se alcança.
- Otimização para TV grande: motivo: fora do foco definido na CAF-000103 (D01); reavaliar se D01 desta SDD mudar.
- Capacidade por janela e tempo estimado: motivo: CAF-000146.
- Opções obrigatórias de bebida no card: motivo: CAF-000143.
- Mudanças no conteúdo da comanda e da etiqueta impressas e impressão ESC/POS direta: motivo: outra iniciativa; o problema aqui é a tela.
- Mudança em RPCs, status de pedido ou regras de conclusão por estação: motivo: a atividade é de interface.
- Telas de PDV, totem, retirada e admin: motivo: cada uma tem sua própria atividade.

### Considerado para o futuro (P2)

- Repetir o som até alguém ver o pedido novo.
- Modo de letras maiores ajustável por aparelho.
- Ocultar o botão de etiqueta por item em telas que não imprimem etiquetas, reduzindo toques errados.
- Respeitar `prefers-reduced-motion` nas animações do card.
- Modo escuro completo para o KDS.

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Hoje o KDS fica em celular na mão, celular ou tablet apoiado, ou TV? A que distância é lido? Define os tamanhos do CA20 | PO | Não | |
| D02 | Concluir avisa o cliente na hora (voz, painel e Web Push). O "Desfazer" deve segurar a gravação por alguns segundos ou aceitar que o aviso já saiu? | PO | Sim (RF05) | Provisória (2026-12-24), a confirmar pelo PO: segurar a gravação por 8 s. Ver "Decisões de implementação" |
| D03 | RF01 a RF03 são defeitos que já afetam a operação. Saem antes, como um [FIX] separado? | PO/dev | Não | |
| D04 | O "Ciente" de um cancelamento vale só para a tela tocada ou para todas as telas da estação? Sugestão: só a tela tocada | PO | Não | |
| D05 | Produção usa `REPLICA IDENTITY` padrão em `pedidos` e `pedido_itens`? Isso confirma se os avisos de cancelamento e de pedido aprovado chegam hoje | dev | Não | |

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Janelas visíveis em 3 larguras | e2e (Playwright) | CA01, CA02 | Em 360, 880 e 1280 px, abrir e fechar as 3 janelas pelos 3 modos | Caixa dentro da viewport; board intacto ao fechar |
| CT02 | Histórico no celular e reimpressão de entregue | e2e | CA03, CA04 | Em 360 px, entregar um pedido pelo PDV, abrir Histórico e reimprimir | Acesso visível; trabalho na fila ou erro exibido |
| CT03 | Larguras de fronteira e controles | e2e | CA05, CA06 | Carregar em 860, 861, 880, 899 e 900 px; tocar em cada controle de visão | Cards visíveis; todo controle troca a visão |
| CT04 | Contraste dos cards | e2e (axe-core) + manual | CA07, CA08 | Card prioritário e card com todos os selos | Todos ≥ 4,5:1 |
| CT05 | Rolagem preservada e foco só por teclado | e2e | CA09, CA10 | 15 pedidos, rolar até o 8º, inserir pedido, avançar o relógio 60 s; depois pressionar seta | Posição mantida; sem contorno antes da tecla |
| CT06 | Desfazer conclusão parcial, item e lote | integração (harness de `js/cozinha.js`) | CA11, CA12 | Marcar, concluir, desfazer; repetir na Produção | Estado dos itens e pedidos idêntico ao anterior |
| CT07 | Falha de gravação | integração + manual (modo avião) | CA13 | Forçar erro na RPC e na recarga | Card volta; erro permanece |
| CT08 | Cancelamentos persistentes | integração (eventos realtime com `payload.old` só com `id`) + manual | CA14, CA15 | Cancelar item e pedido, depois adicionar item em outra mesa | Avisos mantidos até "Ciente"; cards parados |
| CT09 | Alerta por estação e agendado | integração com relógio falso | CA16, CA17, CA18 | Filtro Bar; pedido de cozinha; pedido de bar; agendado para daqui a 1 h | Alerta só quando devido, uma vez |
| CT10 | Estado mudo | e2e | CA19 | Silenciar e fechar Ferramentas | "Mudo" visível na barra |
| CT11 | Tamanhos e horário do intervalo | e2e + manual na distância real | CA20, CA21 | Medir fontes computadas; pedido com `retirada_em` 20h40 e outro sem | Mínimos atendidos; horário correto |
| CT12 | Produção no celular e agendados | e2e + integração | CA22, CA23 | Grupo de 12 com nome longo; agendado fora da janela | Layout íntegro; agendado fora dos totais |
| CT13 | Vazio por filtro | integração | CA24 | Ativar "Intervalo" com 4 pendentes comuns | Contagem de ocultos e ação de limpar |
| CT14 | Regressão | integração (`tests/caf-000030`, `-000088`, `-000096`, `-000103`, `-000134`) + manual com bump bar | CA25 | Rodar as suítes e os atalhos | Tudo passa, sem erro no console |

## Decisões de implementação

- **D02 (provisória):** só a ação que conclui o pedido é retida por 8 s; iniciar, marcar item e marcar lote sem conclusão são gravados na hora e desfeitos por regravação do estado anterior. A gravação retida fica no `localStorage` (`cafeteria_kds_conclusoes_retidas`) até o servidor confirmar, é antecipada quando a tela vai para segundo plano ou é fechada e é reenviada na próxima abertura ou quando a rede volta (validade de 12 h; depois disso, aviso para conferir o pedido). Sem rede no momento do toque, não há retenção: a gravação é tentada na hora. Consequência: o PDV, o painel e o aviso ao cliente recebem o "pronto" até 8 s depois do toque (o E2E CT03 passou a esperar 15 s).
- **Item lançado durante a retenção:** a conclusão grava só os itens que estavam no toque, para o item novo não sair como pronto.
- **D03:** RF01 a RF03 foram entregues junto com os demais, sem [FIX] separado.
- **D04 (provisória):** o "Ciente" vale só para a tela tocada; o aviso sobrevive a recarregar a tela no mesmo dia.
- **D05:** a detecção de cancelamento e o alerta de pedido novo comparam os dados da tela com os do servidor e não dependem de `payload.old` completo. Nenhuma migration.
- **RF07:** o alarme de chegada toca quando o pedido entra na fila desta tela (inclusive agendado e recém-aprovado), não mais no evento de inserção.
- **CA06:** abaixo de 900 px os botões "Pedidos" e "Produção" da sub-barra ficam ocultos; a navegação inferior faz essa troca.
- **A conferir em aparelho (CAs sem marca):** tamanho e rolagem das janelas em 360, 880 e 1280 px (CA01, CA02), alvo do Histórico (CA03), contraste medido do card prioritário completo (CA07), tamanhos de letra na distância real (CA20), Produção em 360 px (CA22) e atalhos com bump bar e console (CA25).

## URL Complementar

- Documentação técnica: `cozinha.html`, `js/cozinha.js`, `css/cozinha.css`, `css/cozinha-itens-prontos.css`, `js/utils/theater-mode.js`, `js/utils/kds-regras.js`
- Protótipo / mockup: —
- Discussões relacionadas: [ANALISE_PEDIDOS_COZINHA.md](CONCLUIDAS/ANALISE_PEDIDOS_COZINHA.md), [CAF-000084](CONCLUIDAS/CAF-000084-pendencias-ux-kds-e-cardapio.md), [CAF-000109](CONCLUIDAS/CAF-000109-eliminacao-dialogos-nativos-totem-cardapio-pdv-kds-admin.md), [CAF-000146](CAF-000146-capacidade-por-janela-do-intervalo-e-tempo-estimado-dinamico.md)
- Referências de design: WCAG 2.2 (https://www.w3.org/TR/WCAG22/), critérios 1.4.3, 1.4.11 e 2.5.8
- Requisitos originais: pedido de melhoria de usabilidade das interfaces (2026-12-23)
- Issue / PR relacionado: —
