// lib/load-skills.mjs — T-253 B4：扫描本地 skill 目录，读取 SKILL.md frontmatter
//
// 参考 EAgent 技能体系（<EAgent-root>\SKILL\ 下每个 skill 含 SKILL.md frontmatter：
// name/description/version/license）。让 DeepSeek 席知道可调用哪些本地技能，
// 实现"远超越 EAgent"的技能调度能力。
//
// 导出：
//   loadSkills(skillDir) -> Array<{dir, name, description?, version?, license?}>

import { readdirSync, statSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontmatterFlat } from './frontmatter.mjs';

export function loadSkills(skillDir) {
  const skills = [];
  if (!skillDir) return skills;
  let stat;
  try { stat = statSync(skillDir); } catch { return skills; }
  if (!stat.isDirectory()) return skills;
  let entries;
  try { entries = readdirSync(skillDir, { withFileTypes: true }); } catch { return skills; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillMd = join(skillDir, entry.name, 'SKILL.md');
    let content;
    try { content = readFileSync(skillMd, 'utf8'); } catch { continue; }
    const fm = parseFrontmatterFlat(content);
    if (!fm) continue;
    skills.push({ dir: entry.name, ...fm });
  }
  return skills;
}
