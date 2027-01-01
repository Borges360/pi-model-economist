# Branches no workspace (painel de controle)

O workspace descreve e registra os outros projetos. A sessão do agente costuma
abrir aqui mesmo quando o trabalho é em `../IDS`, `../pi-*` ou `../jenkies`. Por
isso a pergunta certa não é "em que branch o workspace está?", e sim "**qual
repositório este arquivo pertence?**".

## Decisão

1. O arquivo está fora do workspace (`../<projeto>/...`)?
   → gitflow **daquele** repositório: `feature/<slug>` a partir do `develop` dele
   (FORK: `gitflow-upstream`). O workspace não ganha branch.
2. Só `tarefas/**` ou `docs/**` do workspace?
   → **registro**: `harness gitflow registro` e commit `docs(tarefas): ...`.
3. Qualquer outro arquivo do workspace?
   → **mudança do harness**: `feature/<slug>` a partir de `develop`
   (`harness gitflow ensure --name <slug>` ou `git switch -c feature/<slug> develop`).

## Registro em lote

- Uma branch `feature/registro-<AAAA-MM-DD>` aberta por vez; ela é reaproveitada
  por todas as tarefas até ser integrada em `develop`. Um PR por lote.
- `harness gitflow registro`: se já estiver nela, nada; se existir uma aberta
  (não contida em `develop`), `git switch` para ela; senão cria de `develop`. A
  árvore suja viaja junto; conflito aborta sem descartar nada. Recusa se houver
  arquivo fora de `tarefas/`/`docs/` — separe numa feature primeiro.
- Escreva o registro **no fim** da tarefa do outro projeto, não no começo.
- Registro de uma mudança do harness pode ir na própria feature dessa mudança.

## Automação

| Gatilho | Comportamento |
| --- | --- |
| `hooks/pre-commit` em `main`/`develop`, stage só de registro | cria `feature/registro-<data>` no commit atual |
| `hooks/pre-commit` em `main`/`develop`, stage com harness | cria `feature/auto-<data>` (renomeie: `git branch -m feature/<slug>`) |
| `hooks/pre-commit` em `feature/registro-*` com harness | aviso; prefira `feature/<slug>` |
| `HARNESS_GITFLOW_AUTO=0` | desliga a automação (não use para contornar o fluxo) |

O hook não troca para uma branch existente durante o commit (o Git já leu o
HEAD); por isso reaproveitar a branch de registro é papel de `harness gitflow
registro`, chamado antes do commit.

## Exemplos

- "Corrigir menu do pi-autoskills": branch em `../pi-autoskills`. Ao terminar,
  `harness gitflow registro`, atualizar `tarefas/README.md`, commit
  `docs(tarefas): ...`. Nenhuma `feature/` nova no workspace.
- "Ajustar `packages/core/git.mjs`": `feature/<slug>` a partir de `develop`; o
  registro dessa mudança pode ir junto.
- Sessão parada numa feature do workspace já integrada (`git branch --merged
  develop` a lista): `git switch develop && git pull --ff-only` antes de seguir.

Publicar (push/PR) continua exigindo pedido explícito.
