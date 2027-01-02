# Changelog

## Unreleased

### Mudanças técnicas

- Cópia do adaptador de terminal atualizada para a 3.1.0; o código usado é o mesmo, com o número novo.

## 2.2.0 — 2027-01-01

### Mudanças de negócio
- A escolha do modelo passa a considerar só o que a pessoa escreveu. Textos trazidos por outras extensões, saídas de comandos e resumos da conversa não tornam mais um pedido simples em tarefa crítica.
- O modelo permanece o mesmo durante um pedido. Entre pedidos, só muda por trabalho mais difícil, ganho claro ou modelo indisponível.
- Provedor sem crédito, servidor local fora do ar e modelo inexistente saem da escolha por um tempo, em todas as sessões, e voltam sozinhos, após uma resposta ou com `/economist providers reset`.
- A política equilibrada pesa o valor do acerto conforme a dificuldade, o custo e a espera; o modelo mais caro fica para o trabalho que o justifica.
- Modelos servidos no próprio computador entram na escolha com custo zero.
- Pedidos que as regras não resolvem passam a ser classificados pelo modelo pago mais barato do conjunto, dentro do teto de custo por decisão.
- Conversas a partir de 180 mil tokens geram aviso de custo, pergunta ou compactação, conforme a configuração, inclusive com modelo escolhido à mão.
- As configurações podem valer para todos os projetos.
- Lançar versão passa a ter aprovação: um pedido de integração leva a `develop` para a release antes de a versão existir, e a versão publicada sai sempre da `main`.

### Mudanças de experiência
- O rodapé mostra por que o modelo foi escolhido, e toda troca de modelo entre pedidos é avisada com o motivo.
- O painel abre com poucas opções do dia a dia; as demais ficam em "Configurações avançadas", e as de aprendizado só aparecem quando há dados para usá-las.
- "Controle" agora se chama "Quando a conversa fica longa", com opções que dizem o que fazem: compactar sozinho, perguntar antes ou só avisar.
- Imagens já respondidas e falhas antigas não encarecem mais os pedidos seguintes, e imagens grandes não causam mais o erro de conversa sem espaço.
- O rodapé segue o idioma do projeto, em vez de aparecer sempre em português.

### Mudanças técnicas
- `objectives.balanced.successTie` deixa de ter efeito e é ignorado; entra `objectives.difficultyValue`. O prior de sucesso cai quando o esforço está abaixo do esperado para a dificuldade.
- `thinkingLevelMap.off: null` é respeitado: `off` não é mais oferecido a modelos que sempre raciocinam.
- Famílias Claude têm tier inicial fixo; os demais modelos seguem ordenados por preço.
- O painel grava só o que mudou, com `configVersion: 2`; arquivo no formato antigo continua sendo regravado inteiro.
- `peerDependencies` aceita o Pi até a série 1.12, verificada com o carregador e o painel do Pi 1.12.0.
- Testes de regressão com texto sintético para cada problema relatado (`test/routing-trust.test.mjs`).
- Configuração do Cursor e do Codex removida; o repositório atende só o Claude Code e o Pi.
- A automação do GitHub ficou só com a abertura de pedidos de integração e o versionamento; segredos continuam verificados no Actions, por o repositório ser público.
- Automação de versão no GitHub Actions passa ao fluxo com aprovação, com fechamento automático do changelog e branches `ajuste/` e `retorno/`.

## 2.1.0 — 2026-12-24

### Themes

- On load, the extension copies the terminal adapter's color themes to `<agent-dir>/themes/` and lists them in the running session, so they appear in `/settings` without a separate install. It never selects a theme or overwrites an edited one; `PI_DESIGN_THEMES=off` skips the copy.

### Terminal adapter

- The vendored adapter moves to `@inteiro/terminal` 2.0.1. Only the bundled color themes change: softer surfaces and text.
- The vendored adapter moves to `@inteiro/terminal` 2.0.0-rc.1 (`6a1bd7d`). The focused row gets the host selection background (`selectedBg`) across the width; Save is painted as a real effect (`bashMode`, bold) and the other buttons as choices (`accent`); the empty search line no longer appears above the list and only shows while a filter is active.

### Open source

- Added `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue and pull request templates, and `SECURITY.md` with private vulnerability reporting.
- README reorganized with the same sections in English and Brazilian Portuguese.
- The project is now licensed under MIT (`LICENSE`); `package.json` declares `license`, `repository`, `bugs` and `homepage`.

- `/economist` opens a settings panel built on a vendored copy of a terminal panel adapter (`vendor/inteiro-terminal/`, plain ESM, `"patches": []`, provenance and licence in `vendor/THIRD_PARTY_NOTICES.md`, integrity checked by `test/vendor.test.mjs` without the source checkout). It paints only with the Pi host theme.
- Every setting is a row with its current value: language, routing, priority preset, control, context, retrieval budget, the three privacy policies, cadence, assessment, policy, effort, ceiling, fixed effort, pool source, rollout, algorithm, learning and delegation. Choosing a preset shows its consequences in the draft before Ctrl+S; an explicit edit after it wins.
- Keys follow the Pi extension standard: ↑/↓ and Enter use the host bindings, Ctrl+S saves and keeps the panel open, Esc leaves a list without applying it, Esc on a draft warns and the second Esc discards, Esc during a save cancels it: an Esc that lands before the write (also while the model switch is still pending) writes nothing and restores the previous model; only when the outcome stays unconfirmed does Ctrl+S check storage before saving again.
- Candidate pool, session economics, last decision, simulation and the command reference are rows that open their own screen and return to the panel. The pool and the simulation ask for a saved draft first; the read-only screens keep the draft.
- The read-only screens (session economics, last decision, simulation result, command reference) are plain text that wraps whole words under their own indentation at any width and scrolls with ↑/↓ and PgUp/PgDn; they offer only Esc, without list, table or log actions. The command reference shows each command with its description below it, taken from the translation catalogs for every action and flag.
- English by default with a Portuguese (Brazil) selector that previews every panel text, including keys, hints and errors, the scope line and the read-only screens; the text fallback without a TUI follows the same language instead of being fixed in Portuguese.
- An untrusted project shows the language row as locked; global locks show as `[locked: global policy]` on their rows instead of hiding them.
- Enabling routing with an empty pool states in the panel which models Ctrl+S will add; the separate confirmation dialog inside the save is gone.
- Tests drive the real panel by key bytes with the pi-tui 1.6.0 keybindings (new devDependency `@earendil-works/pi-tui@1.6.0`); `npm run test:host` loads an isolated copy without `node_modules/pi-tui` through the installed Pi loader and renders every screen at 40/80/120 columns.

### Mudanças técnicas
- O GitHub Actions passou a rodar só verificações curtas; testes e build ficam no Jenkins.
- Merges com texto livre e reversões não travam mais o versionamento automático.

## 2.0.1 — 2026-11-27

### Mudanças técnicas
- Abertura automática de pedidos de integração e versionamento por Conventional Commits; sem mudança no uso da extensão.

## 2.0.0 — 2026-11-18

- Distinguish cache-hit call frequency from cached-token fraction, expose missing usage coverage, and deduplicate replayed tool-output accounting.
- Require complete experimental pairs and all six measured arms for Adaptive acceptance; reject invalid measurement domains and partial latency/calibration coverage. Version the stricter gate so old reports need reevaluation.
- Add hierarchical Context Planner and Economics Observer around the existing model/effort ranker; preserve quality and safety gates.
- Add provider/host cache usage ledger, structural prefix invalidation, deterministic tool ordering, provider metadata adapters, and unified input/cache cost accounting. Unknown measurements remain unknown.
- Externalize large tool outputs into bounded private artifacts with lexical/symbol/reference retrieval, optional local vector features, built-in economic VOI, token budgets, atomic retention and integrity checks.
- Add incremental structured checkpoints and adaptive compaction timing, with verbatim human invariants, recoverable evidence, fidelity validation and host fallback.
- Add cache-aware switching hysteresis, deterministic cascades, contextual bandit shadow recommendations, calibrated activation gates, six-arm paired bootstrap ablations and off-policy evaluation.
- Ship opt-in real Pi Agent workers with separate contexts/cache identities, enforced file permissions, parse-only verifiers, cancellation, token/cost/turn budgets and lead review. Enforcing adapters remain replaceable; the existing subagent advice tool remains non-dispatching.
- Add Economy, Balanced, Quality, Adaptive and Custom presets, progressive dashboard controls, economics metrics, capability diagnostics, rollout canaries and rollback.
- Map legacy policies to corresponding presets (Latency to Custom), preserving independent settings and advisory/observe control without writes; add migration diff/write and compatible optimizer aliases with global locks.
- Account for classifier, retrieval, compaction and worker costs without counting request input twice; persist task/session/project budgets and isolate late results by project.
- Run bounded six-arm and off-policy evaluation in cancellable threads, requiring measured provenance and every applicable MVP/Beta/GA acceptance gate before adaptive activation.
- Require Node >=22.19 and Pi 1.5.x or 1.6.x (loader/TUI/native-worker validation on 1.5.2 and 1.6.0).
- Local tests do not establish production savings, successful provider integration or GA eligibility on real workloads. Adaptive and active bandits require paired measured evidence.

## 0.4.0

Resumo da release (2026-11-04):

- Add model cadence by session, prompt, and subagent.
- Improve routing by selecting effort alongside the model, respecting `/scoped-models`, and opening the configuration panel.
- Fix `/economist` to open the configuration menu using the correct package host export.
- Add proactive handoff suggestions guidance to agent instructions.

A unidade de ranking passa a ser a ação `(modelo, esforço)`. `route()`, `assess()`, os filtros de capacidade, o fallback do classificador, o orçamento, o circuito, a fase fast, os gates verificados e o log `model-routes` continuam; o ranking e as políticas foram para `decision.mjs`.

### Fase 1 — políticas e retry

- Quatro políticas com quantidades separadas: `predictedCostUsd` (só dinheiro), latência p50/p95 e `pSuccess`.
- `objectives.latencyValueUsdPerSecond` (0,01) substitui `latencyWeight`. `estimatedTotalCostUsd` passa a ser só dinheiro.
- Piso de qualidade por dificuldade (0,45 / 0,55 / 0,70 / 0,80 / 0,88) e `qualityFloorOverride` em `decide()` e `simulate --floor`.
- `balanced` usa q*, `successTie` 0,02, `softBudgetUsd` e `targetLatencyMs`. Relaxamento: latência, depois orçamento suave; piso e segurança nunca relaxam. Log `policyResult`.
- `jev` e `small-llm` classificam todo pedido elegível; `hybrid` e `learned` só via `shouldClassify`.
- `validateFeasibility` antes de reaproveitar qualquer par; em `manual`/`off`, par inviável gera erro com o comando de conserto.
- Retry por causa: rede, servidor (`provider-fallback`), contexto (`model.context_overflow`, sugestão de `/compact`), capacidade, política e escada de qualidade.

### Fase 2 — ações, estado e privacidade

- `auto` enumera uma ação por nível suportado; `follow`, `fixed` e ás de escopo geram uma.
- `pSuccess` de partida por tier (0,62 / 0,74 / 0,84 / 0,88 / 0,91, teto 0,97). `pSafe` nulo abaixo de 20 amostras (guardrail de raciocínio) e ≥ `safetyThreshold` 0,90 acima.
- `RoutingFeatures` multi-rótulo, chave de família `${kind}|risk:${impact}|tools:..|image:..`, perfil de raciocínio por modelo.
- `buildRoutingState` e checkpoints `plan`, `tool_failure`, `before_edit`, `test_rejected`, `recovery`.
- `dataPolicy` para classificador, executor e telemetria; `redact()` cobre e-mail e telefone; `scrubEntropy()`.
- Jev e small-LLM recebem `intents`, `riskImpact` e `reversibility`.
- Envelope de subagente (`degraded-subagent-context` quando ausente).
- Texto normalizado; risco determinístico, semântico, de contexto e de legenda.
- Imagem: `image-uninspected` sem descritor; legenda (`caption`) com descritor injetado.
- Fast path por `pSuccess` + margem 0,05; `fast-path-not-worth-classifier`.

### Fase 3 — aprendizado verificado

- Beta (α 1, β 3, meia-vida 30 dias) só com fontes verificadas: gate, test, typecheck, exit_code, ci, file_diff e judge confiável. Esforços dominados marcados.
- `expectedRetries`; custo de recuperação pela próxima ação da escada (`recoverySource`).
- Preço de cache, TTFT e raciocínio com `reasoning-price-shared`, `cache-unpriced`, `ttft-unpriced`. Sem preço publicado, o termo é zero.
- Distribuição de tokens e `requiredWindow` (crescimento de ferramenta 2048, margem 512); `token-estimate-fallback`.
- Valor da informação (`minUtilityMargin` 0,05, `materialCostGap` 0,25), campos do classificador e ROI no log.
- Bins de calibração e ECE; `applyCalibration` desligado por padrão; `minCalibratedProbability` 0,6.

### Fase 4 — mistura e exploração

- Mistura ponderada: Beta próprio, pool por intenção (0,5), prior do tier (α+β), vizinhos do embedder (0,25, cosseno ≥ 0,85).
- Preferência Bradley-Terry (`learned.preference`, ≥ 20 pares).
- `learned.deployment` `shadow`/`active`, kappa 0,15, exploração uma vez por família por sessão, prêmio ≤ 10%. A regra "a cada 20 linhas" saiu.

### Fase 5 — benchmark e explain

- `benchmark --dataset` com matriz JSONL (até 1000 linhas): oráculo por política, regret, estratos, métricas, `--holdout-before`. Nunca chama modelo.
- `/economist explain` mostra pSuccess, pSafe, p50, p95, custo, cache, `finalOutcome`, ROI e calibração.

### Removido

`latencyWeight`, `cacheSwitchPenalty`, `minHistorySamples`, `explorationEvery`, `fastPath.eligibleDifficulties`, `fastPath.prohibitOnRisks`, `thinking.riskFloor`, `thinking.riskOverridesSelection` e `rank()`. Configurações com essas chaves continuam carregando; as chaves são ignoradas.

### Comportamento visível

- Sem histórico, `auto` tende ao menor esforço que atende o piso; risco duro sem amostras exige um nível que pensa.
- O pino de sessão cai com risco duro novo ou checkpoint.
- `503`, `429` e `overload` são `server`, não `network`.
