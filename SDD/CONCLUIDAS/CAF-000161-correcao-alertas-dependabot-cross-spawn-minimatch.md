# [FIX] Resolução dos Alertas Dependabot #3, #4, #5, #7 e #8 (cross-spawn e minimatch)

> **Status:** Concluída
> **Autor:** Antigravity · **Revisor:** Natanael Brentano · **Criada em:** 2026-12-13 · **Atualizada em:** 2026-12-13 · **Data de Conclusão:** 2026-12-13

## Detalhes da Atividade

- **O que precisa ser feito:**
  1. Atualizar as dependências transitivas de desenvolvimento `cross-spawn` (para `>= 7.1.1`) e `minimatch` (para `>= 11.0.13`), além de atualizar `eslint` para a versão estável mais recente da série 10 (`^10.17.0`), eliminando os 5 alertas de segurança abertos pelo GitHub Dependabot (#3, #4, #5, #7 e #8).
  2. Declarar `overrides` explícitos em `package.json` para `cross-spawn` (`^7.1.1`) e `minimatch` (`^11.0.13`), garantindo desduplicação completa na árvore `package-lock.json` e impedindo regressão acidental para versões vulneráveis em futuras instalações.
  3. Validar que o pipeline real de lint da aplicação (`eslint.config.js`, regras customizadas como `local/no-bare-supabase-client` e filtros glob de diretórios ignorados), a suíte completa de testes (`npm test`) e o build de produção (`npm run build`) funcionam sem regressões.
  4. Criar a suíte de testes funcionais automatizados `tests/caf-000161-dependabot-cross-spawn-minimatch.test.js` exercitando o código real do projeto (`eslint.config.js`, `npm run lint` programático via API do `ESLint`) e os vetores reais corrigidos em `minimatch` e `cross-spawn`.

- **Problema e evidência:**
  O painel de segurança do GitHub (**Dependabot alerts**) reporta 5 vulnerabilidades abertas em dependências transitivas de desenvolvimento (`package-lock.json`), originadas pela cadeia de dependências do `eslint`:
  1. **Alerta #5 (High)** — `cross-spawn: Argument injection on Windows via backslashes before a double quote` (`CVE-2026-137198` / `CVE-2026-137199`): `cross-spawn@7.0.6` falha ao escapar sequências de barras invertidas antes de aspas duplas na segunda passagem de parsing do `cmd.exe` em arquivos `.bat`/`.cmd` (corrigido em `>= 7.1.0`).
  2. **Alerta #8 (High)** — `cross-spawn: Command injection on Windows when the command is not a plain program name or path` (`CVE-2026-137197`): `cross-spawn@7.0.6` pode deixar de aplicar o escape estrito de batch no Windows quando o comando contém aspas, espaços ou delimitadores (corrigido em `>= 7.1.1`).
  3. **Alerta #3 (Moderate)** — `minimatch has potential denial of service via globparts amplification` (`GHSA-g3hv-75wg-m249` / `CVE-2026-118764`): em `origin/main`, `node_modules/minimatch` encontra-se em `10.2.6` (`< 11.0.1`), vulnerável a amplificação quadrática de `globParts` com padrões como `**/..` sob `optimizationLevel >= 2`.
  4. **Alerta #7 (Moderate)** — `minimatch: minimatch.escape() output matches more or less than the literal input` (`GHSA-c859-jr93-m5j4` / `CVE-2026-140006`): em `origin/main`, `minimatch@10.2.6` (`<= 11.0.7`) não escapa `!` ou `#` iniciais nem protege barras invertidas combinadas com expansão de chaves em `minimatch.escape()`.
  5. **Alerta #4 (Low)** — `minimatch: Proto Key Bypasses Cache-Key Weighting in minimatch's Shared Matcher Cache` (`GHSA-3924-r96c-gp9w` / `CVE-2026-141514`): em `origin/main`, `node_modules/@eslint/config-array/node_modules/minimatch` está em `11.0.8` (`< 11.0.10`), permitindo colisão/envenenamento no cache compartilhado de matchers (com endurecimentos complementares de cache-key publicados até `11.0.12`/`11.0.13`).

- **Impacto de não fazer:**
  - Permanência de 5 alertas de segurança abertos no GitHub (sendo 2 de severidade **High**, 2 **Moderate** e 1 **Low**);
  - Exposição de ambientes de desenvolvimento/CI (especialmente runners ou máquinas Windows) a falhas de escape de argumentos em `cross-spawn` e vetores de ReDoS/escape incorreto de globs em `minimatch`.

- **Para quem é destinado:**
  Equipe de desenvolvimento, pipeline de integração contínua (CI/GitHub Actions) e governança de segurança do repositório.

- **História de usuário:**
  Como mantenedor técnico do repositório Cafeteria do Teatro, quero atualizar e travar `cross-spawn` e `minimatch` em versões livres das vulnerabilidades reportadas pelo Dependabot, mantendo o `eslint`, a suíte de testes e o build 100% operacionais, para zerar os alertas de segurança abertos no GitHub sem introduzir regressões.

- **Como saberemos que deu certo:**
  - `package-lock.json` contendo unicamente `cross-spawn >= 7.1.1` e `minimatch >= 11.0.13` (zero instâncias aninhadas em versões anteriores);
  - `npm run lint`, `npm run lint:e2e`, `npm test` e `npm run build` passando com 100% de sucesso;
  - Fechamento automático dos alertas Dependabot #3, #4, #5, #7 e #8 no GitHub após o push para `main`.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | Atualizar `cross-spawn` para versão `>= 7.1.1` e configurar override em `package.json` para eliminar os alertas High #5 e #8 | P0 | CA01, CA03 |
| RF02 | Atualizar `minimatch` para versão `>= 11.0.13` (desduplicada em toda a árvore) e configurar override em `package.json` para eliminar os alertas #3, #4 e #7 (e correções subsequentes de cache-key até `11.0.12`) | P0 | CA02, CA04 |
| RF03 | Atualizar `eslint` para a versão compatível mais recente da série 10 (`>= 10.16.0`, alvo `^10.17.0`) mantendo total compatibilidade com `eslint.config.js` e a regra local `local/no-bare-supabase-client` | P0 | CA05 |
| RF04 | Criar suíte de testes funcionais automatizados `tests/caf-000161-dependabot-cross-spawn-minimatch.test.js` validando a árvore real instalada, os vetores de segurança mitigados e o pipeline real de lint do projeto | P0 | CA01, CA02, CA03, CA04, CA05, CA06 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Zero ocorrências de `cross-spawn < 7.1.1` ou `minimatch < 11.0.13` em qualquer nível de `packages` dentro de `package-lock.json` | P0 | CA01, CA02 |
| RNF02 | Execução integral de `npm run lint`, `npm run lint:e2e`, `npm test` e `npm run build` com 0 erros | P0 | CA05, CA06 |
| RNF03 | Compatibilidade preservada com `engines.node = "24.x"` definido no projeto | P1 | CA01, CA02, CA06 |

### Dependências técnicas

- `package.json` e `package-lock.json`
- `eslint.config.js` (configuração Flat Config real da aplicação, incluindo `ignores` via glob e plugin `local/no-bare-supabase-client`)
- Testes correlatos de qualidade e dependências: `tests/caf-000114-atualizacao-dependencias.test.js`, `tests/caf-000119-qualidade-eslint-cobertura.test.js`, `tests/caf-000122-higiene-repositorio-ci-readme.test.js`

### Recursos necessários

- Acesso ao registro oficial do npm (`registry.npmjs.org`) para resolução e atualização do `package-lock.json` e instalação limpa em `node_modules`.

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado o `package.json` e o `package-lock.json`, quando todas as entradas de `cross-spawn` são inspecionadas na árvore de dependências e em `node_modules`, então todas estão na versão `>= 7.1.1` e nenhuma versão vulnerável (`<= 7.1.0`, incluindo `7.0.6`) permanece instalada.
- [x] **CA02:** Dado o `package.json` e o `package-lock.json`, quando todas as entradas de `minimatch` são inspecionadas na árvore de dependências (raiz e subpacotes como `@eslint/config-array`), então todas estão desduplicadas ou em versão `>= 11.0.13` e nenhuma versão vulnerável (`10.2.6`, `11.0.8` ou `< 11.0.13`) permanece no lockfile (incluindo atualização transitiva de `ws >= 8.22.3` para zerar `npm audit`).
- [x] **CA03:** Dado o pacote `cross-spawn` instalado, quando executado em processo real e na rotina de parsing com argumentos contendo barras invertidas antes de aspas duplas (`\\\"`) e comandos não triviais, então os argumentos são preservados literalmente sem injeção de argumentos/comandos (mitigação dos Alertas #5 e #8).
- [x] **CA04:** Dado o pacote `minimatch` instalado, quando `minimatch.escape()` recebe entradas iniciadas por `!` ou `#`, ou barras invertidas combinadas com chaves, e quando `minimatch()` avalia padrões com `**/..` (`optimizationLevel: 2`) ou opções com `__proto__`, então o escape casa estritamente com o literal (Alerta #7), não ocorre amplificação descontrolada de DoS (Alerta #3) nem envenenamento do cache compartilhado de matchers (Alerta #4).
- [x] **CA05:** Dado o `eslint.config.js` real da aplicação carregado pela instância real do `ESLint`, quando avaliados os diretórios ignorados (`dist/**`, `node_modules/**`), os arquivos reais de `js/` e a regra customizada `local/no-bare-supabase-client`, então o linter reporta 0 erros no código da aplicação e detecta corretamente violações de `window.supabaseClient` sem fallback.
- [x] **CA06:** Dado o ambiente atualizado, quando executados `npm run lint`, `npm run lint:e2e`, `npm test` e `npm run build`, então 100% das verificações e suítes de testes passam sem erros ou regressões.

## O que a atividade não inclui

- Migração de `cross-spawn` para a major `8.x`: motivo: `eslint` declara faixa `^7.0.6`; manter `^7.1.1` na linha `7.x` resolve integralmente os CVEs #5 e #8 preservando compatibilidade semântica nativa com o `eslint`.
- Alterações em banco de dados Supabase, migrations SQL ou código de negócio das telas: motivo: vulnerabilidades restritas a dependências transitivas de desenvolvimento (`scope: development`).

### Considerado para o futuro (P2)

- Inclusão de etapa automatizada de verificação de `overrides` / auditoria de lockfile no workflow de CI do GitHub Actions.

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Devemos adicionar `overrides` explícitos no `package.json` além de atualizar o `package-lock.json`? | dev | Não | Sim. Usar `overrides` para `cross-spawn` (`^7.1.1`) e `minimatch` (`^11.0.13`) garante que futuras execuções de `npm install` mantenham o piso seguro mesmo que subdependências ainda declarem `^7.0.6` ou `^11.0.5`. |

## Sugestões de casos de teste

| # | Cenário | Tipo (unit/integração/e2e/manual) | Cobre | Passos | Resultado esperado |
|---|---------|-----------------------------------|-------|--------|--------------------|
| CT01 | Auditoria completa do `package.json`, `package-lock.json` e `node_modules` para `cross-spawn` e `minimatch` | integração | CA01, CA02 | Percorrer todas as chaves `packages` do `package-lock.json` e ler versões reais instaladas | Todas as instâncias de `cross-spawn >= 7.1.1`, `minimatch >= 11.0.13` e zero versões antigas |
| CT02 | Execução real e parsing de argumentos críticos no `cross-spawn` | integração | CA03 | Invocar `crossSpawn.sync(process.execPath, ...)` e `_parse` com payloads contendo `\\\"`, espaços e metacaracteres (`&`, `|`) | Argumentos recebidos de forma literal pelo processo filho, sem interpretação indevida |
| CT03 | Validação dos vetores de segurança corrigidos no `minimatch` (#3, #4 e #7) | unit/integração | CA04 | Testar `minimatch.escape('!secret.txt')`, `minimatch.escape('#notes.md')`, `escape` + braces, padrão `**/..` com `optimizationLevel: 2` e opção `["__proto__"]` | Match estritamente literal, ausência de DoS/amplificação e cache compartilhado íntegro |
| CT04 | Integração real do `ESLint` com `eslint.config.js` do projeto | integração | CA05 | Instanciar `new ESLint()` real sobre o repositório, validar `isPathIgnored`, `lintFiles` e regra `local/no-bare-supabase-client` | 0 erros em `js/`, globs de `ignores` funcionando e regra AST customizada ativa |
| CT05 | Regressão completa de lint, testes e build | regressão | CA06 | Executar `npm run lint`, `npm run lint:e2e`, `npm test` e `npm run build` | Código de saída 0 em todos os comandos |

## URL Complementar

- Documentação técnica: `package.json`, `package-lock.json`, `eslint.config.js`
- Protótipo / mockup: —
- Discussões relacionadas: [CAF-000100](CONCLUIDAS/CAF-000100-seguranca-codeql-e-dependabot-vulnerabilidades.md), [CAF-000114](CONCLUIDAS/CAF-000114-atualizacao-dependencias-vite-vitest-fake-indexeddb.md), [CAF-000117](CONCLUIDAS/CAF-000117-seguranca-front-csp-sri-versoes-cdn-dependabot.md), [CAF-000119](CONCLUIDAS/CAF-000119-qualidade-continua-eslint-e-cobertura-no-ci.md)
- Referências de design: —
- Requisitos originais: GitHub Dependabot Alerts `#3`, `#4`, `#5`, `#7` e `#8` (`https://github.com/nfbrentano/cafeteriadoteatro/security/dependabot`)
- Issue / PR relacionado: —
