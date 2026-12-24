# [FIX] Pedido com adicional de id textual e botão "Pedir" no card de combo

> **Status:** Em revisão
> **Autor:** Claude Code · **Revisor:** Natanael · **Criada em:** 2026-12-24 · **Atualizada em:** 2026-12-24

## Detalhes da Atividade

- **O que precisa ser feito:** Aceitar pedido com adicional em todos os canais e mostrar o botão "Pedir" nos cards de combo do cardápio.
- **Problema e evidência:**
  - Em `criar_pedido`, `adicionar_itens_pedido`, `criar_pedido_cliente`, `criar_pedido_online` e `criar_pedido_totem`, `v_adicional` era `JSONB` e recebia `jsonb_array_elements_text`. Um id como `chantilly` (o admin gera o id pelo slug do nome) falhava com `invalid input syntax for type json`. Reproduzido no PGlite; produção não foi consultada.
  - O cardápio procurava `.combo-card__title` e `.combo-card__footer`, que não existem no card (`.combo-card__name`, `.combo-card__price-wrap`): o combo nunca ganhava o botão.
- **Impacto de não fazer:** Pedido com adicional é perdido; combo não pode ser pedido pelo cardápio.
- **Para quem é destinado:** Cliente (QR, retirada, totem) e barista (PDV).
- **História de usuário:** Como cliente, quero pedir um item com adicional ou um combo, para receber o que escolhi.
- **Como saberemos que deu certo:** 0 erros de JSON em pedido com adicional nas 5 RPCs; 100% dos cards de combo com botão.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | As 5 RPCs de pedido aceitam id de adicional textual e somam o preço | P0 | CA01 |
| RF02 | Card de combo tem o botão "Pedir" (ou "Esgotado") | P0 | CA03, CA04 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Nas RPCs só muda o tipo de `v_adicional`; `SECURITY DEFINER`, `search_path` e permissões iguais | P0 | CA02 |

### Dependências técnicas

- `migration_caf_000171_pedido_adicional_id_textual.sql`, aplicada **depois** da CAF-000151 e da CAF-000168 (o corpo de `criar_pedido_totem` é o da 168). Rollback: `rollback_caf_000171.sql`, antes do rollback da 168.
- CAF-000137 (`data-produto-id` nos cards).

### Recursos necessários

- Acesso para aplicar a migration em produção.

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado um adicional de id textual, quando o pedido é criado por qualquer das 5 RPCs, então o pedido é gravado com o adicional e o total inclui o preço dele.
- [x] **CA02:** Dado a migration aplicada, quando um anônimo tenta `criar_pedido` ou `adicionar_itens_pedido`, então continua sem permissão.
- [x] **CA03:** Dado um combo no cardápio, quando o cliente toca "Pedir" e envia, então o payload leva o id do combo.
- [x] **CA04:** Dado um combo esgotado, quando o cardápio é exibido, então o botão aparece desabilitado (caso negativo).

## O que a atividade não inclui

- Escolha das opções de combo com grupos no cardápio: motivo: a tela nunca teve essa escolha e não envia `combo_escolhas`; é funcionalidade nova.
- Aplicar a migration em produção: motivo: depende de revisão.

### Considerado para o futuro (P2)

- Tela de escolha de opções do combo (enviar `combo_escolhas`).

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Há combos em produção com grupo de escolha obrigatória? Se houver, o servidor recusa o pedido feito pelo cardápio ("Selecione ao menos..."). | PO | Não | |

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Adicional textual nas 5 RPCs | integração (pgTAP, `pedido_adicional_id_textual.test.sql`) | CA01, CA02 | Criar pedido com `chantilly` | Total correto |
| CT02 | Pedir combo | integração (`tests/caf-000171-combo-pedir.test.js`) | CA03, CA04 | Tocar "Pedir" e enviar | Payload com o combo |

## URL Complementar

- Documentação técnica: `supabase/migration_caf_000171_pedido_adicional_id_textual.sql`, `js/cardapio-cliente-pedido.js`
- Protótipo / mockup: —
- Discussões relacionadas: [CAF-000137](CAF-000137-pdv-kds-usando-modulos-utils-em-centavos-e-cliente-supabase-unico.md)
- Referências de design: —
- Requisitos originais: pendência do CA03 da CAF-000137
- Issue / PR relacionado: —

**Complemento (verificação no navegador):** as telas de cozinha, comanda, PDV e admin liam `nome_adicional`, coluna que não existe (é `nome`), e o adicional saía em branco. Corrigido, com teste em `tests/caf-000171-adicional-nome-nas-telas.test.js`.
