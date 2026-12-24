# [UI] Usabilidade do Admin: modais, retorno das ações, formulários, celular, navegação e acessibilidade

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** — · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-24

## Detalhes da Atividade

- **O que precisa ser feito:** Fazer o Admin se comportar de forma previsível no computador e no celular: toda janela abre visível e pode ser fechada, toda ação mostra o resultado, o que foi digitado não se perde sem aviso, e a gestora encontra as telas e usa os controles também pelo teclado e pelo toque.
- **Problema e evidência:** (levantado por leitura do código em 2026-12-23; o problema abaixo de "Produto não abre" foi reproduzido no servidor E2E local, os demais ver D05)
  - **Produto não abre.** "+ Novo Produto" não abre o modal: `renderAdicionaisCheckboxes` lê `el.selectCategoria.value` (`js/admin/products.js`), mas `productsEls()` não define `selectCategoria`. O console mostra `TypeError: Cannot read properties of undefined`.
  - **Janelas que não aparecem.** `.modal-overlay` tem `opacity: 0` e `pointer-events: none` e só fica visível com a classe `.open` (`css/admin.css:962-981`). Detalhes do pedido (`js/admin/pedidos-admin.js:66-68`), mesa e QR Code da mesa (`js/admin/mesas-admin.js:55,112`) e metas (`js/admin/financeiro-admin.js:1358`) só mudam `style.display`; promoção usa a classe `active` (`js/admin/promocoes.js:315-316`), que não tem regra para modais.
  - **Janelas que não fecham.** Os botões "✕" e "Cancelar" de Produto, Categoria, Campanha, Movimento de caixa e Fechar caixa não têm ação em nenhum script (ex.: `admin/partials/modais-catalogo-operacao.html:9,289,305,435,1031,1060,1134`). Resta clicar no fundo (`js/admin/main.js:639-643`), o que não é possível até 768 px de largura, onde o modal ocupa a tela inteira (`css/admin.css:1796-1806`).
  - **Janela ilegível.** O diálogo de motivo (`admin.prompt`) usa fundo `var(--bg-card,#fff)` sem que `--bg-card` exista no CSS do Admin (`js/admin/main.js:91`), e o título e os atalhos de motivo herdam a cor clara do tema escuro (`js/admin/main.js:92,126`; `css/admin.css:118`; `--admin-text: #FAF6EE`).
  - **Ações sem retorno.** Financeiro e Usuários chamam `admin.showToast`, que não existe (só há `admin.toast`, `js/admin/main.js:24`); as mensagens de sucesso e erro vão só para o console (`js/admin/financeiro-admin.js:206-213`, `js/admin/usuarios-admin.js:65-73`). O cancelamento de pedido também fica mudo (`js/admin/pedidos-admin.js:472`).
  - **Ações que quebram no meio.** Mesas chama `window.showToast` (`js/admin/mesas-admin.js:119,123,161,301,328`) e Promoções chama `window.cafeteriaToast` (`js/admin/promocoes.js:75,96,135,141,297,301`); nenhum dos dois é definido no Admin. O erro interrompe o que viria depois: fechar o modal e recarregar a lista.
  - **Duplo envio.** Salvar despesa, dar baixa, salvar fornecedor e salvar metas não bloqueiam o botão durante a gravação (`js/admin/financeiro-admin.js:697-757,806-845,909,1365`). Dois toques podem criar lançamentos em dobro.
  - **Perda de digitação.** Um toque no fundo fecha o modal de produto, mesa, usuário, estoque e outros sem perguntar (`js/admin/main.js:639-643`).
  - **Validação genérica.** O produto inválido gera só o aviso "Preencha os campos obrigatórios (*)" (`js/admin/products.js:637-638`), embora existam mensagens por campo na tela (`admin/partials/modais-catalogo-operacao.html:19,28,38`). E a função de erro por campo aplica `field__input--error` (`js/admin/main.js:521`), mas o CSS só estiliza `.error` (`css/admin.css:241-246`).
  - **Celular.** As tabelas só rolam para o lado (`css/admin.css:819-825`), sem adaptação no bloco de 768 px (`css/admin.css:1687-1825`). Pedidos tem 10 colunas, com "Ações" por último (`admin/partials/aba-pedidos.html:82-93`). Botões de ícone têm 34 px de largura (`css/admin.css:455-457`).
  - **Navegação.** São 15 itens seguidos sob o título "Menu" (`admin.html:79-126`). Recarregar a página sempre volta ao Dashboard (`js/admin/auth.js:71`) e a aba atual não fica no endereço, então o "voltar" do navegador sai do painel.
  - **Teclado e leitor de tela.** Chaves liga/desliga e caixas de marcação usam `display: none` no campo (`css/admin.css:330,383`) e não recebem foco. Modais fechados continuam na ordem do Tab (só há `opacity: 0`). Esc só fecha o menu lateral (`js/admin/main.js:629-631`). Editar e excluir em Produtos e Categorias são botões só com emoji, sem nome acessível (`js/admin/products.js:307-308`, `js/admin/categories.js:39-40`).
  - **Contraste.** Cabeçalhos de tabela de 11 px usam `--admin-text-sub` (`css/admin.css:838-846`), cerca de 3:1 sobre o cartão. Classes muito usadas, como `btn--secondary` e `btn--outline`, não têm estilo em `css/admin.css`.
- **Impacto de não fazer:** A gestora não consegue ver o detalhe de um pedido nem editar mesas e promoções; no celular fica presa no cadastro de produto até recarregar; não sabe se uma despesa foi gravada e tende a gravar de novo.
- **Para quem é destinado:** Gestora ou gestor da cafeteria (perfil admin), no computador e às vezes no celular.
- **História de usuário:** Como gestora da cafeteria, quero abrir, preencher e concluir tarefas no painel com retorno claro e sem perder o que digitei, para administrar o negócio tanto no escritório quanto no celular durante o espetáculo.
- **Como saberemos que deu certo:** 100% dos modais do Admin abrem visíveis e fecham por "✕", "Cancelar" e Esc; 100% das ações de gravação mostram sucesso ou erro na tela; 0 erros no console nos fluxos dos casos de teste; em 375 px de largura, editar um pedido, produto ou despesa sem rolagem horizontal.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Um único mecanismo de abrir e fechar modais, usado por todo o Admin: abre visível e legível e fecha por "✕", "Cancelar", Esc e clique no fundo (sujeito ao RF04) | P0 | CA01, CA02, CA03, CA04 |
| RF02 | Um único mecanismo de aviso para toda ação (salvar, excluir, cancelar, baixar, copiar, exportar), sem chamadas a funções inexistentes; erro fica visível até ser fechado | P0 | CA05, CA06, CA07 |
| RF03 | Botões de gravar e confirmar ficam bloqueados, com indicação "Salvando...", até a resposta; em caso de erro voltam a funcionar | P0 | CA08, CA09 |
| RF04 | Fechar um formulário com alterações não salvas pede confirmação "Descartar alterações?" | P1 | CA10, CA11 |
| RF05 | Validação junto ao campo nos formulários de produto, categoria, mesa, usuário, item de estoque, promoção e despesa, com foco no primeiro campo inválido | P1 | CA12, CA13 |
| RF06 | Até 768 px, as listas de Pedidos, Produtos, Clientes, Estoque, Despesas e Histórico de caixas viram cartões, com as ações visíveis sem rolagem horizontal | P1 | CA14, CA15 |
| RF07 | Menu agrupado por assunto (Operação, Cardápio, Gestão, Site, Sistema) e aba atual no endereço (`admin.html#pedidos`), respeitando recarregar, voltar e permissões | P1 | CA16, CA17, CA18 |
| RF08 | Uso por teclado: chaves e caixas de marcação focáveis, modal fechado fora da ordem do Tab, foco preso no modal aberto e devolvido ao fechar, foco sempre visível | P1 | CA19, CA20, CA21 |
| RF09 | Nome acessível em botões só com ícone, texto secundário legível e estilo para as variantes de botão já usadas | P1 | CA22, CA23 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Nenhuma mudança em regra de negócio, banco ou permissão; `npm test`, `npm run lint` e `npm run build` passam | P0 | CA24 |
| RNF02 | Manter a CSP atual: sem scripts nem manipuladores de evento inline (CAF-000117) | P0 | CA24 |
| RNF03 | Até 768 px, alvos de toque de pelo menos 44 x 44 px nas ações de lista, no menu e nos modais | P1 | CA15 |
| RNF04 | Contraste de texto de pelo menos 4,5:1 (WCAG 2.1 AA) | P1 | CA23 |

### Dependências técnicas

- `admin.html`, `admin/partials/*.html`, `js/admin/*.js`, `css/admin.css`.
- CAF-000109 (`admin.confirm`, `admin.prompt`, `admin.toast`) é a base dos RF01 e RF02.
- CAF-000139 (rascunho): o aviso "Dados atualizados" com formulário aberto (RF04 de lá) deve consultar o mesmo controle de modal aberto do RF01 desta atividade; os cartões do RF06 devem funcionar com a lista paginada. Paginação, realtime e KPIs ficam lá.
- A lista de Promoções só carrega no clique do menu (`js/admin/promocoes.js:35-38`); a navegação por endereço do RF07 precisa carregá-la também.

### Recursos necessários

- Celular com largura próxima de 375 px (iOS ou Android) e computador para validação manual.
- Ambiente de teste com usuário admin e um usuário com cargo restrito.

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado o admin autenticado, quando abre novo ou editar produto, detalhes do pedido, nova ou editar mesa, QR Code da mesa, metas de venda ou nova promoção, então o modal fica visível e aceita clique e digitação.
- [x] **CA02:** Dado qualquer modal do Admin aberto sem alterações, quando a gestora usa "✕", "Cancelar" ou Esc, então o modal fecha, inclusive em 375 px de largura.
- [ ] **CA03:** Dado o cancelamento de um pedido, quando o diálogo de motivo abre, então título, mensagem, atalhos de motivo, campo e botões são legíveis (contraste de pelo menos 4,5:1).
- [x] **CA04:** Dado o diálogo de confirmação de exclusão aberto, quando a gestora pressiona Esc ou clica no fundo, então o diálogo fecha como "Cancelar" e nada é excluído (caso negativo).
- [x] **CA05:** Dado o Financeiro ou Usuários, quando uma despesa, fornecedor, colaborador ou cargo é gravado com sucesso, então aparece na tela um aviso de sucesso.
- [x] **CA06:** Dado que o banco recusa uma gravação, quando a gestora confirma a ação, então aparece um aviso de erro que permanece até ser fechado e o formulário mantém os dados.
- [x] **CA07:** Dado Mesas ou Promoções, quando a gestora salva, exclui ou copia o link, então há aviso, o modal fecha quando aplicável, a lista recarrega e o console não mostra erro.
- [x] **CA08:** Dado o formulário de despesa, baixa, fornecedor ou metas, quando o botão de confirmar é acionado duas vezes seguidas, então há uma única gravação.
- [x] **CA09:** Dado um erro na gravação, quando a resposta chega, então o botão volta ao texto original e pode ser usado de novo.
- [x] **CA10:** Dado o formulário de produto com texto digitado, quando a gestora toca no fundo, "✕", "Cancelar" ou Esc, então aparece "Descartar alterações?" e, ao escolher continuar editando, o texto permanece.
- [x] **CA11:** Dado um formulário aberto e não alterado, ou recém-salvo, quando é fechado, então não há pergunta de descarte (caso negativo).
- [x] **CA12:** Dado um produto sem nome, categoria ou preço, quando a gestora salva, então cada campo inválido fica destacado com sua mensagem, o primeiro recebe o foco e nada é enviado.
- [x] **CA13:** Dado um campo marcado como inválido, quando é corrigido, então o destaque e a mensagem somem.
- [ ] **CA14:** Dado 375 px de largura, quando abre Pedidos, Produtos, Clientes, Estoque, Despesas ou Histórico de caixas, então cada registro aparece como cartão com rótulo nos valores, as ações visíveis e sem rolagem horizontal; lista vazia ou com erro mostra a mensagem legível.
- [ ] **CA15:** Dado 375 px de largura, quando medidas as ações de lista, o menu e os botões de modal, então têm pelo menos 44 x 44 px; em 1280 px as listas continuam em tabela.
- [x] **CA16:** Dado o menu lateral, quando é aberto, então os itens aparecem em grupos por assunto e um grupo sem nenhum item permitido ao cargo não aparece.
- [x] **CA17:** Dado a gestora em Produtos, quando recarrega a página, então continua em Produtos; e ao usar "voltar" depois de ir para Pedidos, retorna a Produtos sem sair do painel.
- [x] **CA18:** Dado um cargo sem `admin.financeiro`, quando abre `admin.html#financeiro`, então vê o aviso de acesso restrito e é levado a uma aba permitida, sem carregar dados do financeiro (sem permissão).
- [ ] **CA19:** Dado o formulário de produto, quando percorrido só com Tab e Espaço, então todas as chaves e caixas de marcação recebem foco visível e mudam de estado.
- [x] **CA20:** Dado um modal aberto, quando a gestora pressiona Tab repetidamente, então o foco fica dentro dele e, ao fechar, volta ao botão que o abriu.
- [ ] **CA21:** Dado nenhum modal aberto, quando percorre a página com Tab, então nenhum campo de modal fechado recebe foco (caso negativo).
- [x] **CA22:** Dado as listas do Admin, quando lidas por leitor de tela, então cada botão de ícone informa a ação e o registro (ex.: "Editar Cappuccino").
- [ ] **CA23:** Dado cabeçalhos de tabela, rótulos, textos de ajuda e botões em todas as abas, quando medidos, então o contraste é de pelo menos 4,5:1 e nenhum botão aparece sem estilo.
- [ ] **CA24:** Dado a entrega, quando rodam `npm test`, `npm run lint` e `npm run build`, então passam, sem manipuladores inline novos e sem violação de CSP no console.

## O que a atividade não inclui

- Controles que não têm nenhuma ação no código: exportar inventário, exportar perdas e movimentar (`admin/partials/aba-estoque.html:10-12`), escanear código (`:63`), alterar senha, exportar e importar JSON e resetar (`admin/partials/aba-configuracoes.html:13,42,48,596`), nova campanha (`admin/partials/aba-promocoes.html:8`) e restaurar hero (`admin/partials/aba-aparencia.html:69`): motivo: é correção de funcionalidade, não de usabilidade; merece SDD [FIX] própria (D01).
- Página "Promoções e Banners" inacessível por ter o mesmo `id="page-promocoes"` de "Promoções Ativas" (`admin/partials/aba-promocoes.html:2`, `aba-promocoes-ativas.html:2`): motivo: mesma correção [FIX] acima; o modal de campanha só poderá ser testado depois dela.
- Paginação, realtime que re-renderiza a tela e KPIs no fuso de São Paulo: motivo: CAF-000139.
- Telas do garçom e demais perfis: motivo: outra iniciativa (garçom em CAF-000165).
- Redesenho visual, troca de tema ou adoção de framework: motivo: complexo demais agora.

### Considerado para o futuro (P2)

- Busca de pedidos com espera entre teclas, mantendo as linhas anteriores enquanto carrega (hoje cada tecla recarrega a lista, `js/admin/pedidos-admin.js:655`).
- Índice interno ou sub-abas em Configurações, hoje uma única página com 12 seções.
- Botão "Limpar filtros" nas listas vazias.

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Os controles sem ação serão restaurados ou removidos? Em especial "Resetar para Padrão" e "Importar JSON", que são destrutivos | PO | Não | Fora desta atividade; controles sem ação não foram alterados (pedem SDD [FIX] própria). |
| D02 | Quais tarefas a gestora faz no celular? Isso define a ordem das listas no RF06 | PO | Não | Adotadas as seis listas do RF06, sem reordenar. |
| D03 | Os grupos de menu propostos no RF07 atendem ao uso diário? | PO/design | Não | Adotado: Operação (Dashboard, Pedidos, Mesas, Caixa, TV de Retirada), Cardápio (Produtos, Categorias, Adicionais, Estoque, Cardápio PDF, Ver Cardápio), Gestão (Financeiro, Relatórios, Clientes, Avaliações, Usuários), Site (Hero, Conteúdo, Promoções, Horários, Ver Site), Sistema (Configurações, Saúde & Erros). Links externos contam como item permitido. A confirmar com PO. |
| D04 | A busca de pedidos filtra só o que foi carregado (`js/admin/pedidos-admin.js:240-247`); com a paginação da CAF-000139 ela passará a ser feita no servidor? | dev | Não | |
| D05 | Os modais invisíveis e sem fechamento se reproduzem na versão publicada? Confirmar manualmente antes de implementar; se sim, avaliar antecipar o RF01 e o RF02 | dev | Não | "+ Novo Produto" e os botões de fechar sem ação foram confirmados no navegador; corrigidos. |

## Decisões e pendências da implementação

- Cobertura em `tests/caf-000167-usabilidade-admin.test.js` (Happy DOM). CA01, CA02 e CA07 ainda pedem conferência visual no navegador, inclusive em 375 px.
- A conferir no navegador ou aparelho: CA03 e CA23 (contraste medido), CA14 e CA15 (cartões, rolagem e 44 px), CA19 e CA21 (foco visível e ordem do Tab), CA24 (CSP no console).
- Descarte: compara o formulário com o estado da abertura; o que o sistema carrega antes da primeira ação do usuário não conta.
- "Voltar" com modal aberto fecha o modal e mantém a aba.
- Defeitos corrigidos no caminho: "Salvar Mesa" e "Salvar Promoção" não enviavam o formulário; editar e salvar item de estoque falhava por um campo `tipo` inexistente na tela e no banco; na lista de estoque, "Código de Barras" mostrava `undefined` e a coluna "Próxima Validade" (agora "Valor Total") mostrava o valor total.
- Fora do escopo, permanecem: diálogos nativos (`confirm`, `prompt`, `alert`) em Clientes, Estoque e Configurações; cores fixas em conteúdo de modais (ficha e conta do cliente).

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Abrir cada modal | e2e (Playwright, 1280 e 375 px) | CA01, CA02 | Abrir cada modal; fechar por "✕", "Cancelar" e Esc | Visível ao abrir; oculto ao fechar |
| CT02 | Diálogo de motivo | e2e | CA03 | Cancelar um pedido; medir cores | Todos os textos com 4,5:1 ou mais |
| CT03 | Fechar confirmação sem confirmar | integração (happy-dom) | CA04 | Acionar excluir; Esc; repetir com clique no fundo | Promessa resolve `false`; nenhuma exclusão |
| CT04 | Avisos de sucesso e erro | integração (`tests/caf-000167-usabilidade-admin.test.js`, Supabase simulado) | CA05, CA06, CA09 | Salvar com sucesso e com erro em Financeiro e Usuários | Aviso no DOM; erro persiste; dados e botão preservados |
| CT05 | Mesas e promoções | integração | CA07 | Salvar, excluir e copiar link | Aviso, modal fechado, lista recarregada, 0 exceções |
| CT06 | Duplo clique | integração (resposta atrasada) | CA08 | Acionar duas vezes cada botão do Financeiro | 1 chamada de gravação |
| CT07 | Descarte | integração | CA10, CA11 | Fechar com e sem alterações e após salvar | Pergunta só com alteração pendente |
| CT08 | Validação por campo | integração | CA12, CA13 | Salvar produto vazio; corrigir campos | Destaque, mensagem, foco, nenhuma chamada; destaque some |
| CT09 | Listas no celular | e2e (375 e 1280 px) | CA14, CA15 | Abrir as 6 listas, vazia, com erro e com dados; medir alvos | Cartões sem rolagem horizontal; 44 px; tabela no desktop |
| CT10 | Menu e endereço | e2e | CA16, CA17 | Ver grupos; recarregar; voltar | Aba preservada; grupos corretos |
| CT11 | Cargo restrito | integração | CA16, CA18 | Entrar sem `admin.financeiro`; abrir `#financeiro` | Aviso, redirecionamento, sem consulta; grupo vazio oculto |
| CT12 | Só teclado | e2e + manual | CA19, CA20, CA21 | Percorrer página e modais com Tab, Shift+Tab e Espaço | Foco visível, preso e devolvido |
| CT13 | Leitor de tela e contraste | manual (VoiceOver e ferramenta de contraste) | CA22, CA23 | Percorrer listas e medir textos | Nomes com ação e registro; 4,5:1 |
| CT14 | Regressão | unit + build | CA24 | Rodar os três comandos; abrir o build | Sem falhas nem violação de CSP |

## URL Complementar

- Documentação técnica: `js/admin/main.js`, `css/admin.css`, `admin/partials/modais-catalogo-operacao.html`, `admin/partials/modais-estoque-crm-financeiro.html`
- Protótipo / mockup: —
- Discussões relacionadas: [CAF-000036](CONCLUIDAS/CAF-000036-permissoes-por-cargo-e-desempenho.md), [CAF-000109](CONCLUIDAS/CAF-000109-eliminacao-dialogos-nativos-totem-cardapio-pdv-kds-admin.md), [CAF-000121](CONCLUIDAS/CAF-000121-modularizacao-pdv-e-admin.md), [CAF-000139](CAF-000139-desempenho-realtime-filtrado-paginacao-do-admin-e-kpis-no-fuso-de-sp.md)
- Referências de design: WCAG 2.1 AA
- Requisitos originais: pedido de melhoria de usabilidade das interfaces (2026-12-23)
- Issue / PR relacionado: —
