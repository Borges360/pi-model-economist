// harness:managed release v1 — workspace/packages/core/version.mjs (não editar no produto)
// version.mjs — versão automática por Conventional Commits (tarefa 07).
// Deriva major/minor/patch dos commits integrados desde a última tag de versão, lê e
// grava o arquivo de versão nativo da stack e é idempotente por SHA: um commit que já
// tem tag de versão não recebe outra. Mensagem inválida bloqueia (não adivinha versão).
// Não cria tag, não faz push e não publica: esses efeitos exigem pedido explícito.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Mesmos tipos aceitos pelo gitflow-policy (templates/workflows/gitflow.yml): o que passa no PR não pode travar a versão.
const TYPES = new Set(["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore", "style", "revert", "release"]);
const HEADER = /^(?<type>[a-z]+)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<subject>\S.*)$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const RANK = { none: 0, patch: 1, minor: 2, major: 3 };
// Commit de release gravado pela automação; o sufixo " (#12)" é o do merge squash do host.
export const RELEASE_COMMIT = /^chore\(release\): (\d+\.\d+\.\d+)(?: \(#\d+\))?$/;

/** Versão de um commit de release (`chore(release): 1.2.3`), ou null. */
export function releaseCommitVersion(header) {
  const m = RELEASE_COMMIT.exec(String(header ?? "").trim());
  return m ? m[1] : null;
}

/**
 * Interpreta uma mensagem de commit. Merge não conta como mudança (os commits integrados já contam):
 * é reconhecido pelos pais (`parents` > 1), qualquer que seja o texto, ou pela mensagem padrão do host.
 * `Revert "..."` (git revert) vale como `revert:`.
 */
export function parseCommit(message, { parents = 1 } = {}) {
  const text = String(message).replace(/\r\n/g, "\n").trim();
  const header = text.split("\n")[0];
  if (/^Merge (pull request|branch|remote-tracking branch|PR) /.test(header) || /^Merge PR #\d+/.test(header)) return { merge: true, valid: true, bump: "none" };
  const m = HEADER.exec(header);
  if (!m || !TYPES.has(m.groups.type)) {
    if (parents > 1) return { merge: true, valid: true, bump: "none" };
    if (/^Revert ".+"$/.test(header)) return { valid: true, type: "revert", scope: null, breaking: false, bump: "none", header };
    return { valid: false, header };
  }
  const breaking = Boolean(m.groups.bang) || /^BREAKING[ -]CHANGE: /m.test(text);
  const bump = breaking ? "major" : m.groups.type === "feat" ? "minor" : ["fix", "perf"].includes(m.groups.type) ? "patch" : "none";
  return { valid: true, type: m.groups.type, scope: m.groups.scope ?? null, breaking, bump, header };
}

export function bumpVersion(current, bump) {
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`versão atual inválida: ${current}`);
  let [major, minor, patch] = m.slice(1).map(Number);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  return current;
}

// Arquivo de versão nativo por stack. A ordem decide quando o projeto tem mais de um.
const VERSION_FILES = [
  { file: "release.json", read: (t) => JSON.parse(t).version, write: (t, v) => JSON.stringify({ ...JSON.parse(t), version: v }, null, 4) + "\n" },
  { file: "package.json", read: (t) => JSON.parse(t).version, write: (t, v) => replaceJsonVersion(t, v) },
  { file: "composer.json", read: (t) => JSON.parse(t).version, write: (t, v) => replaceJsonVersion(t, v) },
  { file: "VERSION", read: (t) => t.trim(), write: (_t, v) => `${v}\n` }
];

function replaceJsonVersion(text, version) {
  // Troca só o campo de topo, preservando formatação e ordem do restante do arquivo.
  const out = text.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, `$1${version}$2`);
  if (out === text && JSON.parse(text).version !== version) throw new Error("campo version não encontrado");
  return out;
}

const CSPROJ = /<Version>([^<]+)<\/Version>/;

/** `<version>` do próprio projeto Maven: ignora `<parent>`, dependências, plugins e propriedades. */
function pomVersion(text) {
  const projectStart = text.indexOf("<project");
  if (projectStart < 0) return null;
  let depth = 0; const re = /<(\/?)([A-Za-z][\w.-]*)(?:\s[^>]*)?(\/?)>/g; re.lastIndex = projectStart;
  let m;
  while ((m = re.exec(text))) {
    const [, closing, name, selfClosing] = m;
    if (selfClosing) continue;
    if (closing) { depth -= 1; continue; }
    depth += 1;
    if (depth === 2 && name === "version") {
      const start = m.index + m[0].length; const end = text.indexOf("</version>", start);
      return end > start ? { version: text.slice(start, end).trim(), start, end } : null;
    }
  }
  return null;
}

/**
 * Localiza o arquivo de versão do projeto; ausência é lacuna explícita, não palpite.
 * Arquivo de maior prioridade que declara versão fora de x.y.z (ex.: 2.0.0-rc.1) é erro:
 * não cai para o próximo arquivo, para não criar uma segunda fonte de versão.
 */
export function findVersionFile(dir) {
  for (const spec of VERSION_FILES) {
    const path = join(dir, spec.file);
    if (!existsSync(path)) continue;
    let value; try { value = spec.read(readFileSync(path, "utf8")); } catch { continue; }
    if (typeof value === "string" && SEMVER.test(value)) return { file: spec.file, version: value, spec };
    if (typeof value === "string" && value.trim()) return { file: spec.file, version: value, spec, invalid: true };
  }
  const csproj = readdirSync(dir).find((f) => f.endsWith(".csproj"));
  if (csproj) {
    const m = CSPROJ.exec(readFileSync(join(dir, csproj), "utf8"));
    if (m && SEMVER.test(m[1])) return { file: csproj, version: m[1], spec: { write: (t, v) => t.replace(CSPROJ, `<Version>${v}</Version>`) } };
  }
  if (existsSync(join(dir, "pom.xml"))) {
    const text = readFileSync(join(dir, "pom.xml"), "utf8");
    const found = pomVersion(text);
    if (found && SEMVER.test(found.version)) return { file: "pom.xml", version: found.version, spec: { write: (t, v) => { const at = pomVersion(t); return t.slice(0, at.start) + v + t.slice(at.end); } } };
  }
  return null;
}

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Última tag de versão alcançável (`v1.2.3`), se houver. */
function lastVersionTag(dir, ref) {
  try { return git(dir, "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*", ref); } catch { return null; }
}

/** Calcula a próxima versão para `ref` (padrão HEAD). Somente leitura. */
export function planVersion(dir, { ref = "HEAD", since = null, baseline = null } = {}) {
  const sha = git(dir, "rev-parse", ref);
  const tagsAtSha = git(dir, "tag", "--points-at", sha).split("\n").filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  if (tagsAtSha.length) return { ok: true, sha, status: "already-versioned", version: tagsAtSha.sort().at(-1).slice(1), commits: 0 };
  const file = findVersionFile(dir);
  if (!file) return { ok: false, sha, status: "no-version-file", reason: "sem arquivo de versão nativo (package.json/composer.json/release.json/.csproj/VERSION)" };
  if (file.invalid) return { ok: false, sha, status: "invalid-version", file: file.file, reason: `${file.file} declara versão ${file.version} fora de x.y.z; a versão automática não usa pré-release nem outro arquivo como fonte` };
  // Ordem: --since explícito > última tag de versão > linha de base do inventário (commits anteriores à automação).
  const tag = lastVersionTag(dir, ref);
  const base = since ?? tag ?? baseline;
  const range = base ? `${base}..${sha}` : sha;
  const raw = git(dir, "log", "--format=%H%x1f%P%x1f%B%x1e", range);
  const all = raw.split("\x1e").map((c) => c.trim()).filter(Boolean).map((c) => { const [h, p, ...b] = c.split("\x1f"); return { sha: h, ...parseCommit(b.join("\x1f"), { parents: p.split(" ").length }) }; });
  // Commit de release sem tag (versão já gravada) também é base: evita contar duas vezes.
  const releaseAt = all.findIndex((c) => releaseCommitVersion(c.header) !== null);
  const commits = releaseAt >= 0 ? all.slice(0, releaseAt) : all;
  const invalid = commits.filter((c) => !c.valid);
  if (invalid.length) return { ok: false, sha, status: "invalid-commits", reason: "mensagem fora de Conventional Commits bloqueia a versão automática", invalid: invalid.map((c) => ({ sha: c.sha.slice(0, 12), header: c.header })) };
  const bump = commits.reduce((acc, c) => (RANK[c.bump] > RANK[acc] ? c.bump : acc), "none");
  const current = releaseAt >= 0 ? releaseCommitVersion(all[releaseAt].header) : tag && base === tag ? tag.slice(1) : file.version;
  return { ok: true, sha, status: bump === "none" ? "no-release" : "release", base: releaseAt >= 0 ? all[releaseAt].sha : base, current, bump, version: bumpVersion(current, bump), file: file.file, commits: commits.length };
}

/**
 * Hook de sincronização do produto: com package.json como arquivo de versão e um script
 * `version` declarado, roda `npm run version` (mesmo contrato do npm version: depois de
 * gravar a versão, antes do commit). Monorepos propagam a versão aos pacotes por ele.
 */
export function runVersionHook(dir, file) {
  if (file !== "package.json") return false;
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  if (typeof pkg.scripts?.version !== "string") return false;
  // Comando fixo, sem argumentos variáveis: o shell só resolve npm/npm.cmd.
  execSync("npm run --silent version", { cwd: dir, stdio: ["ignore", "inherit", "inherit"] });
  return true;
}

/** Texto de `<tag>` em `xml`, com a posição; primeira ocorrência. */
function xmlTag(xml, tag) {
  const m = new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(xml);
  return m && { value: m[1], start: m.index, end: m.index + m[0].length };
}

/**
 * Maven multimódulo: cada módulo repete a versão do pai em `<parent>` e o build quebra se ela
 * ficar para trás. Atualiza os módulos declarados (recursivo) que herdam da versão anterior.
 */
export function syncPomModules(dir, from, to) {
  const changed = [];
  const visit = (folder) => {
    const text = readFileSync(join(dir, folder, "pom.xml"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
    const artifact = xmlTag(text.replace(/<parent>[\s\S]*?<\/parent>/, ""), "artifactId")?.value;
    for (const [, name] of text.matchAll(/<module>\s*([^<]+?)\s*<\/module>/g)) {
      const child = join(folder, name); const path = join(dir, child, "pom.xml");
      if (!existsSync(path)) continue;
      const pom = readFileSync(path, "utf8");
      const parent = /<parent>[\s\S]*?<\/parent>/.exec(pom);
      const version = parent && xmlTag(parent[0], "version");
      if (version?.value === from && xmlTag(parent[0], "artifactId")?.value === artifact) {
        const block = `${parent[0].slice(0, version.start)}<version>${to}</version>${parent[0].slice(version.end)}`;
        writeFileSync(path, pom.slice(0, parent.index) + block + pom.slice(parent.index + parent[0].length), "utf8");
        changed.push(child.replaceAll("\\", "/"));
      }
      visit(child);
    }
  };
  visit("");
  return changed;
}

/** Grava a versão planejada no arquivo nativo (sem tag nem push) e roda o hook. Idempotente. */
export function applyVersion(dir, plan) {
  if (!plan.ok || plan.status !== "release") return { written: false, reason: plan.status };
  const file = findVersionFile(dir);
  if (file.version === plan.version) return { written: false, reason: "arquivo já na versão planejada" };
  const path = join(dir, file.file);
  writeFileSync(path, file.spec.write(readFileSync(path, "utf8"), plan.version), "utf8");
  const synced = file.file === "pom.xml" ? syncPomModules(dir, file.version, plan.version).length > 0 : runVersionHook(dir, file.file);
  return { written: true, file: file.file, from: file.version, to: plan.version, synced };
}
