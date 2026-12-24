# [FIX] Revogar escrita de anon e authenticated nas views

> **Status:** Em andamento
> **Autor:** Natanael Brentano · **Revisor:** — · **Criada em:** 2026-12-23 · **Atualizada em:** 2026-12-23

## Detalhes da Atividade

- **O que precisa ser feito:** garantir que as views do schema `public` sejam somente leitura para `anon` e `authenticated`.
- **Problema e evidência:** views herdam os privilégios padrão de escrita e algumas executam com os direitos do dono, o que permite alterar as tabelas de base sem passar pela RLS. Reproduzido em banco local.
- **Impacto de não fazer:** perda ou adulteração de dados de pedidos e catálogo.
- **Para quem é destinado:** operação da cafeteria.
- **Como saberemos que deu certo:** nenhuma view de `public` com `INSERT`, `UPDATE`, `DELETE` ou `TRUNCATE` para `anon`/`authenticated`, sem perda de leitura.

## Requisitos da Atividade

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Revogar escrita em todas as views de `public` | P0 | CA01, CA02 |
| RF02 | Manter a leitura pública e a manutenção das regras de sugestão pela tabela `sugestoes_regras` | P0 | CA03 |

**Dependências técnicas:** `supabase/migration_caf_000163_revoga_escrita_views.sql`. A migration é idempotente e age sobre as views que existirem no banco.

## Critérios de Aceitação / Entregas

- [x] **CA01** — Dado o banco com todas as migrations, quando consultados os privilégios, então nenhuma view de `public` permite escrita a `anon` ou `authenticated`.
- [x] **CA02** — Dado um visitante anônimo, quando tenta escrever por uma view, então recebe `permission denied` e os dados permanecem intactos.
- [x] **CA03** — Dado o painel de retirada e o admin, quando leem as views ou mantêm `sugestoes_regras`, então o comportamento não muda.
- [ ] **CA04** — Migration aplicada na produção e conferida com `has_table_privilege('anon','public.v_painel_retirada','update') = false`.

## Fora de escopo

- Demais achados da revisão de 23/12/2026.
