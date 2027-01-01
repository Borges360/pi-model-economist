// harness:managed release v1 — workspace/packages/core/gitflow-approved.mjs (não editar no produto)
// gitflow-approved.mjs — fluxo de release com aprovação antes de gerar a versão (`releaseFlow: aprovado`):
//   develop      → cria release/<versão> igual à main e abre o PR develop → release/<versão> (PR 2);
//   release/**   → depois do PR 2: grava a versão, fecha o changelog e abre o PR para main (PR 3);
//   ajuste/**    → PR para a release em homologação;
//   hotfix/**    → versão patch, changelog e PR para main;
//   main         → confere o conteúdo, cria tag e release e abre o retorno (retorno/v<versão> → develop).
// Chamado por gitflow-release.mjs, que traz os utilitários comuns em `ctx`. Nunca aprova nem integra PR.
// Especificação: workspace/docs/2027-01-01-FLUXO_DE_RELEASE/especificacao.md (R1 a R18).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { closeChangelogFile, findChangelog, mergeChangelog, renameVersion } from "./changelog.mjs";
import { applyVersion, bumpVersion, planVersion, releaseCommitVersion } from "./version.mjs";

const RELEASE = /^release\/(\d+\.\d+\.\d+)$/;
const MERGE_NOTE = "Integre com **merge commit** (não squash).";

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Data da versão no fuso do titular, AAAA-MM-DD. */
export const releaseDate = (now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(now);

export async function runApproved(ctx) {
  const { dir, ref, cfg, git, api, act, result, bot, marker, remote, isAncestor, tagExists, commitsIn, releaseNotes, topicTitle, ensurePr, approveChecks } = ctx;
  const main = remote(cfg.main);
  const develop = remote(cfg.develop);
  const today = ctx.today ?? releaseDate();
  const sha = (rev) => git("rev-parse", rev);
  const lastTag = (rev) => git.try("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*", rev);
  const lastVersion = () => lastTag(main)?.slice(1) ?? "0.0.0";
  const fail = (action, detail) => { act(action, detail); result.failed = detail.reason; };

  /** Branches remotas de uma família, atualizadas agora: [{ name, sha }]. */
  const branchesOf = (family) => {
    git("fetch", "--quiet", "--prune", "origin", `+refs/heads/${family}/*:refs/remotes/origin/${family}/*`);
    return git("for-each-ref", "--format=%(refname)%09%(objectname)", `refs/remotes/origin/${family}/`).split("\n").filter(Boolean)
      .map((line) => { const [name, tip] = line.split("\t"); return { name: name.slice("refs/remotes/origin/".length), sha: tip }; });
  };
  const push = (from, branch) => git("push", "--quiet", "origin", `${from}:refs/heads/${branch}`);
  /** Apaga só se a ponta ainda for a que foi lida: um merge feito no meio tempo preserva a branch. */
  const deleteBranch = (branch, tip) => {
    const ok = git.try("push", "--quiet", `--force-with-lease=refs/heads/${branch}:${tip}`, "origin", `:refs/heads/${branch}`) !== null;
    act(ok ? "release-branch-removida" : "release-branch-mantida", { branch });
    return ok;
  };
  const closePr = async (pr, by) => {
    try { await api.updatePull(pr.number, { state: "closed" }); } catch { /* apagar a base já fecha o PR no host */ }
    act("pr-substituido", { number: pr.number, head: pr.head.ref, base: pr.base.ref, by });
  };
  const isEntry = (pr) => pr.head?.ref === cfg.develop && RELEASE.test(pr.base?.ref ?? "");
  const isExit = (pr) => pr.base?.ref === cfg.main && RELEASE.test(pr.head?.ref ?? "");

  /**
   * Releases já aprovadas e ainda fora da main. Branch antiga que sobrou no remoto não conta: ou a main
   * já a contém, ou o número não passa da última versão. PR aberto para a main sempre conta.
   */
  const approvedReleases = (pulls) => branchesOf("release").flatMap(({ name, sha: tip }) => {
    const version = RELEASE.exec(name)?.[1];
    if (!version || isAncestor(tip, main)) return [];
    const pr = pulls.find((p) => isExit(p) && p.head.ref === name) ?? null;
    return pr || (!tagExists(`v${version}`) && compareVersions(version, lastVersion()) > 0) ? [{ name, sha: tip, version, pr }] : [];
  });

  /** Commit de versão e changelog fechado sobre o HEAD atual. Repetir não cria outro commit. */
  const writeVersion = (version, commits) => {
    const has = commits.some((c) => releaseCommitVersion(c.header) === version);
    const applied = applyVersion(dir, { ok: true, status: "release", version });
    const log = closeChangelogFile(dir, version, today);
    if (applied.written) { if (applied.synced) git("add", "--update"); else git("add", "--", applied.file); act("versao-gravada", { file: applied.file, from: applied.from, to: applied.to }); }
    if (log.changed) { git("add", "--", log.file); act("changelog-fechado", { file: log.file, version, items: log.items }); }
    if (!has || applied.written) git(...bot, "commit", "--quiet", "--allow-empty", "-m", `chore(release): ${version}`);
    else if (log.changed) git(...bot, "commit", "--quiet", "-m", `docs(changelog): itens da ${version}`);
    else return { changed: false, log };
    return { changed: true, log };
  };
  const changelogWarning = (log) => (log.items ? [] : ["", `> **Atenção:** ${log.file ? `\`${log.file}\` não tem item para esta versão` : "o projeto não tem changelog"}. Registre o que mudou antes de integrar.`]);

  /** Junta `target` ao HEAD resolvendo changelog e arquivos tocados só por commits de versão. */
  const mergeInto = (target, label) => {
    const base = git("merge-base", "HEAD", target);
    const file = findChangelog(dir);
    const at = (rev) => (file ? git.try("show", `${rev}:${file}`) : null);
    const [b, o, t] = [at(base), at("HEAD"), at(target)];
    const merged = o !== null && t !== null ? mergeChangelog(b, o, t) : undefined;
    git.try(...bot, "merge", "--quiet", "--no-ff", "--no-commit", target);
    if (git.try("rev-parse", "--verify", "--quiet", "MERGE_HEAD") === null) throw new Error(`não foi possível juntar ${label}`);
    if (typeof merged === "string") { writeFileSync(join(dir, file), merged, "utf8"); git("add", "--", file); }
    const onlyVersion = (rev, path) => git("log", "--no-merges", "--format=%s", `${base}..${rev}`, "--", path).split("\n").filter(Boolean).every((s) => releaseCommitVersion(s) !== null);
    const conflicts = () => (git.try("diff", "--name-only", "--diff-filter=U") ?? "").split("\n").filter(Boolean);
    for (const path of conflicts()) {
      if (onlyVersion("HEAD", path) && onlyVersion(target, path)) { git("checkout", "--quiet", "--theirs", "--", path); git("add", "--", path); }
    }
    const left = [...new Set([...conflicts(), ...(merged === null ? [file] : [])])];
    if (left.length) { git("merge", "--abort"); return { ok: false, left }; }
    git(...bot, "commit", "--quiet", "-m", `chore(gitflow): integra ${label}`);
    return { ok: true, left: [] };
  };

  /** Branch de retorno criada da main (no commit da tag) e atualizada com o destino quando preciso. */
  const syncReturn = (branch, target, label, { always = false } = {}) => {
    const start = sha(main);
    const tip = branchesOf("retorno").find((b) => b.name === branch)?.sha ?? null;
    git("checkout", "--quiet", "--force", "--detach", tip ?? start);
    if (tip && !isAncestor(start, "HEAD") && git.try("merge", "--quiet", "--ff-only", start) === null && !mergeInto(start, cfg.main).ok) return { conflicts: [cfg.main] };
    if (!tip) { push("HEAD", branch); act("retorno-criado", { branch }); }
    const file = findChangelog(dir);
    const base = git("merge-base", "HEAD", target);
    const needs = !isAncestor(target, "HEAD") && (always || (file && git.try("diff", "--quiet", base, target, "--", file) === null));
    const merge = needs ? mergeInto(target, label) : { ok: true, left: [] };
    if (!merge.ok) act("retorno-com-conflito", { branch, files: merge.left });
    if (sha("HEAD") !== (tip ?? start)) {
      // O token do Actions pode recusar um merge que traz mudança de workflow: fica a branch da tag.
      if (git.try("push", "--quiet", "origin", `HEAD:refs/heads/${branch}`) === null) { act("retorno-nao-atualizado", { branch }); return { conflicts: file ? [file] : [] }; }
      if (tip || needs) act("retorno-atualizado", { branch });
    }
    return { conflicts: merge.left };
  };
  const conflictNote = (branch, files) => (files.length ? ["", `> **Atenção:** resolva em \`${branch}\`, nunca com commit direto em \`${cfg.main}\`: ${files.map((f) => `\`${f}\``).join(", ")}.`] : []);

  const ensureReturn = async () => {
    if (isAncestor(main, develop)) return false;
    const pulls = await api.openPulls();
    const legacy = pulls.find((p) => p.base?.ref === cfg.develop && p.head?.ref === cfg.main);
    if (legacy) { act("pr-existente", { number: legacy.number, base: cfg.develop, head: cfg.main }); return true; }
    const version = lastVersion();
    const branch = `retorno/v${version}`;
    const { conflicts } = syncReturn(branch, develop, cfg.develop);
    // Retorno anterior que este já contém sai da fila.
    for (const old of branchesOf("retorno").filter((b) => b.name !== branch && /^retorno\/v\d+\.\d+\.\d+$/.test(b.name))) {
      if (git("rev-list", "--count", "--no-merges", old.sha, `^${remote(branch)}`, `^${develop}`) !== "0") continue;
      const pr = pulls.find((p) => p.base?.ref === cfg.develop && p.head?.ref === old.name);
      if (pr) await closePr(pr, branch);
      deleteBranch(old.name, old.sha);
    }
    await ensurePr(cfg.develop, branch, `chore(gitflow): retorno da v${version} para ${cfg.develop}`,
      [marker, `Retorno da **v${version}** para \`${cfg.develop}\`. ${MERGE_NOTE} Enquanto ele não entra, a próxima release não abre.`, ...conflictNote(branch, conflicts)].join("\n"), { refreshBody: true });
    return true;
  };

  const ensureExitPr = async (branch, version, log, pushed) => {
    const notes = releaseNotes(commitsIn(git, `${main}..HEAD`));
    const body = [marker, `Release **${version}** pronta para homologação. ${MERGE_NOTE}`, "",
      `Valide \`${branch}\` antes de aprovar. Correção entra por \`ajuste/<slug>\`, criada desta branch. Para abandonar, feche este PR e apague a branch.`,
      ...changelogWarning(log), "", notes, "", `Depois do merge, a automação cria a tag \`v${version}\`, a release e o PR de retorno para \`${cfg.develop}\`.`].join("\n");
    const pr = await ensurePr(cfg.main, branch, `chore(release): ${version}`, body, { refreshBody: true });
    if (pushed && !pr.created) await approveChecks(branch);
  };

  // --- develop: PR 2 ---------------------------------------------------------
  if (ref === cfg.develop) {
    for (const b of branchesOf("retorno")) if (isAncestor(b.sha, develop) && isAncestor(main, develop)) deleteBranch(b.name, b.sha);
    if (await ensureReturn()) { act("aguarda-retorno", { tag: `v${lastVersion()}` }); return result; }
    const pulls = await api.openPulls();
    const [active] = approvedReleases(pulls);
    if (active) {
      act("release-em-andamento", { branch: active.name, pr: active.pr?.number ?? null, note: active.pr ? "a develop fica para a próxima release" : "sem PR para main: apague a branch para abandonar a release" });
      return result;
    }
    const plan = planVersion(dir, { ref: sha(develop), baseline: cfg.baseline });
    if (!plan.ok) { act("sem-versao", { status: plan.status, reason: plan.reason, invalid: plan.invalid ?? [] }); return result; }
    if (plan.status !== "release") { act("sem-release", { status: plan.status, version: plan.version ?? plan.current }); return result; }
    const { version } = plan;
    if (tagExists(`v${version}`)) { fail("tag-em-outro-commit", { tag: `v${version}`, reason: `a tag v${version} já existe fora de ${cfg.develop}` }); return result; }
    const branch = `release/${version}`;
    const releases = branchesOf("release");
    for (const pr of pulls.filter((p) => isEntry(p) && p.base.ref !== branch)) {
      const old = releases.find((b) => b.name === pr.base.ref);
      if (old && !(isAncestor(old.sha, main) && deleteBranch(old.name, old.sha))) { act("release-em-andamento", { branch: old.name, note: "aprovada agora há pouco" }); return result; }
      await closePr(pr, branch);
    }
    const existing = releases.find((b) => b.name === branch);
    if (!existing) { push(sha(main), branch); act("release-branch-criada", { branch, sha: sha(main).slice(0, 12) }); }
    else if (existing.sha !== sha(main)) { push(sha(main), branch); act("release-branch-atualizada", { branch }); }
    const since = lastTag(develop) ?? cfg.baseline;
    await ensurePr(branch, cfg.develop, `chore(gitflow): lançar a ${version}`, [marker,
      `Aprovar este PR é a decisão de lançar a **${version}** (${plan.current} → ${version}, ${plan.bump}). ${MERGE_NOTE}`, "",
      `\`${branch}\` ainda é igual à \`${cfg.main}\`. O PR pode ficar aberto: cada merge em \`${cfg.develop}\` entra nele e a versão é recalculada. Não apague a branch \`${cfg.develop}\` depois do merge.`, "",
      releaseNotes(commitsIn(git, since ? `${since}..${develop}` : develop))].join("\n"), { refreshBody: true });
    return result;
  }

  // --- release: versão, changelog e PR 3 --------------------------------------
  if (ref.startsWith("release/")) {
    const version = RELEASE.exec(ref)?.[1];
    if (!version) { act("sem-acao", { ref }); return result; }
    const branch = branchesOf("release").find((b) => b.name === ref);
    if (!branch) { act("branch-removida", { ref }); return result; }
    if (isAncestor(branch.sha, main)) { act("release-vazia", { branch: ref }); return result; }
    if (tagExists(`v${version}`)) { fail("ja-publicada", { tag: `v${version}`, reason: `a v${version} já foi lançada; tag não se reutiliza` }); return result; }
    git("checkout", "--quiet", "--force", "--detach", branch.sha);
    const { changed, log } = writeVersion(version, commitsIn(git, `${main}..${branch.sha}`));
    if (changed) { push("HEAD", ref); act("release-preparada", { branch: ref, sha: sha("HEAD").slice(0, 12) }); }
    for (const b of branchesOf("retorno")) if (b.name.endsWith(`-em-${version}`) && isAncestor(b.sha, "HEAD")) deleteBranch(b.name, b.sha);
    await ensureExitPr(ref, version, log, changed);
    return result;
  }

  // --- ajuste: correção em homologação ----------------------------------------
  if (ref.startsWith("ajuste/")) {
    const [active] = approvedReleases(await api.openPulls());
    if (!active) { act("ajuste-sem-release", { ref }); return result; }
    const commits = commitsIn(git, `${active.sha}..HEAD`);
    if (!commits.length) { act("sem-commits", { base: active.name }); return result; }
    const feature = commits.some((c) => c.type === "feat" || c.breaking);
    if (feature) act("ajuste-com-funcionalidade", { ref });
    await ensurePr(active.name, ref, topicTitle(commits, ref), [marker, `\`${ref}\` → \`${active.name}\`, correção em homologação. ${MERGE_NOTE} Chega a \`${cfg.develop}\` pelo retorno.`,
      ...(feature ? ["", `> **Atenção:** há funcionalidade nova. Em homologação só entra correção; o restante fica em \`${cfg.develop}\`.`] : []), "", releaseNotes(commits)].join("\n"));
    return result;
  }

  // --- hotfix: patch sobre a última versão da main ------------------------------
  if (ref.startsWith("hotfix/")) {
    const commits = commitsIn(git, `${main}..HEAD`);
    if (!commits.length) { act("sem-commits", { base: cfg.main }); return result; }
    const invalid = commits.filter((c) => !c.valid);
    let title = `fix: ${ref.slice("hotfix/".length)}`;
    let changed = false; let log = { items: 1 };
    if (invalid.length) act("sem-versao", { status: "invalid-commits", invalid: invalid.map((c) => c.header) });
    else if (commits.some((c) => c.bump !== "none")) {
      const plan = planVersion(dir, { ref: main, baseline: cfg.baseline });
      let version = bumpVersion(lastTag(main)?.slice(1) ?? plan.current ?? "0.0.0", "patch");
      while (tagExists(`v${version}`)) version = bumpVersion(version, "patch");
      title = `chore(release): ${version}`;
      ({ changed, log } = writeVersion(version, commits));
      if (changed) push("HEAD", ref);
    } else act("sem-versao", { status: "no-release", reason: null });
    const pr = await ensurePr(cfg.main, ref, title, [marker, `\`${ref}\` → \`${cfg.main}\`. ${MERGE_NOTE} Depois do merge, a tag e o retorno para \`${cfg.develop}\` são automáticos.`,
      ...changelogWarning(log), "", releaseNotes(commits)].join("\n"), { refreshBody: true });
    if (changed && !pr.created) await approveChecks(ref);
    return result;
  }

  if (ref.startsWith("retorno/")) {
    const target = /-em-(\d+\.\d+\.\d+)$/.exec(ref);
    const base = target ? `release/${target[1]}` : cfg.develop;
    if (!commitsIn(git, `${target ? branchesOf("release").find((b) => b.name === base)?.sha ?? main : develop}..HEAD`).length) { act("sem-commits", { base }); return result; }
    await ensurePr(base, ref, `chore(gitflow): ${ref.replace("/", " da ")}`, [marker, `\`${ref}\` → \`${base}\`. ${MERGE_NOTE}`].join("\n"));
    return result;
  }

  // --- main: tag, release e retorno --------------------------------------------
  const head = sha(main);
  const tagged = git("tag", "--points-at", head).split("\n").filter((t) => /^v\d+\.\d+\.\d+$/.test(t)).map((t) => t.slice(1)).sort(compareVersions);
  let pulls = await api.openPulls();
  if (tagged.length) act("ja-versionado", { tag: `v${tagged.at(-1)}` });
  else {
    const last = lastTag(head);
    const base = last ?? cfg.baseline;
    const commits = commitsIn(git, base ? `${base}..${head}` : head);
    const version = commits.map((c) => releaseCommitVersion(c.header)).filter((v) => v && (!last || compareVersions(v, last.slice(1)) > 0)).sort(compareVersions).at(-1);
    if (!version) act("sem-versao", { status: "sem-commit-de-versao", reason: `nenhum commit chore(release) em ${cfg.main} desde ${last ?? "o início"}` });
    else if (tagExists(`v${version}`)) { fail("tag-em-outro-commit", { tag: `v${version}`, reason: `a tag v${version} já existe em outro commit; tag não se move` }); return result; }
    else {
      // R10: o que entrou na main tem de ser o que foi homologado. Hotfix com o mesmo número não passa por aqui.
      const branch = branchesOf("release").find((b) => b.name === `release/${version}`);
      const isRelease = branch && commitsIn(git, base ? `${base}..${branch.sha}` : branch.sha).some((c) => releaseCommitVersion(c.header) === version)
        && (isAncestor(branch.sha, head) || !pulls.some((p) => isExit(p) && p.head.ref === branch.name));
      const merged = !branch && new RegExp(`from \\S*release/${version.replaceAll(".", "\\.")}\\b`).test(git("log", "-1", "--format=%s", head)) ? git.try("rev-parse", "--verify", "--quiet", `${head}^2`) : null;
      const approved = isRelease ? branch.sha : merged;
      if (approved && git.try("diff", "--quiet", approved, head) === null) {
        fail("conteudo-divergente", { version, reason: `o conteúdo de ${cfg.main} difere do homologado em release/${version}: nenhuma tag foi criada` });
        return result;
      }
      const tag = `v${version}`;
      git(...bot, "tag", "-a", tag, "-m", tag, head);
      git("push", "--quiet", "origin", `refs/tags/${tag}`);
      act("tag-criada", { tag, sha: head.slice(0, 12) });
      await api.createRelease(tag, releaseNotes(commits), head);
      act("release-criada", { tag });
      if (isRelease) deleteBranch(branch.name, branch.sha);
    }
  }
  await ensureReturn();

  // Releases que um hotfix deixou para trás (R15 e R16).
  const live = lastVersion();
  for (const pr of pulls.filter(isEntry)) {
    const branch = branchesOf("release").find((b) => b.name === pr.base.ref);
    if (!branch || !isAncestor(branch.sha, main)) continue;
    if (compareVersions(RELEASE.exec(branch.name)[1], live) <= 0) { if (deleteBranch(branch.name, branch.sha)) await closePr(pr, `v${live}`); }
    else if (branch.sha !== head) { push(head, branch.name); act("release-branch-atualizada", { branch: branch.name }); }
  }
  pulls = await api.openPulls();
  for (let release of approvedReleases(pulls)) {
    if (isAncestor(head, release.sha)) continue;
    if (tagExists(`v${release.version}`)) {
      let version = bumpVersion(release.version, "patch");
      while (tagExists(`v${version}`)) version = bumpVersion(version, "patch");
      git("checkout", "--quiet", "--force", "--detach", release.sha);
      const file = findChangelog(dir);
      if (file) { const text = readFileSync(join(dir, file), "utf8"); writeFileSync(join(dir, file), renameVersion(text, release.version, version), "utf8"); git("add", "--", file); }
      const { log } = writeVersion(version, []);
      const name = `release/${version}`;
      push("HEAD", name);
      act("release-renumerada", { from: release.name, to: name });
      if (release.pr) await closePr(release.pr, name);
      deleteBranch(release.name, release.sha);
      release = { name, version, sha: sha("HEAD") };
      branchesOf("release");
      await ensureExitPr(name, version, log, true);
    }
    const branch = `retorno/v${live}-em-${release.version}`;
    const { conflicts } = syncReturn(branch, release.sha, release.name, { always: true });
    await ensurePr(release.name, branch, `chore(gitflow): leva a v${live} para ${release.name}`,
      [marker, `Leva o hotfix da **v${live}** para \`${release.name}\`, que está em homologação. ${MERGE_NOTE} Valide a release de novo depois do merge.`, ...conflictNote(branch, conflicts)].join("\n"), { refreshBody: true });
  }
  return result;
}
