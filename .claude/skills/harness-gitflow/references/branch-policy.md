# Política de branches

## Nomes

- `feature/<slug>` — slug em minúsculas, `-` como separador (`codex/` é prefixo adicional).
- `release/<semver>` — ex.: `release/1.4.0`.
- `hotfix/<slug>`.
- `ajuste/<slug>` — correção de uma release em homologação.
- `retorno/vX.Y.Z` — criada pela automação a partir da tag; `retorno/vX.Y.Z-em-A.B.C` leva um hotfix à release aberta.

Normalização aplicada pelo harness: espaços viram `-`, caracteres fora de
`[A-Za-z0-9._/-]` viram `-`, hífens repetidos colapsam, bordas são removidas.
Nomes com `..` ou terminando em `.lock` são rejeitados.

## Bases e integração

| Tipo | Base | Integração |
| --- | --- | --- |
| feature | develop | PR → develop |
| release | main (vazia; recebe `develop` por PR) | PR → main |
| ajuste | release aberta | PR → release |
| retorno | tag na main | PR → develop (ou → release aberta, depois de um hotfix) |
| hotfix | main | PR → main e retorno a develop |

O workflow `gitflow.yml` (templates/workflows) recusa PR fora dessa tabela,
commits fora de Conventional Commits e qualquer workflow com deploy, aplicação de
infraestrutura, publicação de pacote ou credencial de deploy.

Esse workflow só existe em projeto com `gitflow.actions: checks`. No padrão, a mensagem de commit e os segredos são conferidos pelos hooks locais
`commit-msg` e `pre-commit`, e o deploy em workflow, pelo Jenkins antes do build.

## FORK (`gitflow-upstream`)

`main` = espelho do `upstream` (sem commit próprio; `harness gitflow audit` mede
`mainOwnCommits`). `develop` nasce de `main`; trabalho próprio em `feature/`. A
publicação vai só para `publishRemote` do usuário; se ele não existir (ou for o
upstream), nada é publicado.

## Proteção remota

`main` e `develop`: PR obrigatório, sem force-push e sem exclusão; `enforce_admins`
falso preserva o break-glass humano. `release/*`: sem push forçado. Exigir PR ali
barraria o commit de versão da automação, que não pode ser exceção da regra em
repositório pessoal; em repositório privado do GitHub o plano não oferece proteção
e a trava é o Jenkins (`pipelines/lib/conferir-ref.sh`). Reversão GitHub: `gh api -X DELETE
repos/<owner>/<repo>/branches/<branch>/protection`. Gitea: regra por branch com
push direto desligado e merge só pela conta humana; prova por regra-sonda.

## Publicação

`apply --push` publica apenas `develop` ausente e `feature/gitflow-workflows`.
Tag e release são criadas só pela automação, na `main`, depois do merge humano; merge e
push em `main` continuam exigindo pedido explícito.
