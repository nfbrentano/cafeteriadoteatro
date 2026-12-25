# [FEAT] Período de férias: loja fechada e aviso na sinaleira de horário

> **Status:** Em revisão
> **Autor:** Natanael Brentano · **Revisor:** · **Criada em:** 2026-12-24 · **Atualizada em:** 2026-12-24

## Detalhes da Atividade

- **O que precisa ser feito:** Permitir cadastrar o período de férias em que a cafeteria fica fechada, avisar o público no site e refletir o fechamento na sinaleira "Aberto agora / Fechado".
- **Problema e evidência:** A sinaleira da home (`js/home-dynamic.js`) e a validação do servidor (`loja_esta_aberta`) só consideram o horário semanal. Nas férias o site mostraria "Aberto agora" e aceitaria pedidos para retirada.
- **Impacto de não fazer:** clientes indo até a loja fechada e pedidos sem ninguém para preparar.
- **Para quem é destinado:** visitante do site, cliente do cardápio e administrador.
- **História de usuário:** Como cliente, quero saber que a cafeteria está de férias e até quando, para não ir nem pedir à toa.
- **Como saberemos que deu certo:** nenhum pedido para retirada aceito com data dentro das férias.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | O admin informa primeiro e último dia das férias na aba Horários | P0 | CA01 |
| RF02 | Durante o período, a sinaleira mostra "Fechado para férias até DD/MM/AAAA" | P0 | CA02 |
| RF03 | Do cadastro até o fim do período, a seção Horários mostra o intervalo das férias | P0 | CA03 |
| RF04 | O cardápio e o servidor tratam os dias de férias como fechados | P0 | CA04, CA05 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | As datas valem no fuso America/Sao_Paulo | P0 | CA02 |

### Dependências técnicas

- Chaves `ferias_inicio` e `ferias_fim` em `site_settings`.
- Migration `supabase/migration_caf_000172_ferias.sql`, a aplicar no banco.

### Recursos necessários

- Datas das férias, informadas pelo administrador.

## Critérios de Aceitação / Entregas

- [ ] **CA01:** Dado um período incompleto ou com fim antes do início, quando o admin salva, então nada é gravado e um aviso é exibido.
- [ ] **CA02:** Dado hoje dentro do período (incluindo o primeiro e o último dia), quando a home abre, então a sinaleira está vermelha com a data final.
- [ ] **CA03:** Dado um período futuro ou em curso, quando a home abre, então o aviso mostra início e fim; após o fim, o aviso some sozinho.
- [ ] **CA04:** Dado um dia de férias, quando o cliente escolhe a data de retirada, então não há horários disponíveis.
- [ ] **CA05:** Dado um dia de férias, quando um pedido para retirada chega ao servidor, então é recusado. Mesa e totem são recusados quando a exigência de horário está ligada.

## O que a atividade não inclui

- Vários períodos de férias ou calendário de feriados: motivo: um período atende a necessidade atual.
- Bloqueio do PDV: motivo: a venda pelo operador não depende do horário.

### Considerado para o futuro (P2)

- Lista de datas fechadas (feriados e recessos).

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Quais são as datas das férias? | PO | Não | Informadas pelo admin na aba Horários |

## Sugestões de casos de teste

| # | Cenário | Tipo | Cobre | Passos | Resultado esperado |
|---|---------|------|-------|--------|--------------------|
| CT01 | Limites do período | unit | CA02, CA03 | Avaliar véspera, primeiro, último dia e dia seguinte | Fechado só dentro do intervalo |
| CT02 | Home em férias | integração | CA02, CA03 | Abrir a home com período em curso | Selo vermelho e aviso |
| CT03 | Admin inválido | manual | CA01 | Salvar só a data inicial | Aviso, sem gravação |
| CT04 | Pedido nas férias | manual | CA04, CA05 | Escolher data dentro do período | Recusado |

## URL Complementar

- Documentação técnica: `js/utils/ferias.js`
- Issue / PR relacionado:
