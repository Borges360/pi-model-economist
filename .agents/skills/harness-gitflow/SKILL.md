---
name: "harness-gitflow"
description: "Aplicar o gitflow padronizado do harness: abrir feature/release/hotfix a partir da base correta, verificar pré-condições e finalizar branches localmente sem publicar. Use quando o usuário pedir para criar branch, iniciar tarefa versionada, preparar release, corrigir produção, revisar conformidade de branches, ou quando qualquer trabalho for alterar conteúdo versionado de um repositório. Também decide em qual repositório abrir a branch (workspace × projeto) e como registrar tarefas/ e docs/ em lote."
---
<!-- harness-managed -->
# Gitflow padronizado

Git Flow é o modelo de TODOS os projetos do inventário (decisão fechada; não
substituir por porte, stack ou ciclo de release): `main` (estável/produção),
`develop` (integração), `feature/`, `release/`, `ajuste/`, `retorno/` e `hotfix/`. Configuração em
`config/defaults.yaml` (`gitflow`) com override por projeto em `harness.yaml`.

- FORK: `strategy: gitflow-upstream`. `main` acompanha o remote `upstream` sem
  commit próprio; o trabalho do usuário entra por `develop`/`feature/`. PR só no
  fork do usuário (`publishRemote`), nunca no upstream de terceiros. O valor
  histórico `strategy: upstream` é lido como `gitflow-upstream`.
- `estudo` está no universo do Git Flow, embora fora da padronização de arquivos.
- `codex/` é prefixo adicional de feature (`featurePrefixes`); não substitui as famílias.
- Diagnóstico local não comprova proteção remota nem checks obrigatórios.

## Qual repositório ganha branch

A branch nasce no repositório **dono do arquivo alterado**, não no diretório onde
a sessão começou. Trabalho em `../<projeto>` usa o gitflow desse projeto e não
abre branch no workspace. No workspace: só `tarefas/`/`docs/` é registro
(`harness gitflow registro`, uma `feature/registro-<data>` por lote); o resto é
mudança do harness (`feature/<slug>` de `develop`). Detalhe em
`references/workspace.md`.

## Ciclo

- Implementação: `feature/<nome>` a partir de `develop`, PR para `develop`.
- Versão (`releaseFlow: aprovado`, padrão), sempre pela automação `gitflow-release`:
  1. merge em `develop` com `feat`, `fix`, `perf` ou quebra cria `release/X.Y.Z` **igual à `main`** e abre o PR `develop → release/X.Y.Z`;
  2. aprovar esse PR é a decisão de lançar: a automação grava a versão, fecha o changelog e abre o PR `release → main`;
  3. o titular valida a release e aprova; a automação cria a tag `vX.Y.Z` na `main`, a release e o PR `retorno/vX.Y.Z → develop`.
- Correção em homologação: `ajuste/<nome>` a partir da release, PR para ela. Só correção.
- Correção de produção: `hotfix/<nome>` a partir de `main`, PR para `main` e retorno a `develop`; com release aprovada, a automação também leva o hotfix a ela.
- Uma release por vez. `develop` precisa conter `main`: com retorno pendente, a próxima release não abre.
- PR de release, ajuste e retorno entra com merge commit. Não apague `develop` depois do PR que a leva à release.
- `releaseFlow: direto` é o fluxo anterior (release já nasce com a `develop`); serve para voltar atrás.

## Comandos

- `harness gitflow audit [--target id]` — bases, ancestralidade, hook, upstream do FORK.
- `harness gitflow ensure [--name <slug>]` — no workspace, sai de `main`/`develop` para `feature/`.
  `--type release` nasce da `main`; `--type ajuste`, da release aberta.
- `harness gitflow registro` — no workspace, leva `tarefas/`/`docs/` para a
  `feature/registro-*` aberta ou cria uma de `develop`; recusa mistura com harness.
- `harness gitflow apply [--target ids] [--write] [--push]` — cria `develop` a
  partir de `main` (`git branch`, sem trocar checkout), instala o hook local
  (encadeia hook existente em `pre-commit.harness-chained`) e grava
  `feature/gitflow-workflows` por plumbing (índice temporário; árvore e índice do
  usuário intocados). `--push` publica `develop` só se ausente (= `main` remota) e a
  branch de workflows, sem force e nunca em `main`. Hook `pre-push` do produto é respeitado.
- `harness gitflow protect|pr|checks [--write]` — proteção de `main`/`develop`
  (PR obrigatório, sem force-push/exclusão, `enforce_admins=false`) e de `release/*`
  (sem push forçado, só depois de o projeto migrar para `aprovado`), PR rascunho
  para `develop` e checks do PR, pelo `gh` autenticado do usuário. Sem `gh`, o
  resultado é o pacote de comandos e reversão; Gitea fica para o operador.

## Guardas inegociáveis

- `startBranch` recusa árvore suja; `ensureWorkingBranch`/hook levam a árvore para a branch nova.
- Finalizar faz merge `--no-ff` local e pede confirmação. Não rode sem pedido.
- Nunca push forçado, rebase de histórico publicado, tag, exclusão remota ou merge
  em `main` sem pedido explícito. Não use `--no-verify` para contornar hook.
- Hook local não comprova bloqueio de push remoto: proteção no host tem prova própria.

Leia `references/branch-policy.md` (nomes, bases, proteção), `references/workspace.md`
(registro × harness × outro projeto) e `procedures/release.md`.
