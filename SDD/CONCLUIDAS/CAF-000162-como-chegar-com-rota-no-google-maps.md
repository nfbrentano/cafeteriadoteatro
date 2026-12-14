# [FEAT] "Como chegar" com rota direta no Google Maps

> **Status:** Concluída
> **Autor:** Claude Code · **Revisor:** Natanael Brentano · **Criada em:** 2026-12-13 · **Atualizada em:** 2026-12-13 · **Data de Conclusão:** 2026-12-13

## Detalhes da Atividade

- **O que precisa ser feito:** transformar o botão "Abrir no Google Maps" da seção `#chegar` da home (`index.html`) num botão de **rota**: um toque abre o Google Maps (app no celular, site no desktop) já com o trajeto da localização atual do visitante até a Cafeteria do Teatro. A seção ganha ainda a escolha do meio de transporte (carro, a pé, ônibus) e um botão "Copiar endereço".
- **Problema e evidência:**
  1. O link atual é `https://maps.google.com/?q=Teatro+da+Univates,+Lajeado,+RS` (`index.html:502`). Ele faz uma **busca** pelo Teatro, não traça a rota. O visitante ainda precisa tocar em "Rotas" no Maps.
  2. O destino é o **Teatro da Univates**, não o lugar "Cafeteria do Teatro" que o próprio site usa no mapa embutido (`js/home-dynamic.js:259`, CID `0x8d991831e9f82bb7`) e no JSON-LD (`-29.4455235, -51.9534421`). O Teatro fica dentro de um campus grande. Cair no ponto errado faz a pessoa andar até a portaria errada.
  3. O formato `maps.google.com/?q=` não é a API oficial de URLs do Google Maps (`google.com/maps/dir/?api=1`). Só a API oficial garante que o app do Maps abra direto no Android e no iOS.
  4. Não há como copiar o endereço para colar no Waze, num app de transporte ou no WhatsApp. Hoje a pessoa precisa selecionar o texto na mão.
  5. O rastreio em `js/analytics.js:15` depende de `href*="maps.google.com"` e não diz qual meio de transporte foi escolhido.
- **Impacto de não fazer:** o CTA que leva gente até a porta continua exigindo passos a mais e apontando para um ponto impreciso do campus. Isso pesa sobretudo para quem vem ao teatro pela primeira vez, no horário apertado antes do espetáculo.
- **Para quem é destinado:** visitante anônimo da home, quase sempre no celular, que quer ir até a cafeteria.
- **História de usuário:** Como visitante que vai ao Teatro da Univates, quero tocar em um botão e já ver a rota até a cafeteria no Google Maps, no meio de transporte que eu uso, para chegar sem me perder no campus.
- **Como saberemos que deu certo:** o link de rota segue `https://www.google.com/maps/dir/?api=1` com destino na Cafeteria do Teatro. Leva 1 toque da seção `#chegar` até a rota aberta (antes eram 2 ou mais). O evento `click_google_maps` chega ao GA4 com `travel_mode`. Zero requisições a `google.com/maps` antes de uma interação (o ganho do CAF-000070 se mantém). 0 erros no console.

## Requisitos da Atividade

### Requisitos funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RF01 | O botão principal da seção `#chegar` vira "Traçar rota no Google Maps" e aponta para a URL de rotas da API oficial (`https://www.google.com/maps/dir/?api=1&destination=…`), **sem `origin`**, para que o Maps use a localização atual do visitante | P0 | CA01, CA02 |
| RF02 | O destino é a Cafeteria do Teatro (nome + endereço completo), e não só "Teatro da Univates". Quando houver um `place_id` configurado, ele vai em `destination_place_id` | P0 | CA01, CA03 |
| RF03 | O link funciona sem JavaScript: o `href` estático do HTML já é a URL de rota válida (melhoria progressiva) | P0 | CA04 |
| RF04 | O visitante escolhe o meio de transporte (De carro / A pé / Ônibus) e o `href` do botão passa a levar `travelmode=driving\|walking\|transit`. Sem escolha, o parâmetro fica de fora e o Maps decide | P1 | CA05, CA06 |
| RF05 | O botão "Copiar endereço" copia o endereço completo para a área de transferência e avisa "Endereço copiado!" numa região `aria-live`. Se a cópia falhar ou não houver Clipboard API, avisa que não foi possível copiar e seleciona o texto do endereço para cópia manual | P1 | CA07, CA08 |
| RF06 | A montagem de URLs e a cópia ficam num módulo único e testável (`js/utils/como-chegar.js`). Nome, endereço, coordenadas e `place_id` vêm de uma constante única | P0 | CA01–CA08 |
| RF07 | GA4: o clique na rota dispara `click_google_maps` com `button_id` e `travel_mode` (`"default"` quando não houve escolha). A cópia dispara `copy_address` com o resultado (`success: true/false`). O rastreio dos links de mapa continua funcionando com o novo formato de URL | P1 | CA09, CA10 |

### Requisitos não-funcionais

| ID | Descrição | Prioridade | CAs |
|----|-----------|------------|-----|
| RNF01 | Nenhuma requisição a `google.com/maps` antes de uma interação. A fachada do mapa (CAF-000070) fica como está | P0 | CA11 |
| RNF02 | Acessibilidade: seletor de transporte como grupo de botões de rádio nativos com `<fieldset>`/`<legend>`; área de toque ≥ 44 × 44 px; foco visível; feedback de cópia em `aria-live="polite"` | P0 | CA05, CA07 |
| RNF03 | Segurança: links externos com `target="_blank" rel="noopener noreferrer"`; parâmetros montados com `URLSearchParams` (sem concatenar texto); nenhuma mudança na CSP | P0 | CA01 |
| RNF04 | Nenhum dado do visitante (localização, origem) é lido pelo site nem enviado ao GA4. A origem fica a cargo do próprio Google Maps | P0 | CA12 |

### Dependências técnicas

- `index.html` (seção `#chegar`), `css/home.css` (bloco "COMO CHEGAR"), `js/analytics.js`.
- Novo módulo ES `js/utils/como-chegar.js`, carregado como `type="module"` (mesmo padrão de `js/utils/alergenicos.js`).
- Google Maps URLs API (pública, sem chave): `https://developers.google.com/maps/documentation/urls/get-started`.

### Recursos necessários

- `place_id` (formato `ChIJ…`) da ficha "Cafeteria do Teatro" no Google, que pode ser obtido no Place ID Finder do Google. Opcional (ver D01).

## Critérios de Aceitação / Entregas

- [x] **CA01:** Dado a home carregada, quando inspeciono o botão de rota, então o `href` começa com `https://www.google.com/maps/dir/?api=1`, tem `destination` com "Cafeteria do Teatro" e "Rua Avelino Tallini, 171", não tem `origin`, e o link tem `target="_blank"` e `rel="noopener noreferrer"`.
- [x] **CA02:** Dado que toco em "Traçar rota no Google Maps", quando o Maps abre, então a rota parte da minha localização atual até a cafeteria, sem precisar tocar em "Rotas". (Verificado no navegador desktop: Maps abriu com partida "Seu local" e destino na ficha "Cafeteria do Teatro". No app do celular, conferir após o deploy.)
- [x] **CA03:** Dado um `placeId` preenchido na configuração, quando a URL é montada, então ela inclui `destination_place_id=<placeId>`. Com `placeId` vazio/nulo, o parâmetro não aparece (caso-limite).
- [x] **CA04:** Dado o JavaScript desativado ou com falha, quando toco no botão de rota, então o `href` estático do HTML já abre a rota (sem `travelmode`).
- [x] **CA05:** Dado o seletor de transporte, quando escolho "A pé", então o `href` do botão passa a ter `travelmode=walking`. O mesmo vale para "De carro" (`driving`) e "Ônibus" (`transit`).
- [x] **CA06:** Dado um modo inválido (ex.: `"teletransporte"`) passado à função de montagem, quando a URL é gerada, então `travelmode` fica de fora em vez de ir um valor inválido (caso negativo).
- [x] **CA07:** Dado um navegador com Clipboard API, quando toco em "Copiar endereço", então o texto "Cafeteria do Teatro — Teatro da Univates, Rua Avelino Tallini, 171 — Universitário, Lajeado - RS, 95914-014" vai para a área de transferência e a região `aria-live` mostra "Endereço copiado!".
- [x] **CA08:** Dado que a Clipboard API não existe ou rejeita a escrita, quando toco em "Copiar endereço", então aparece "Não foi possível copiar. Selecione o endereço acima." e nenhum erro sem tratamento chega ao console (cenário de erro).
- [x] **CA09:** Dado o GA4 ativo, quando toco no botão de rota depois de escolher "Ônibus", então chega `click_google_maps` com `button_id: "chegar-maps-btn"` e `travel_mode: "transit"`. Sem escolha, `travel_mode: "default"`.
- [x] **CA10:** Dado o GA4 ativo, quando copio o endereço, então chega `copy_address` com `success: true` (ou `false` na falha).
- [x] **CA11:** Dado que a página acabou de carregar, quando olho as requisições, então nenhuma foi para `google.com/maps` antes de uma interação. O botão "Ver mapa interativo" continua carregando o iframe sob demanda.
- [x] **CA12:** Dado qualquer interação com a seção, quando os eventos são enviados, então nenhum traz coordenadas ou endereço do visitante, e o site não chama `navigator.geolocation` (caso negativo).

## O que a atividade não inclui

- Calcular rota ou tempo de viagem dentro do site: motivo: exige a API paga do Maps e duplica o que o app já faz.
- Pedir a localização do visitante no navegador: motivo: desnecessário (o Maps já usa a localização do aparelho) e cria um pedido de permissão sem ganho.
- Botões de Waze / Apple Maps / Uber: motivo: a demanda é a integração com o Google Maps. O "Copiar endereço" cobre os outros apps por enquanto.
- Mudar os links "Como chegar" da navbar, do rodapé, do hero (`#hero-cta-chegar`) e do cardápio (`#cardapio-cta-chegar`): motivo: eles continuam levando à seção `#chegar`, onde a pessoa vê o endereço e escolhe o transporte.
- Endereço editável pelo admin: motivo: o endereço é fixo e já está repetido no JSON-LD. Fica como P2.

### Considerado para o futuro (P2)

- Botões "Abrir no Waze" e "Pedir um carro" (deep links) usando a mesma constante de local.
- Endereço/`place_id` vindos das configurações do admin, com a constante como valor padrão.
- Dica de acesso no campus (portão, estacionamento) junto à rota.

## Dúvidas em aberto

| # | Dúvida | Responsável (PO/dev/design) | Bloqueante? | Resposta |
|---|--------|-----------------------------|-------------|----------|
| D01 | Qual o `place_id` (`ChIJ…`) da ficha "Cafeteria do Teatro"? | PO | Não | Pendente. Até lá, o destino vai por nome + endereço, que o Maps resolve para a ficha. Basta preencher `placeId` em `LOCAL_CAFETERIA` |
| D02 | "Ônibus" atende ao público (há linhas que passam na Univates)? | PO | Não | Mantido. O Maps mostra o transporte público disponível |

## Sugestões de casos de teste

| # | Cenário | Tipo | Cobre | Passos | Resultado esperado |
|---|---------|------|-------|--------|--------------------|
| CT01 | URL de rota padrão | unit | CA01 | `montarUrlRota()` | `api=1`, destino correto, sem `origin`/`travelmode` |
| CT02 | `place_id` presente/ausente | unit | CA03 | `montarUrlRota({ local: { …, placeId } })` | Parâmetro presente só quando preenchido |
| CT03 | Modos válidos e inválido | unit | CA05, CA06 | `montarUrlRota({ modo })` para os 3 modos + inválido | `travelmode` correto; ausente no inválido |
| CT04 | `href` estático do HTML | integração (harness) | CA01, CA04 | Carregar `index.html` sem scripts | `href` igual a `montarUrlRota()` |
| CT05 | Troca de modo atualiza o link | integração (harness) | CA05 | Iniciar módulo, marcar rádio "A pé" | `href` com `travelmode=walking` |
| CT06 | Copiar com sucesso | integração (harness) | CA07, CA10 | Clipboard mock resolvido, clicar em copiar | Texto copiado, aviso, `copy_address` com `success: true` |
| CT07 | Copiar sem Clipboard / com falha | integração (harness) | CA08, CA10 | Clipboard ausente e rejeitado | Aviso de falha, `success: false`, sem exceção |
| CT08 | GA4 na rota | integração (harness) | CA09 | `analytics.js` + módulo, escolher "Ônibus", clicar | `click_google_maps` com `travel_mode: "transit"` |
| CT09 | Sem rede nem geolocalização | integração (harness) | CA11, CA12 | Carregar a página com spies em `fetch` e `geolocation` | Nenhuma chamada a `google.com/maps`; `geolocation` não chamado |
| CT10 | Abrir rota no celular | manual | CA02 | Android/iOS: tocar no botão | App do Maps abre já em modo rota |

## URL Complementar

- Documentação técnica: https://developers.google.com/maps/documentation/urls/get-started
- Discussões relacionadas: CAF-000021 (mapa não carrega), CAF-000047 (botões do hero), CAF-000070 (fachada do Maps)
- Requisitos originais: pedido do PO em 2026-12-13: "melhorar o botão de como chegar integrado ao Google Maps"
