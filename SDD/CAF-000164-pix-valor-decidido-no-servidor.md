# [FIX] Valor da cobrança Pix decidido pelo servidor

> **Status:** Em andamento
> **Autor:** Natanael Brentano · **Revisor:** — · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-23

## Detalhes da Atividade

- **O que precisa ser feito:** o valor cobrado e o valor aceito na confirmação passam a ser conferidos no servidor.
- **Problema e evidência:** `criar_cobranca_pix` aceitava o valor enviado pelo cliente e o webhook só o comparava com a própria cobrança. Reproduzido em banco local.
- **Impacto de não fazer:** pedido confirmado sem o pagamento devido.
- **Para quem é destinado:** operação e caixa da cafeteria.
- **Como saberemos que deu certo:** nenhum pedido é marcado como pago com valor menor que o seu total.

## Requisitos da Atividade

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Cobrança de pedido usa o total gravado no servidor | P0 | CA01 |
| RF02 | Mesa avulsa, canal PDV e dados de fechamento só para a equipe | P0 | CA02, CA03 |
| RF03 | Confirmação abaixo do total atual do pedido vai para conferência | P0 | CA04 |
| RF04 | A edge function `pix-criar-cobranca` age com a identidade de quem a invocou | P0 | CA05 |

**Dependências técnicas:** `supabase/migration_caf_000164_pix_valor_no_servidor.sql`; republicar a edge function `pix-criar-cobranca`.

## Ordem de publicação

1. Republicar a edge function (funciona com o banco antigo e com o novo).
2. Aplicar a migration.

Na ordem inversa, o Pix do PDV cai no QR estático até a função ser republicada.

## Critérios de Aceitação / Entregas

- [x] **CA01** — Cobrança de pedido com valor diferente do total é recusada; sem valor, usa o total; pedido cancelado ou pago não é cobrado.
- [x] **CA02** — Visitante não cria cobrança sem pedido, de mesa, no canal PDV ou com dados de fechamento.
- [x] **CA03** — A equipe continua cobrando parte da conta de uma mesa.
- [x] **CA04** — Pagamento menor que o total atual vai para conferência e não quita o pedido.
- [x] **CA05** — A edge function repassa o token do chamador e não usa a service role.
- [ ] **CA06** — Edge function republicada e migration aplicada na produção.

## Fora de escopo

- Leitura pública de `pix_cobrancas`.
- Visitante pode substituir a cobrança pendente de outro pedido, porque os ids são sequenciais.
- Confirmação real do Mercado Pago e fechamento automático de mesa pelo webhook.
