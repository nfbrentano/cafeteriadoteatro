# [UI] Usabilidade da interface do Totem: pagamento, preço, carrinho e troca de cliente

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** — · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-23

## Detalhes da Atividade

- **O que precisa ser feito:** Corrigir os pontos do Totem em que o cliente leigo, em pé e com pressa, trava, se engana ou abandona o pedido: tela do Pix que some antes do pagamento, preço exibido diferente do cobrado, erros sem explicação, carrinho difícil de revisar, dados de um cliente passando para o seguinte e saídas da tela do quiosque.
- **Problema e evidência:** (leitura do código em 2026-12-23; sem teste com usuários e sem execução em navegador; linhas referentes ao commit `7690153`)
  - *Pix:* a tela final fecha em 15 s mesmo com pagamento por Pix pendente e para de monitorar a cobrança (`js/totem.js:1579-1596`), embora o contador do Pix comece em 10:00 (`totem.html:337`). Além disso, o texto "Aguardando Pagamento" sobrescreve o conteúdo do selo e remove o contador da tela (`js/totem.js:1461-1469`). A tela manda "dirija-se ao caixa para realizar o pagamento" mesmo exibindo o QR (`totem.html:326`).
  - *Espera sem retorno:* o checkout fecha (`js/totem.js:1381`), o sistema aguarda a cobrança Pix por até 4,5 s (`:1391`, `:1482`) e só então mostra a senha e limpa o carrinho (`:1392`). Nesse intervalo o cardápio fica tocável, com o carrinho cheio. Cada toque em "Confirmar" gera uma chave de idempotência nova (`:1338-1340`), então repetir o envio após uma resposta perdida pode duplicar o pedido.
  - *Preço:* card, barra inferior e checkout usam o preço cheio (`js/totem.js:686`, `:938-940`, `:1192-1213`), mesmo com selo de promoção no card (`:680-684`). O servidor aplica a promoção ao gravar, e o total muda só na tela da senha.
  - *Item:* o preço no modal não muda com quantidade ou adicionais (`js/totem.js:832`, `:851-875`). No meio a meio, os dois seletores já vêm no mesmo primeiro sabor (`:779-790`). Uma sugestão é adicionada direto, sem adicionais nem sabores (`:1072-1080`).
  - *Nome obrigatório:* nome vazio só pinta a borda de vermelho e avisa o leitor de tela; não há mensagem visível (`js/totem.js:1294-1299`). O campo recebe foco sozinho ao abrir o checkout (`:1143`), o que tende a subir o teclado sobre as primeiras perguntas. Os itens e o total ficam no fim do modal, numa lista de 190 px (`totem.html:299`). Com cashback ativo, o Totem pede o WhatsApp (`js/utils/cashback.js:126`, exibido em `js/totem.js:1126-1129`), mas não existe campo para isso.
  - *Carrinho:* tocar no resumo da barra inferior segue para sugestões ou checkout, sem tela de revisão (`js/totem.js:1042-1043`). Não há como mudar a quantidade, a remoção é imediata e sem desfazer (`:1179-1188`) e adicionar um item só atualiza o contador e o anúncio para leitor de tela (`:933-934`).
  - *Inatividade e troca de cliente:* aos 90 s o carrinho é apagado sem aviso (`js/totem.js:342-349`); aos 60 s a tela de descanso cobre tudo sem dizer que há um pedido em andamento. "Recomeçar" apaga com um toque (`:972-974`). A limpeza não zera cupom, consumo, forma de pagamento, busca nem categoria (`:958-970`), então o próximo cliente pode herdar "Para Viagem", "Dinheiro" ou o cupom do anterior.
  - *Busca:* com busca preenchida, tocar numa categoria muda o destaque, mas não a lista (`js/totem.js:634-638`, `:661-668`). Sem resultado, a mensagem fala em "nesta categoria" (`:671`).
  - *Erros:* a mensagem técnica do servidor vai direto para o cliente (`js/totem.js:1401`), inclusive o ID do produto (`supabase/migration_caf_000138_alinhamento_tipos_pgcrypto.sql:486`). Falha ao carregar o cardápio deixa a grade vazia, sem aviso nem nova tentativa (`js/totem.js:547-549`).
  - *Saídas do quiosque:* "Privacidade" abre outra aba (`totem.html:110`), o botão de tela cheia fica visível ao cliente (`totem.html:107`) e "Imprimir Senha" abre uma janela com script inline (`js/totem.js:1614-1641`), que a CSP do Totem (`totem.html:5`) tende a bloquear, deixando a janela aberta.
- **Impacto de não fazer:** Pix não pago e fila no caixa; desconfiança por total diferente; pedidos duplicados ou abandonados; pedido do cliente seguinte com escolhas erradas; Totem preso fora da tela de pedido até alguém da equipe intervir.
- **Para quem é destinado:** Cliente do teatro, sem treinamento, em pé e com pressa no intervalo, incluindo pessoas idosas.
- **História de usuário:** Como espectador no intervalo, quero pedir e pagar no Totem vendo o que escolhi e quanto vou pagar, para voltar ao meu lugar sem pedir ajuda.
- **Como saberemos que deu certo:** Pedido de um item sem opções em até 5 toques, sem contar a digitação do nome; total exibido antes de confirmar igual ao total gravado em 100% dos testes; 0 pedidos duplicados e 0 dados herdados entre clientes; em teste com 5 pessoas sem instrução, pelo menos 4 concluem um pedido em até 90 s.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Tela do Pix fica aberta enquanto o pagamento está pendente, com contagem visível, "Preciso de mais tempo", "Concluir" e instruções coerentes com a forma de pagamento; todo o conteúdo é alcançável | P0 | CA01, CA02, CA03, CA04, CA05 |
| RF02 | Envio sem tela morta: a senha aparece assim que o pedido é gravado (o QR carrega dentro dela) e novas tentativas do mesmo carrinho reutilizam a chave de idempotência | P0 | CA06, CA07, CA08 |
| RF03 | Total exibido no card, na barra e no checkout já considera as promoções e é igual ao gravado pelo servidor | P0 | CA09, CA10, CA11 |
| RF04 | Checkout: itens e total no topo, sem foco automático no nome, erro de nome visível e sem pedir dado que não tem campo | P0 | CA12, CA13, CA14 |
| RF05 | Sessão do cliente: aviso "Você ainda está aí?" antes de apagar, confirmação no "Recomeçar" e limpeza completa e única ao fim de cada atendimento | P0 | CA15, CA16, CA17, CA18, CA19 |
| RF06 | Carrinho: o resumo inferior abre "Meu pedido", com quantidade − e +, remover com "Desfazer" e confirmação visível ao adicionar | P1 | CA20, CA21, CA22 |
| RF07 | Modal do item: botão mostra o total atualizado; meio a meio exige escolher os dois sabores; sugestão com escolhas abre o modal | P1 | CA23, CA24, CA25 |
| RF08 | Categoria e busca não se contradizem; busca sem resultado diz o que foi buscado e oferece limpar | P1 | CA26, CA27 |
| RF09 | Carregamento e erros em linguagem do cliente, com ação para continuar e sem perder o carrinho | P1 | CA28, CA29, CA30 |
| RF10 | Nenhum controle do cliente tira o Totem da tela de pedido (privacidade, tela cheia e impressão) | P1 | CA31, CA32, CA33 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Controles novos com área de toque de no mínimo 64×64 px nas ações principais e 48×48 px nas demais; retorno visual ao toque em até 100 ms | P0 | CA02, CA15, CA21 |
| RNF02 | Sem regressão da acessibilidade da CAF-000125 (diálogos, foco, `aria-live`, contraste AA) | P0 | CA34 |
| RNF03 | Sem corte nem controle inalcançável em 800×1280 e 1280×800, com e sem "Texto maior" | P0 | CA05, CA34 |
| RNF04 | IDs existentes em `totem.html` e posições da CAF-000103 (Recomeçar no topo; barra inferior com resumo e Finalizar) preservados | P0 | CA35 |

### Dependências técnicas

- `totem.html`, `js/totem.js`, `css/totem.css`.
- Promoções: `simular_promocoes(p_itens)` já existe e segue a mesma regra da gravação (`supabase/migration_caf_000135_intervalo_adicional_promocoes.sql:101-219`), mas é negada ao `anon` (`:221-222`), que é o perfil do Totem. É preciso uma migration que libere a simulação ao Totem (proposta: função que valida o token do Totem e delega) — ver D01.
- Pix: `js/pix-brcode.js` (CAF-000123) e CAF-000164 (valor decidido no servidor), em andamento.
- CAF-000143 (grupos de opções) altera o mesmo modal do item (RF07): combinar a ordem. CAF-000151 (cardápio expresso), em andamento, altera a mesma grade e o mesmo carrinho: implementar esta SDD depois dela, pois as linhas de `js/totem.js` citadas aqui vão mudar.

### Recursos necessários

- O tablet do Totem (resolução e orientação reais), impressora, se houver, e uma conta de teste do Pix.
- 5 pessoas que nunca usaram o Totem, para o teste de tempo.

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado um pedido com Pix pendente, quando passam 15 s sem toque, então a tela continua exibindo senha, QR e contagem regressiva visível e decrescente.
- [x] **CA02:** Dado a tela do Pix, quando passam 90 s sem toque, então o Totem fecha a tela e volta ao descanso; se antes disso o cliente toca "Preciso de mais tempo", ganha mais 60 s, sem passar da validade da cobrança, e "Concluir" fecha na hora.
- [x] **CA03:** Dado a tela do Pix, quando o pagamento é confirmado, então aparece a confirmação, o texto deixa de mandar pagar no caixa e a tela fecha em 10 s.
- [x] **CA04:** Dado um pedido em dinheiro ou cartão, quando a senha aparece, então não há QR, o texto manda pagar no caixa e a tela fecha em 15 s, como hoje (caso negativo).
- [ ] **CA05:** Dado 1280×800 com "Texto maior" e Pix pendente, quando a tela da senha abre, então senha, QR e botões são visíveis ou alcançáveis por rolagem.
- [x] **CA06:** Dado um pedido gravado e uma cobrança Pix que demora 4,5 s, quando o servidor confirma o pedido, então a senha aparece em até 300 ms com "Gerando QR Code…", e o cardápio não recebe toques.
- [x] **CA07:** Dado o checkout preenchido, quando o cliente toca duas vezes seguidas em "Confirmar", então há uma única chamada e um único pedido (caso negativo).
- [x] **CA08:** Dado um envio cujo retorno se perdeu, quando o cliente tenta de novo sem mudar o carrinho, então vai a mesma chave de idempotência e o servidor devolve o mesmo pedido; se o carrinho mudou, a chave é nova.
- [x] **CA09:** Dado um café de R$ 10,00 com 20% de promoção, quando o cliente o adiciona, então o card mostra R$ 10,00 riscado e R$ 8,00, e barra, "Meu pedido", checkout e tela da senha mostram R$ 8,00.
- [x] **CA10:** Dado uma promoção de segunda unidade ou "leve X pague Y", quando a quantidade atinge a condição, então aparece a linha de desconto e o total é igual ao gravado; abaixo da condição, não há desconto.
- [x] **CA11:** Dado que a simulação de promoções falha, quando o cliente abre o checkout, então vê o total sem desconto com o aviso "Promoções são aplicadas ao confirmar", consegue enviar e nunca vê total menor que o cobrado.
- [ ] **CA12:** Dado 3 itens em 800×1280, quando o checkout abre, então itens e total aparecem sem rolagem e o teclado não abre sozinho.
- [x] **CA13:** Dado o nome vazio ou com 1 letra, quando o cliente toca "Confirmar", então aparece abaixo do campo "Digite seu primeiro nome", o campo é rolado para a tela e focado, e nenhuma chamada é feita; a mensagem some quando o nome fica válido.
- [x] **CA14:** Dado o cashback ativo, quando o checkout abre, então nenhum texto pede WhatsApp ou outro dado sem campo.
- [x] **CA15:** Dado um carrinho com itens, quando passam 60 s sem toque, então aparece "Você ainda está aí?" com contagem de 30 s e os botões "Continuar pedido" e "Começar do zero"; "Continuar" mantém carrinho, nome e modal aberto.
- [x] **CA16:** Dado esse aviso, quando ninguém responde em 30 s, então o Totem vai para o descanso e o próximo cliente encontra carrinho, nome, cupom, busca e reserva vazios, "Comer Aqui", PIX, a primeira categoria e a acessibilidade desligada.
- [x] **CA17:** Dado um cliente que escolheu "Para Viagem", "Dinheiro" e um cupom, quando o atendimento termina por qualquer caminho (tela da senha, "Recomeçar" ou inatividade), então nada disso aparece no atendimento seguinte.
- [x] **CA18:** Dado um carrinho com itens, quando o cliente toca "Recomeçar", então vê uma confirmação; "Voltar" mantém tudo (caso negativo) e "Sim, apagar" limpa.
- [x] **CA19:** Dado o carrinho vazio, quando passam 60 s sem toque, então o descanso aparece direto, sem o aviso.
- [x] **CA20:** Dado itens no carrinho, quando o cliente toca no resumo inferior ("Ver meu pedido"), então abre "Meu pedido" com itens e total, sem passar por sugestões.
- [x] **CA21:** Dado "Meu pedido", quando o cliente usa − e +, então quantidade (1 a 20) e total mudam na hora, com − desabilitado em 1; ao remover, "Desfazer" fica disponível por 5 s e restaura o item com as mesmas escolhas.
- [ ] **CA22:** Dado o cardápio, quando um item é adicionado, então aparece por 3 s "1x [produto] adicionado", sem cobrir "Finalizar Pedido".
- [x] **CA23:** Dado um item de R$ 10,00 e um adicional de R$ 3,00, quando o cliente marca o adicional e pede 2, então o botão mostra "Adicionar · R$ 26,00".
- [x] **CA24:** Dado um item meio a meio, quando o modal abre, então nenhum sabor está escolhido e "Adicionar" fica desabilitado, com a indicação do que falta, até haver dois sabores.
- [x] **CA25:** Dado uma sugestão meio a meio ou com adicionais, quando o cliente toca "Adicionar", então abre o modal do item e nada entra no carrinho antes da confirmação.
- [x] **CA26:** Dado a busca "capu" ativa, quando o cliente toca em "Salgados", então a busca é limpa e a lista mostra os salgados.
- [x] **CA27:** Dado uma busca sem resultado, quando a lista atualiza, então mostra "Nada encontrado para '[termo]'" e o botão "Limpar busca".
- [x] **CA28:** Dado que o cardápio não carrega, quando o Totem abre, então mostra indicador de carregamento e depois "Não conseguimos carregar o cardápio", com "Tentar novamente" e nova tentativa automática a cada 10 s.
- [x] **CA29:** Dado um produto que esgotou depois de o cardápio carregar, quando o pedido é recusado, então a mensagem cita o nome do produto (nunca o ID), oferece removê-lo, recarrega o cardápio e mantém o resto do carrinho.
- [x] **CA30:** Dado um erro desconhecido no envio, quando ocorre, então o cliente lê "Não foi possível enviar. Tente de novo ou peça no caixa", sem texto técnico, que vai só para o registro de erros.
- [x] **CA31:** Dado um carrinho com itens, quando o cliente toca "Privacidade", então o texto abre dentro do Totem com "Voltar ao pedido", sem nova aba e sem perder o carrinho.
- [x] **CA32:** Dado o Totem pareado, quando o cliente vê o cabeçalho, então não há botão de tela cheia; a equipe o encontra na tela de pareamento.
- [ ] **CA33:** Dado a tela da senha, quando o cliente toca "Imprimir Senha", então o diálogo ou a impressora recebe só a senha, nenhuma janela fica aberta, não há violação de CSP e o Totem continua na tela.
- [ ] **CA34:** Dado os modais e avisos novos, quando rodam o axe-core e o roteiro de teclado, então não há violação "critical" ou "serious", o foco fica no diálogo e as mudanças são anunciadas; em 800×1280 e 1280×800 não há controle cortado.
- [x] **CA35:** Dado a suíte atual, quando `npm test` roda, então os testes do Totem (CAF-000040, 000095, 000103, 000125) passam.

## O que a atividade não inclui

- Seletor de combos no Totem: motivo: pendência própria, apontada na CAF-000136 (D01).
- Grupos de opções obrigatórios (tamanho, leite): motivo: CAF-000143.
- Cardápio expresso e preço por horário: motivo: CAF-000151.
- Tempo estimado de preparo: motivo: CAF-000146.
- Cartão na maquininha, vale-presente e voucher: motivo: CAF-000157, CAF-000148 e CAF-000153.
- "Reservar p/ o Intervalo": motivo: é correção de servidor, não de interface; `criar_pedido_totem` não lê os campos enviados (ver D05).
- Validação no servidor dos sabores do meio a meio: motivo: correção de segurança à parte; o CA24 e o CA25 cobrem só a interface.
- Orientação pelo manifest e instalação: motivo: CAF-000140.
- Outros aplicativos (PDV, KDS, Admin, cardápio do cliente): motivo: fora do Totem; tratar em SDDs próprias.

### Considerado para o futuro (P2)

- Indicação de que há mais categorias fora da tela.
- Ajuda "Chamar atendente" no cabeçalho.
- Inglês e espanhol para eventos.
- Medir abandono por etapa no menu analytics (CAF-000069).

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Liberar a simulação de promoções ao Totem por função que valida o token (proposta) ou dar `EXECUTE` de `simular_promocoes` ao `anon`? | dev | Sim (RF03) | |
| D02 | 90 s mais 60 s na tela do Pix atende ao pico do intervalo sem travar a fila do Totem? | PO | Não | |
| D03 | Há impressora no Totem? Se não houver, o botão "Imprimir Senha" sai | PO | Não | |
| D04 | Qual a resolução e a orientação do tablet em uso? | PO | Não | |
| D05 | O botão "Reservar p/ o Intervalo" deve ser escondido até o servidor gravar a reserva? | PO | Não | |

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Tempos da tela do Pix | integração (`tests/caf-000168-*.test.js`, timers falsos) | CA01, CA02, CA03 | Enviar com Pix; avançar 15 s e 90 s; pedir mais tempo; simular pago | Aberta, fecha no prazo, prazo estendido, confirmação |
| CT02 | Dinheiro e cartão | integração | CA04 | Enviar e avançar 15 s | Sem QR; fecha |
| CT03 | Layout da senha | e2e / manual | CA05 | Abrir em 1280×800 com "Texto maior" | Nada inalcançável |
| CT04 | Cobrança lenta e toque duplo | integração | CA06, CA07 | Atrasar a cobrança; tocar duas vezes | Senha imediata; 1 RPC |
| CT05 | Reenvio | integração + pgTAP | CA08 | Falhar o retorno; reenviar; mudar carrinho e reenviar | Mesma chave, depois nova; sem duplicata |
| CT06 | Promoções | integração + pgTAP (simulação x gravação) | CA09, CA10 | Percentual, segunda unidade e leve X pague Y | Totais iguais |
| CT07 | Simulação indisponível | integração | CA11 | RPC devolve erro | Aviso; envio funciona |
| CT08 | Checkout | integração + manual no tablet | CA12, CA13, CA14 | Abrir; enviar sem nome; ativar cashback | Itens no topo, mensagem visível, sem pedir WhatsApp |
| CT09 | Inatividade | integração (timers falsos) | CA15, CA16, CA19 | 60 s com e sem itens; responder e não responder | Aviso, preservação ou limpeza |
| CT10 | Troca de cliente e recomeçar | integração | CA17, CA18 | Encerrar pelos três caminhos; cancelar a confirmação | Estado inicial; cancelar mantém |
| CT11 | Meu pedido | integração | CA20, CA21, CA22 | Abrir, alterar, remover, desfazer, adicionar | Totais corretos; item restaurado; aviso |
| CT12 | Modal do item e sugestões | integração | CA23, CA24, CA25 | Adicional e quantidade; meio a meio; aceitar sugestão | Total no botão; bloqueio; modal aberto |
| CT13 | Busca e categoria | integração | CA26, CA27 | Buscar e trocar categoria; termo inexistente | Lista coerente |
| CT14 | Falhas | integração | CA28, CA29, CA30 | Falhar o carregamento; produto indisponível; erro genérico | Mensagens e ações corretas |
| CT15 | Quiosque | integração + manual (tablet e impressora) | CA31, CA32, CA33 | Abrir privacidade; ver cabeçalho; imprimir | Sem nova aba nem janela presa |
| CT16 | Acessibilidade e regressão | integração (axe-core) + `npm test` | CA34, CA35 | Rodar as suítes e o roteiro de teclado | Aprovado |
| CT17 | Teste com usuários | manual | Métrica de sucesso | 5 pessoas pedem sem instrução | 4 ou mais em até 90 s |

## Registro da implementação (2026-12-24)

Testes: `tests/caf-000168-usabilidade-totem.test.js` e `supabase/tests/totem_preco_meio_a_meio.test.sql`. Migration `168` (`supabase/migration_caf_000168_totem_preco_meio_a_meio_simulacao.sql`, rollback `supabase/rollback/rollback_caf_000168.sql`). Nada foi aplicado em produção; a migration precisa ser aplicada antes de publicar o front.

### Correções de servidor incluídas (envolvem dinheiro)

Os itens "Reservar p/ o Intervalo" e "Validação no servidor dos sabores do meio a meio" saíram do "não inclui" por decisão da tarefa de implementação. Reprodução em PGlite com as migrations do repositório, antes da 168:

- `criar_pedido_totem` e `criar_pedido` aceitavam item meio a meio com `"sabores": []` (ou sem a chave) e gravavam total `0,00`. `criar_pedido_cliente` e `criar_pedido_online` têm o mesmo código, e `adicionar_itens_pedido` não conferia sabores.
- A constraint `pedido_item_sabores_lado_check` só aceitava `doce`/`salgado`, mas o Totem e o cardápio do cliente enviam `1`/`2`: o meio a meio desses canais era recusado.
- `retirada_em` era ignorada (`is_intervalo` já era gravado desde a CAF-000151).

A 168 cria um gatilho adiado em `pedido_itens` que exige exatamente 2 sabores (vale para todas as RPCs), aceita os lados `1`/`2` e grava `retirada_em` quando é futura e do mesmo dia. Pedidos já gravados não são alterados: convém procurar em produção itens meio a meio com menos de 2 sabores.

Continua em aberto: o servidor aceita qualquer produto ativo como sabor (inclusive um muito barato), porque o PDV usa categorias doce/salgado e o Totem usa a mesma categoria; não há regra única.

### Decisões

- D01: criada `simular_pedido_totem(p_token, p_payload)`, que valida o token antes de tudo e é somente leitura. `simular_promocoes` continua negada ao `anon`. A função entrou na allowlist do teste CAF-000126 CA05.
- D03: o botão "Imprimir Senha" foi mantido; a impressão agora usa a própria página.
- D05: o botão de reserva não precisa ser escondido, porque a reserva passou a ser gravada.
- D02 e D04 seguem abertas.
- A mesma chave de idempotência é reutilizada enquanto itens, cupom e reserva não mudam; no reenvio de um pedido já gravado, a tela mostra o nome, o consumo e a forma da primeira tentativa.

### CAs sem marcação

CA05, CA12, CA22 ("sem cobrir Finalizar Pedido"), CA33 (saída da impressora) e CA34 (800×1280 e 1280×800) dependem de navegador, tablet ou impressora reais, que não foram usados. O comportamento desses CAs que dá para verificar em Happy DOM está coberto pelos testes. CT17 (teste com usuários) não foi feito. O P2 não foi implementado.

## URL Complementar

- Documentação técnica: `totem.html`, `js/totem.js`, `css/totem.css`, `js/utils/cashback.js`, `js/pix-brcode.js`, `supabase/migration_caf_000135_intervalo_adicional_promocoes.sql`, `supabase/migration_caf_000138_alinhamento_tipos_pgcrypto.sql`
- Protótipo / mockup: —
- Discussões relacionadas: [CAF-000040](CONCLUIDAS/CAF-000040-totem-de-autoatendimento-no-balcao.md), [CAF-000103](CONCLUIDAS/CAF-000103-layout-botoes-mobile-first-pedidos-cozinha-totem.md), [CAF-000123](CONCLUIDAS/CAF-000123-pix-dinamico-com-confirmacao-automatica.md), [CAF-000125](CONCLUIDAS/CAF-000125-acessibilidade-totem-e-cardapio-do-cliente.md), [CAF-000143](CAF-000143-variacoes-de-bebida-e-grupos-de-opcoes-obrigatorios.md), [CAF-000151](CAF-000151-cardapio-e-preco-por-horario-e-cardapio-expresso-do-intervalo.md), [CAF-000164](CAF-000164-pix-valor-decidido-no-servidor.md)
- Referências de design: WCAG 2.1 — https://www.w3.org/TR/WCAG21/
- Requisitos originais: pedido de melhoria de usabilidade dos aplicativos, 2026-12-23
- Issue / PR relacionado: —
