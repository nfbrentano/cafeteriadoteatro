# [UI] Usabilidade do painel de retirada: senhas prontas visíveis, fila inteira na TV e avisos de falha

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-24

## Detalhes da Atividade

- **O que precisa ser feito:** Fazer o painel de retirada (`retirada.html`) cumprir o seu papel sem ninguém mexer nele: mostrar as senhas prontas, deixar todas as senhas visíveis mesmo em horário de pico, avisar quando os dados estiverem parados, indicar o estado real do som e ser legível à distância.
- **Problema e evidência:** a tela é vista pelo **cliente** (TV ou tablet voltado para o salão, sem login, com o rodapé falando com ele, `retirada.html:91-94`) e preparada pelo **atendente/gerente** (abre pelo admin em `admin.html:148` e `admin/partials/aba-configuracoes.html:56-69`, ativa o som e a tela cheia).
  - **A coluna "Pronto" não recebe pedidos.** Confirmado no servidor E2E local: após concluir um pedido, a view devolve `status = concluido` com `pronto_em` nulo. A view pública devolve só `numero_pedido`, `primeiro_nome`, `status` e `pronto_em` (`supabase/migration_caf_000082_seguranca.sql:331-337`; consulta em `js/retirada.js:213-215`). A conclusão pela cozinha grava `pedidos.concluido_em` (`supabase/migration_caf_000130_regressoes_fuso_avaliacao_qr.sql:1372-1377`); `pronto_em` é gravado nos itens, não no pedido. Sem data, `js/retirada.js:247-250` calcula um intervalo inválido e descarta o pedido. As views anteriores expunham `concluido_em` (`supabase/migration_caf_000038_pedido_online.sql:578-590`). Os testes não acusam porque simulam `pronto_em` preenchido (`tests/caf-000119-qualidade-eslint-cobertura.test.js:272`).
  - **Senhas fora da tela ficam inacessíveis.** A página não rola (`css/retirada.css:34-36`), as colunas rolam com a barra escondida (`css/retirada.css:298-310`) e numa TV ninguém rola. A consulta não define ordem (`js/retirada.js:213-215`), então a senha recém-pronta pode ficar fora da área visível.
  - **A opção de ocultar mesas não tem efeito.** O filtro depende de `para_viagem`, que a view não devolve; com o campo indefinido, todo pedido passa (`js/retirada.js:196-200`). Os dois botões do admin (com e sem mesas) mostram a mesma coisa.
  - **Falha de atualização passa despercebida.** O chip começa como "Online" (`retirada.html:40-43`); em erro, a lista antiga continua na tela (`js/retirada.js:217-221`) e só muda um chip de 13 px (`css/retirada.css:139-149`). Se a primeira carga falhar, o painel afirma "Nenhum pedido em preparo" (`retirada.html:71`).
  - **O ícone do som engana.** Com o som ainda bloqueado pelo navegador, o botão mostra o sino ligado (`js/retirada.js:61-73`). Tocar nele para "ligar" primeiro silencia (`js/retirada.js:75-82`) e só então o clique no documento libera o áudio (`js/retirada.js:108-110`).
  - **Legibilidade e linguagem.** Selo de preparo com 11 px (`css/retirada.css:354-361`), número em "Preparando" com 44 px (`css/retirada.css:335-341`), abaixo dos 64 px exigidos na CAF-000027, e jargão interno "No Fogo / Barista" (`js/retirada.js:299`).
- **Impacto de não fazer:** o cliente nunca vê sua senha como pronta, volta a perguntar no balcão e o painel da CAF-000027 não entrega valor.
- **Para quem é destinado:** cliente do salão, balcão e viagem (leitura à distância) e atendente/gerente (liga a TV e confere se está funcionando).
- **História de usuário:** Como cliente aguardando no salão, quero ver minha senha passar para "Pronto" e conseguir lê-la de longe, para retirar o pedido sem perguntar no balcão.
- **Como saberemos que deu certo:** 100% dos pedidos concluídos aparecem em "Pronto" em até 15 s; com 40 pedidos prontos, todas as senhas são exibidas em até 30 s sem nenhuma interação.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Pedido concluído aparece em "Pronto" com destaque e som: o painel recebe o horário em que o pedido ficou pronto (`pronto_em` ou, na falta dele, `concluido_em`) | P0 | CA01, CA02, CA03 |
| RF02 | Nenhuma senha fica fora de alcance: quando não couberem, a coluna alterna páginas sozinha e indica "página X de Y". "Pronto" lista da mais recente para a mais antiga; "Preparando", da mais antiga para a mais nova | P0 | CA04, CA05 |
| RF03 | A configuração de mostrar mesas volta a funcionar: por padrão, só balcão, viagem e retirada; com `mostrar_mesas=1`, todos | P1 | CA06 |
| RF04 | Aviso grande e visível quando os dados estão parados há mais de 45 s, com o horário da última atualização; antes da primeira carga bem-sucedida, a tela não afirma que não há pedidos | P1 | CA07, CA08 |
| RF05 | O botão de som mostra três estados (ligado, silenciado, bloqueado pelo navegador); no estado bloqueado, um toque libera o áudio sem silenciar | P1 | CA09 |
| RF06 | Textos voltados ao cliente: "Na fila" e "Preparando" no lugar do jargão, e tamanhos legíveis à distância | P1 | CA10 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | A view continua mínima (LGPD): só primeiro nome, número, status, horário de pronto e um indicador de mesa/retirada; sem `id`, sobrenome, telefone, valores, itens ou código da mesa | P0 | CA11 |
| RNF02 | Após recriar a view, `anon` e `authenticated` continuam só com leitura (CAF-000163) | P0 | CA11 |
| RNF03 | Em 1920×1080: números de senha ≥ 64 px, nomes ≥ 24 px, demais textos das colunas ≥ 18 px, contraste AA | P1 | CA10 |

### Dependências técnicas

- Nova migration que recria `v_painel_retirada` (incluir no `supabase/migrations.manifest.json`, com rollback). Recriar a view exige repetir o `REVOKE` de escrita da CAF-000163.
- Atualizar `tests/fixtures/schema-snapshot.json:1297-1310`, que lista colunas que a view atual das migrations não tem.
- `js/retirada.js`, `css/retirada.css`, `retirada.html`, `js/utils/wake-lock.js` (CAF-000064).
- CAF-000140 altera o precache e o manifest desta página; não há sobreposição de requisitos.
- Sem login, `anon` não lê `pedidos` (`supabase/pedidos_schema.sql:122`); a atualização da TV pública deve contar com a consulta periódica de 15 s (`js/retirada.js:370`), não com o realtime.

### Recursos necessários

- A TV ou tablet do salão (resolução e navegador) para validar a legibilidade e a alternância de páginas.

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado um pedido para viagem concluído há 1 minuto, com `concluido_em` preenchido e `pronto_em` nulo, quando o painel atualiza, então a senha aparece em "Pronto · Retire no Balcão".
- [x] **CA02:** Dado o painel já aberto com o pedido em "Preparando", quando a cozinha o conclui, então em até 15 s ele muda de coluna com destaque e o sinal toca uma única vez.
- [x] **CA03:** Dado um pedido concluído há mais que `expirar_min` (padrão 15) ou já entregue, quando o painel atualiza, então ele não aparece (caso negativo).
- [x] **CA04:** Dado 40 pedidos prontos numa tela de 1920×1080, quando ninguém toca na TV, então todas as senhas são exibidas em até 30 s, com indicação de página, sem cartões cortados.
- [x] **CA05:** Dado vários pedidos prontos, quando um novo fica pronto, então ele aparece na primeira posição da primeira página, que passa a ser a exibida.
- [x] **CA06:** Dado um pedido de mesa e um de viagem em preparo, quando o painel abre sem parâmetro, então só o de viagem aparece; com `mostrar_mesas=1`, os dois.
- [x] **CA07:** Dado a rede caída há mais de 45 s, quando olho o painel, então vejo um aviso em destaque com o horário da última atualização; ao voltar a rede, o aviso some sem recarregar.
- [x] **CA08:** Dado que a primeira consulta falha, quando a tela abre, então mostra "Conectando ao balcão" e não mostra "Nenhum pedido em preparo" (cenário de erro).
- [x] **CA09:** Dado o áudio bloqueado pelo navegador, quando a tela abre, então o botão indica bloqueio; ao tocá-lo uma vez, o som fica ligado (e não silenciado).
- [x] **CA10:** Dado o painel em 1920×1080, quando meço as colunas, então os tamanhos e o contraste atendem ao RNF03 e nenhum texto contém "No Fogo" ou "Barista".
- [x] **CA11:** Dado um usuário anônimo, quando consulta `v_painel_retirada`, então recebe só as colunas do RNF01, e `INSERT`, `UPDATE` e `DELETE` são negados (caso negativo, sem permissão).

## O que a atividade não inclui

- Chamada por voz na TV: motivo: a voz fica no PDV e na cozinha (decisão da CAF-000027).
- Aviso no celular do cliente: motivo: já entregue na CAF-000147.
- Tempo estimado por senha: motivo: CAF-000146.
- Identidade visual, promoções ou mídia na TV quando ociosa: motivo: outra iniciativa.

### Considerado para o futuro (P2)

- Liberar atualização imediata (sem esperar a consulta periódica) para a TV sem login, sem ampliar o acesso de `anon` a `pedidos`.

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | A view de produção tem as mesmas 4 colunas das migrations? Se sim, "Pronto" está vazio hoje no salão | dev | Não | |
| D02 | RF01 e RF03 são defeitos: saem antes numa SDD `[FIX]` própria ou junto desta? | PO/dev | Sim | Saem junto desta SDD |
| D03 | 15 minutos em "Pronto" bastam num intervalo cheio? | PO | Não | |
| D04 | Qual o tamanho e a distância de leitura da TV do salão? | PO | Não | |

## Decisões da implementação

- A view mantém o nome da coluna `pronto_em`, agora `COALESCE(pronto_em, concluido_em)`.
- O indicador do RNF01 é `eh_mesa`: não é viagem e o código da mesa não é `BALCAO`, `BALCÃO`, `VIAGEM` nem `RETIRADA`.
- A migration recria a view com `DROP` + `CREATE` (a de produção pode ter outras colunas, ver D01), com `REVOKE ALL` e apenas `GRANT SELECT`.
- A tela usa `select('*')`: a view é a lista permitida, e o front novo não quebra se for publicado antes da migration (nesse intervalo, as mesas continuam aparecendo).
- "Preparando" ordena por `numero_pedido` (sequencial), porque a view não expõe a data de criação.
- Cada página fica entre 3 s e 8 s, mirando o ciclo completo em 30 s.
- O chip de conexão reflete apenas o resultado das consultas, não o canal de realtime.
- Ao abrir, a tela tenta tocar o sinal quase sem volume para saber se o áudio está bloqueado; liberar pelo botão toca o sinal como confirmação.
- D03: o padrão continua 15 minutos (`expirar_min`).
- O CA01 do teste da CAF-000027 dependia do texto "em preparo", removido pelo CA08; passou a conferir as duas colunas.

**Validação pendente:** CA04 foi testado com layout simulado e CA10 pelas regras de CSS. Falta conferir na TV do salão (CT07, D04).

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Concluído sem `pronto_em` | integração (pgTAP + harness de `retirada.html`) | CA01, CA03 | Concluir pedido pela função da cozinha e consultar a view; repetir com pedido antigo e entregue | Recente em "Pronto"; antigo e entregue ausentes |
| CT02 | Transição ao vivo | e2e | CA02 | Abrir o painel e concluir o pedido no KDS | Muda de coluna em até 15 s, um toque |
| CT03 | Pico de senhas | e2e (viewport 1920×1080) | CA04, CA05 | Semear 40 prontos; aguardar 30 s; concluir mais um | Todas exibidas; a nova no topo |
| CT04 | Filtro de mesas | integração | CA06 | Abrir com e sem `mostrar_mesas=1` | Só viagem; depois os dois |
| CT05 | Rede e primeira carga | integração (relógio simulado) | CA07, CA08 | Falhar as consultas e depois restaurar | Aviso aparece e some; sem "nenhum pedido" antes da carga |
| CT06 | Som bloqueado | integração (`audio.play` rejeitando e depois aceitando) | CA09 | Abrir e tocar no botão | Estado bloqueado vira ligado |
| CT07 | Leitura à distância | manual na TV + teste de estilos | CA10 | Medir fontes e contraste; ler do fundo do salão | Atende ao RNF03 |
| CT08 | Permissões e colunas | pgTAP (`SET ROLE anon`) | CA11 | Ler e tentar escrever na view | Só as colunas mínimas; escrita negada |

## URL Complementar

- Documentação técnica: `retirada.html`, `js/retirada.js`, `css/retirada.css`, `supabase/migration_caf_000082_seguranca.sql`, `supabase/migration_caf_000163_revoga_escrita_views.sql`
- Protótipo / mockup: —
- Discussões relacionadas: [CAF-000027](CONCLUIDAS/CAF-000027-painel-de-senhas-retirada.md), [CAF-000064](CONCLUIDAS/CAF-000064-tela-sempre-ligada-wake-lock-operacao.md), [CAF-000082](CONCLUIDAS/CAF-000082-seguranca-rpcs-policies-e-views-expostas.md), [CAF-000163](CONCLUIDAS/CAF-000163-revogar-escrita-nas-views.md)
- Referências de design: —
- Requisitos originais: pedido de melhoria de usabilidade das interfaces (2026-12-23)
- Issue / PR relacionado: —
