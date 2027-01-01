# Procedimento: release

A automação cria branch, versão, changelog e tag. O agente prepara o conteúdo e confere; quem aprova é o titular.

1. `harness gitflow audit --target <id>`: `develop` contém `main`. Se não, integre antes o PR `retorno/vX.Y.Z`.
2. Confira o changelog: o que será lançado está em "Não lançado", nos três grupos. A automação não inventa texto.
3. Localize o PR `develop → release/X.Y.Z`. Ele pode ficar aberto juntando mudanças; a versão é recalculada a cada merge.
4. Depois de aprovado, a release recebe o commit `chore(release): X.Y.Z` e o PR para `main` abre sozinho.
5. Valide `release/X.Y.Z` na homologação (no homelab, se o projeto não tem). Correção: `harness gitflow ensure --type ajuste --name <slug>`, PR para a release.
6. Aprovado o PR para `main`, a automação cria a tag `vX.Y.Z`, a release e o PR de retorno. Produção é outro pedido, com a tag.

Para abandonar uma release, o titular fecha o PR para `main` e apaga a branch.

Falha "conteúdo difere do homologado": nenhuma tag foi criada porque a `main` recebeu algo fora da release.
Não crie a tag à mão; leve a diferença ao titular.

## Critério de aceite

Conteúdo da tag igual ao da release validada, changelog com a versão fechada, retorno aberto e nenhum
merge, tag ou push em `main` feito pelo agente.
