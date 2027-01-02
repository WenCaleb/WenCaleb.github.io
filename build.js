/*
 * 站点构建脚本 —— 由 build.bat / deploy.bat 调用，也可以手动运行：node build.js
 *
 * 两个模块：
 *   1. recite   ：recite/list.js 登记的清单 md → recite/data.js
 *   2. resources：resources/*.md（一条资源一个 md 文件）→ resources/data.js
 *      GitHub 项目条目构建时会尝试自动抓 stars / 语言（网络失败自动跳过，
 *      不报错；在 md 里手填 stars / language 字段可以覆盖自动值）。
 *
 * 更新流程：改 md → 双击 build.bat 预览，或 deploy.bat 一步发布。
 */
const fs = require('fs');
const path = require('path');
const root = __dirname;

/* ================================================================
   模块一：recite
   ================================================================ */

/* recite/list.js 现在只是「可选的自定义表」：可以给某份 md 覆盖标题/说明。
   也兼容旧的 RECITE_FILES 写法。清单本身由 recite/*.md 自动发现，
   不再依赖任何人手工登记——加 md 就是全部步骤。 */
function loadReciteMeta() {
  try {
    const src = fs.readFileSync(path.join(root, 'recite', 'list.js'), 'utf8');
    return new Function(src + '\nreturn (typeof RECITE_META !== "undefined" ? RECITE_META : (typeof RECITE_FILES !== "undefined" ? RECITE_FILES : []));')() || [];
  } catch (err) {
    return [];
  }
}

/* 没有自定义标题时，从文件名推导：version_Memorization_2027.md → 2027 背诵清单 */
function reciteMetaFromName(file) {
  const base = path.basename(file, '.md');
  const m = base.match(/(?:19|20)\d{2}/);
  if (m) return { title: m[0] + ' 背诵清单', desc: '全年要背的经文 · 和合本' };
  const name = base.replace(/^version[_-]?/i, '').replace(/[_-]+/g, ' ').trim();
  return { title: name || base, desc: '' };
}

function buildRecite() {
  const dir = path.join(root, 'recite');
  const mdFiles = fs.readdirSync(dir)
    .filter(f => f.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b, 'en'));

  const overrides = new Map();
  loadReciteMeta().forEach(item => {
    if (item && item.file) overrides.set(item.file.replace(/\\/g, '/'), item);
  });

  const out = {};
  const files = [];
  let failed = false;

  for (const name of mdFiles) {
    const rel = 'recite/' + name;
    const p = path.join(dir, name);
    try {
      let t = fs.readFileSync(p, 'utf8');
      t = t.replace(/^\uFEFF/, '');
      let fm = {};
      if (t.slice(0, 3) === '---') {
        const fmMatch = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
        if (fmMatch) {
          fmMatch[1].split(/\r?\n/).forEach(line => {
            const km = line.match(/^([A-Za-z_]+):\s*(.*)$/);
            if (km) fm[km[1].toLowerCase()] = km[2].trim();
          });
        }
        t = t.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
      }
      t = t.split(/\r?\n/)
        .filter(l => !/\[\[[^\]]*\]\]/.test(l))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim() + '\n';
      out[rel] = t;

      const auto = reciteMetaFromName(rel);
      const ov = overrides.get(rel) || {};
      files.push({
        title: ov.title || fm.title || auto.title,
        desc: ov.desc || fm.desc || auto.desc,
        file: rel
      });

      const verses = (t.match(/^##\s/gm) || []).length;
      console.log('[OK] ' + rel + '  ' + verses + ' sections');
    } catch (err) {
      failed = true;
      console.log('[MISS] ' + rel + '  读取失败：' + err.message);
    }
  }

  if (!mdFiles.length) {
    console.log('[WARN] recite/ 里没有找到任何 .md 清单');
  }
  if (failed) {
    console.log('recite 构建未完成，请先解决上面的 [MISS]');
    process.exit(1);
  }

  /* 自定义表里登记过、但目录里不存在的文件才提醒；多出来的 md 会自动入库 */
  overrides.forEach((item, file) => {
    if (!out[file]) console.log('[WARN] recite/list.js 登记的 ' + file + ' 在 recite/ 里不存在，已忽略');
  });

  const dataJson = JSON.stringify(out, null, 2).replace(/<\//g, '<\\/');
  const listJson = JSON.stringify(files, null, 2).replace(/<\//g, '<\\/');
  fs.writeFileSync(path.join(root, 'recite', 'data.js'),
    '/* 本文件由 build.bat 自动生成，不要手改。\n' +
    '   改 recite/ 里的 md，然后重新双击 build.bat。 */\n' +
    'window.RECITE_FILES = ' + listJson + ';\n' +
    'window.RECITE_DATA = ' + dataJson + ';\n', 'utf8');
  console.log('已生成 recite/data.js（' + files.length + ' 份清单）');
}

/* ================================================================
   模块二：resources
   ================================================================ */
function parseFrontmatter(raw) {
  raw = raw.replace(/^\uFEFF/, '');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  const meta = {};
  m[1].split(/\r?\n/).forEach(line => {
    const km = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (!km) return;
    meta[km[1].toLowerCase()] = km[2].trim();
  });
  return { meta, body: m[2].trim() };
}

function parseTags(v) {
  if (!v) return [];
  return v.replace(/^\[/, '').replace(/\]$/, '')
    .split(/[,，]/).map(s => s.trim()).filter(Boolean);
}

/* GitHub token：不认证每小时只有 60 次请求，抓二十几个项目跑两遍就全 403。
   带 token 是 5000 次/小时。优先读环境变量，其次读项目根目录的 .github-token
   （双击 build.bat 时没有环境变量，放文件最省事；该文件已在 .gitignore 里）。
   没有 token 也能跑，只是容易被限额，失败的项目会沿用上次抓到的星数。 */
function readGithubToken() {
  const fromEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  try {
    return fs.readFileSync(path.join(root, '.github-token'), 'utf8').trim();
  } catch (err) {
    return '';
  }
}

const GITHUB_TOKEN = readGithubToken();

async function fetchRepoMeta(repo) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const headers = {
      'User-Agent': 'wencaleb-site-build',
      'Accept': 'application/vnd.github+json'
    };
    if (GITHUB_TOKEN) headers['Authorization'] = 'Bearer ' + GITHUB_TOKEN;
    const res = await fetch('https://api.github.com/repos/' + repo, {
      headers: headers,
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    return { stars: typeof j.stargazers_count === 'number' ? j.stargazers_count : null,
             language: j.language || '',
             ghDesc: j.description || '' };
  } finally {
    clearTimeout(timer);
  }
}

/* 上一次构建的结果。md 里没手填 stars / language 时先拿它兜底：
   一次抓取失败（403 / 断网）不该把已经抓到的星数从站点上抹掉。 */
function loadPrevEntries() {
  const map = new Map();
  try {
    const raw = fs.readFileSync(path.join(root, 'resources', 'data.js'), 'utf8');
    const arr = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
    arr.forEach(e => { if (e && e.id) map.set(e.id, e); });
  } catch (err) {
    /* 第一次构建、或者文件被手改坏了：当作没有缓存 */
  }
  return map;
}

async function buildResources() {
  const dir = path.join(root, 'resources');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
  const entries = [];

  for (const f of files) {
    const parsed = parseFrontmatter(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (!parsed) {
      console.log('[WARN] resources/' + f + '  缺少 frontmatter（开头要有一对 --- 包住的元数据），跳过');
      continue;
    }
    const meta = parsed.meta;
    if (!meta.name || !meta.url) {
      console.log('[WARN] resources/' + f + '  缺少 name 或 url 字段，跳过');
      continue;
    }
    entries.push({
      id: f.replace(/\.md$/, ''),
      name: meta.name,
      type: meta.type === 'github' || /github\.com/i.test(meta.url) ? 'github' : 'site',
      url: meta.url,
      desc: meta.desc || '',
      tags: parseTags(meta.tags),
      added: meta.added || '',
      stars: meta.stars !== undefined && meta.stars !== '' && !isNaN(Number(meta.stars)) ? Number(meta.stars) : null,
      language: meta.language || '',
      reason: parsed.body
    });
  }

  /* 旧值兜底：md 里没写、上次抓到过的字段先复用，只有真的缺才去请求。
     这既省限额，也保证「抓取失败时星数不会从站点上消失」。 */
  const prev = loadPrevEntries();
  entries.forEach(e => {
    const old = prev.get(e.id);
    if (!old || old.url !== e.url) return;   /* 链接换过了就别复用旧仓库的数据 */
    if (e.stars === null && typeof old.stars === 'number') e.stars = old.stars;
    if (!e.language && old.language) e.language = old.language;
    if (!e.desc && old.desc) e.desc = old.desc;
  });

  /* GitHub 元数据：只对缺字段的条目抓取，手填优先 */
  const need = entries.filter(e => e.type === 'github' && (e.stars === null || !e.language));
  if (need.length) {
    console.log('抓取 GitHub 元数据（' + need.length + ' 个项目' +
      (GITHUB_TOKEN ? '，已带 token' : '，未认证 · 每小时 60 次') + '）…');
    let limited = 0;
    await Promise.allSettled(need.map(async e => {
      const repo = (e.url.match(/github\.com\/([^\/\s]+)\/([^\/\s#?]+)/) || []).slice(1).join('/');
      if (!repo) return;
      try {
        const meta = await fetchRepoMeta(repo);
        if (e.stars === null && meta.stars !== null) e.stars = meta.stars;
        if (!e.language && meta.language) e.language = meta.language;
        if (!e.desc && meta.ghDesc) e.desc = meta.ghDesc;
        console.log('[GH] ' + repo + (e.stars !== null ? '  ★ ' + e.stars : ''));
      } catch (err) {
        if (err.message === 'HTTP 403') {
          limited++;
          console.log('[GH] ' + repo + '  403（触发限额），沿用旧值');
        } else {
          console.log('[GH] ' + repo + '  抓取失败（' + err.message + '），沿用旧值');
        }
      }
    }));
    if (limited) {
      console.log('');
      console.log('  有 ' + limited + ' 个项目被 GitHub 限额挡下，已沿用上次抓到的星数。');
      if (!GITHUB_TOKEN) {
        console.log('  想彻底避开：设置环境变量 GITHUB_TOKEN，');
        console.log('  或在项目根目录放一个 .github-token 文件（内容只写 token，额度 60 → 5000 次/小时）。');
      }
    }
  }

  /* 排序：添加日期倒序，同日按名称 */
  entries.sort((a, b) =>
    (b.added || '').localeCompare(a.added || '') ||
    a.name.localeCompare(b.name, 'zh'));

  const json = JSON.stringify(entries, null, 2).replace(/<\//g, '<\\/');
  fs.writeFileSync(path.join(root, 'resources', 'data.js'),
    '/* 本文件由 build.bat 自动生成，不要手改。\n' +
    '   资源在 resources/ 文件夹，一条一个 md；或用 add.bat 添加。 */\n' +
    'window.RESOURCES_DATA = ' + json + ';\n', 'utf8');
  console.log('[OK] resources  ' + entries.length + ' 条');
  console.log('已生成 resources/data.js');
}

(async () => {
  buildRecite();
  await buildResources();
  console.log('构建完成。');
})().catch(err => {
  console.log('构建失败：' + err.message);
  process.exit(1);
});
