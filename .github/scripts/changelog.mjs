// harness:managed release v1 — workspace/packages/core/changelog.mjs (não editar no produto)
// changelog.mjs — fecha a seção "Não lançado" na versão e junta changelogs de duas branches.
// O formato é o que o projeto já usa: seções `## `, subtítulos `###`/`####` e itens de lista.
// Distribuído pelo harness como .github/scripts/changelog.mjs, ao lado de version.mjs.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const CHANGELOG_FILES = ["CHANGELOG.md", "docs/CHANGELOG.md"];
const UNRELEASED = /^##\s+\[?(não lançado|unreleased)\]?\s*$/i;
const VERSION = /^##\s+\[?v?(\d+\.\d+\.\d+)\]?(?=\s|$)/;

/** Caminho do changelog do projeto, ou null. */
export function findChangelog(dir) { return CHANGELOG_FILES.find((file) => existsSync(join(dir, file))) ?? null; }

/** Preâmbulo e seções `## ` (título, chave e corpo), na ordem do arquivo. */
export function parseChangelog(text) {
  const out = { preamble: "", sections: [] };
  let fence = false;
  for (const line of String(text).replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (!fence && /^##\s/.test(line)) {
      const key = UNRELEASED.test(line) ? "unreleased" : VERSION.exec(line)?.[1] ?? line.trim();
      out.sections.push({ heading: line, key, body: "" });
    } else if (out.sections.length) out.sections.at(-1).body += `${line}\n`;
    else out.preamble += `${line}\n`;
  }
  return out;
}

const tidy = (body) => body.replace(/^\n+|\s+$/g, "");

export function renderChangelog({ preamble, sections }) {
  const head = preamble.trimEnd();
  const parts = sections.map(({ heading, body }) => (tidy(body) ? `${heading}\n\n${tidy(body)}` : heading));
  return [...(head ? [head] : []), ...parts].join("\n\n") + "\n";
}

/** Itens de uma seção com a trilha de subtítulos; texto corrido e linhas de continuação ficam no item. */
function entries(body) {
  const out = []; const path = []; let open = false;
  for (const line of body.split("\n")) {
    const title = /^(#{3,6})\s/.exec(line);
    if (title) { const depth = title[1].length - 3; path.length = Math.min(path.length, depth); path[depth] = line.trim(); open = false; continue; }
    if (!line.trim()) { if (open) out.at(-1).gap = true; continue; }
    const starts = /^[-*+]\s/.test(line) || !open || (out.at(-1).gap && !/^\s/.test(line));
    if (starts) out.push({ path: path.filter(Boolean), text: line.trimEnd() });
    else { out.at(-1).text += `${out.at(-1).gap ? "\n" : ""}\n${line.trimEnd()}`; }
    out.at(-1).gap = false; open = true;
  }
  return out.map(({ path: p, text }) => ({ path: p, text, id: `${p.join("\u0000")}\u0001${text}` }));
}

/** Corpo de seção a partir dos itens, agrupados pela trilha de subtítulos na ordem de chegada. */
function renderEntries(list) {
  const groups = new Map();
  for (const item of list) {
    const key = item.path.join("\u0000");
    if (!groups.has(key)) groups.set(key, { path: item.path, items: [] });
    groups.get(key).items.push(item.text);
  }
  const lines = []; let previous = [];
  // Mantém juntos os grupos que dividem o mesmo subtítulo de cima (ex.: mês > negócio, experiência).
  const ordered = [...groups.values()].map((g, i) => ({ ...g, first: [...groups.values()].findIndex((o) => o.path[0] === g.path[0]), i }))
    .sort((a, b) => a.first - b.first || a.i - b.i);
  for (const { path, items } of ordered) {
    path.forEach((title, depth) => { if (previous.slice(0, depth + 1).join("\u0000") !== path.slice(0, depth + 1).join("\u0000")) lines.push(title, ""); });
    lines.push(...items, ""); previous = path;
  }
  return lines.join("\n");
}

export function countItems(body) { return entries(body).length; }

/** Quantos itens a versão tem no changelog; 0 quando a seção não existe. */
export function versionItems(text, version) {
  const section = parseChangelog(text).sections.find((s) => s.key === version);
  return section ? countItems(section.body) : 0;
}

/**
 * Fecha "Não lançado" na versão: a seção recebe número e data, e uma vazia fica no topo. Se a versão já
 * existe (correção em homologação), os itens novos entram nela. Sem item, não cria seção. Idempotente.
 */
export function closeChangelog(text, version, date) {
  const log = parseChangelog(text);
  const at = log.sections.findIndex((s) => s.key === "unreleased");
  if (at < 0 || !countItems(log.sections[at].body)) return { text, changed: false };
  const open = log.sections[at];
  const existing = log.sections.find((s) => s.key === version);
  if (existing) {
    const have = entries(existing.body); const ids = new Set(have.map((e) => e.id));
    existing.body = renderEntries([...have, ...entries(open.body).filter((e) => !ids.has(e.id))]);
  } else {
    const heading = /^##\s+\[/.test(open.heading) ? `## [${version}] - ${date}` : `## ${version} — ${date}`;
    log.sections.splice(at + 1, 0, { heading, key: version, body: open.body });
  }
  log.sections[at] = { ...open, body: "" };
  return { text: renderChangelog(log), changed: true };
}

/** Troca o número de uma versão já fechada (release renumerada por um hotfix). */
export function renameVersion(text, from, to) {
  const log = parseChangelog(text);
  const section = log.sections.find((s) => s.key === from);
  if (!section) return text;
  section.heading = section.heading.replace(from, to);
  return renderChangelog(log);
}

const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split(".").map(Number)); for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

/**
 * Junta dois changelogs a partir da base comum. O Git sozinho poria um item novo da develop dentro da
 * versão que acabou de ser fechada; aqui "Não lançado" é tratado item a item e as versões, por seção.
 * Devolve null quando os dois lados mudaram a mesma parte e a escolha é de uma pessoa.
 */
export function mergeChangelog(baseText, oursText, theirsText) {
  const [base, ours, theirs] = [baseText ?? "", oursText, theirsText].map(parseChangelog);
  const pick = (b, o, t) => { const [x, y, z] = [b, o, t].map((v) => (v === undefined ? undefined : v.trim())); return y === z || z === x ? o : y === x ? t : null; };
  const find = (log, key) => log.sections.find((s) => s.key === key);
  const preamble = pick(base.preamble, ours.preamble, theirs.preamble);
  if (preamble === null) return null;
  const sections = [];
  for (const section of ours.sections) {
    if (section.key === "unreleased") { sections.push(section); continue; }
    const [b, t] = [find(base, section.key), find(theirs, section.key)];
    if (!t) { if (b && pick(b.body, section.body, b.body) !== section.body) return null; if (!b) sections.push(section); continue; }
    const body = pick(b?.body, section.body, t.body); const heading = pick(b?.heading, section.heading, t.heading);
    if (body === null || heading === null) return null;
    sections.push({ ...section, heading, body });
  }
  for (const section of theirs.sections) {
    if (section.key === "unreleased" || find(ours, section.key) || find(base, section.key)) continue;
    const isVersion = /^\d+\.\d+\.\d+$/.test(section.key);
    let at = sections.findIndex((s) => isVersion && /^\d+\.\d+\.\d+$/.test(s.key) && newer(section.key, s.key));
    if (at < 0) at = isVersion ? sections.length : sections.findIndex((s) => s.key === "unreleased") + 1;
    sections.splice(at, 0, section);
  }
  const lists = [base, ours, theirs].map((log) => entries(find(log, "unreleased")?.body ?? ""));
  const [inBase, inOurs, inTheirs] = lists.map((list) => new Set(list.map((e) => e.id)));
  const kept = lists[1].filter((e) => inTheirs.has(e.id) || !inBase.has(e.id));
  const open = [...kept, ...lists[2].filter((e) => !inOurs.has(e.id) && !inBase.has(e.id))];
  const at = sections.findIndex((s) => s.key === "unreleased");
  const heading = (find(ours, "unreleased") ?? find(theirs, "unreleased"))?.heading;
  if (at >= 0) sections[at] = { ...sections[at], body: renderEntries(open) };
  else if (heading) sections.unshift({ heading, key: "unreleased", body: renderEntries(open) });
  return renderChangelog({ preamble, sections });
}

/** Aplica `closeChangelog` ao arquivo do projeto. Sem changelog ou sem item, só informa. */
export function closeChangelogFile(dir, version, date) {
  const file = findChangelog(dir);
  if (!file) return { file: null, changed: false, items: 0 };
  const before = readFileSync(join(dir, file), "utf8");
  const { text, changed } = closeChangelog(before, version, date);
  if (changed) writeFileSync(join(dir, file), before.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text, "utf8");
  return { file, changed, items: versionItems(text, version) };
}
