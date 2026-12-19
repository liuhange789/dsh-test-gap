import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import path from 'node:path'
import { git, tryGit } from './git.js'

const SRC_RE = /\.(m?js|jsx|ts|tsx|vue|svelte)$/
const TEST_RE = /(^|[\\/])(test|tests|__tests__|spec)([\\/]|$)|\.(test|spec)\.[jt]sx?$/

export function frameworkOf(cwd) {
  let pkg = {}
  try { pkg = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) } catch { /* none */ }
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  const testScript = String(pkg.scripts?.test ?? '')
  if (deps.vitest || /vitest/.test(testScript)) return 'vitest'
  if (deps.jest || /jest/.test(testScript)) return 'jest'
  return 'node:test'
}

export function listSourceFiles(cwd, dir = 'src') {
  const out = []
  const walk = (d, depth) => {
    if (depth > 5) return
    let entries = []
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (['node_modules', '.git', 'lib', 'dist', 'coverage', 'tests', 'test'].includes(e.name)) continue
      const full = path.join(d, e.name)
      if (e.isDirectory()) walk(full, depth + 1)
      else if (SRC_RE.test(e.name) && !TEST_RE.test(full)) out.push(full)
    }
  }
  const start = path.resolve(cwd, dir)
  if (existsSync(start)) walk(start, 0)
  return out
}

export function listTestFiles(cwd) {
  const out = []
  const walk = (d, depth) => {
    if (depth > 5) return
    let entries = []
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (['node_modules', '.git', 'lib', 'dist', 'coverage'].includes(e.name)) continue
      const full = path.join(d, e.name)
      if (e.isDirectory()) walk(full, depth + 1)
      else if (/\.(test|spec)\.[mc]?[jt]sx?$/.test(e.name)) out.push(full)
    }
  }
  walk(path.resolve(cwd), 0)
  return out
}

/** Find function definitions with 1-based start/end lines. */
export function parseFunctions(text) {
  const lines = text.split('\n')
  const fns = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const m = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line)
      || /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{/.exec(line)
    if (!m) continue
    const name = m[1]
    if (['if', 'for', 'while', 'switch', 'catch', 'function'].includes(name)) continue
    let depth = 0
    let started = false
    let end = lines.length - 1
    for (let j = i; j < lines.length; j += 1) {
      const clean = lines[j].replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '')
      for (const ch of clean) {
        if (ch === '{') { depth += 1; started = true }
        else if (ch === '}') depth -= 1
      }
      if (started && depth <= 0) { end = j; break }
    }
    if (!started) continue // single-line arrow without braces
    fns.push({ name, start: i + 1, end: end + 1, lines: end - i + 1, exported: /^\s*export\b/.test(line) })
    i = end
  }
  return fns
}

/** New-side line numbers touched by `git diff <base>`. */
export function changedLines(cwd, base = 'HEAD') {
  const diff = tryGit(cwd, ['diff', '-U0', base, '--', '.'])
  const map = new Map()
  let file = null
  for (const line of diff.split('\n')) {
    const fm = /^\+\+\+ b\/(.+)$/.exec(line)
    if (fm) { file = fm[1]; if (!map.has(file)) map.set(file, new Set()); continue }
    const hm = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hm && file) {
      const start = Number(hm[1])
      const count = hm[2] === undefined ? 1 : Number(hm[2])
      for (let n = start; n < start + Math.max(1, count); n += 1) map.get(file).add(n)
    }
  }
  return map
}

function coverageMentions(cwd, relFile, fnName) {
  const candidates = ['coverage/coverage-final.json', 'coverage/lcov.info']
  for (const rel of candidates) {
    const full = path.join(cwd, rel)
    if (!existsSync(full)) continue
    const text = readFileSync(full, 'utf8')
    if (rel.endsWith('.json')) {
      try {
        const data = JSON.parse(text)
        const key = Object.keys(data).find((k) => k.replace(/\\/g, '/').endsWith(relFile))
        if (key && data[key]?.fnMap) {
          return Object.values(data[key].fnMap).some((f) => f.name === fnName && data[key].f?.[f.name] !== undefined)
        }
      } catch { /* ignore */ }
    } else if (text.includes(relFile) && text.includes(`FN:`) && text.includes(fnName)) {
      return true
    }
  }
  return false
}

export function scanGap(cwd, options = {}) {
  const base = options.base || 'HEAD'
  const staged = options.staged === true
  let changed = staged ? parseStaged(cwd) : changedLines(cwd, base)
  let scopeFiles = [...changed.keys()].filter((f) => SRC_RE.test(f) && !TEST_RE.test(f))
  if (options.path) {
    const rel = path.relative(cwd, path.resolve(cwd, options.path)).split(path.sep).join('/')
    scopeFiles = [rel]
    changed = new Map([[rel, null]])
  }
  const testTexts = listTestFiles(cwd).map((f) => ({ file: path.relative(cwd, f).split(path.sep).join('/'), text: readFileSync(f, 'utf8') }))
  const results = []
  for (const rel of scopeFiles) {
    const full = path.resolve(cwd, rel)
    let text
    try { text = readFileSync(full, 'utf8') } catch { continue }
    const lines = changed.get(rel)
    const fns = parseFunctions(text).filter((f) => !lines || [...lines].some((n) => n >= f.start && n <= f.end))
    for (const fn of fns) {
      const inTestFile = testTexts.find((t) => new RegExp(`\\b${fn.name}\\b`).test(t.text))
      const inCoverage = coverageMentions(cwd, rel, fn.name)
      results.push({ file: rel, name: fn.name, line: fn.start, exported: fn.exported, hasTest: Boolean(inTestFile || inCoverage), evidence: inTestFile ? inTestFile.file : inCoverage ? 'coverage' : null })
    }
  }
  const gaps = results.filter((r) => !r.hasTest)
  return { base, staged, framework: frameworkOf(cwd), functions: results, gaps, covered: results.length - gaps.length }
}

function parseStaged(cwd) {
  const map = new Map()
  const diff = tryGit(cwd, ['diff', '--cached', '-U0'])
  let file = null
  for (const line of diff.split('\n')) {
    const fm = /^\+\+\+ b\/(.+)$/.exec(line)
    if (fm) { file = fm[1]; if (!map.has(file)) map.set(file, new Set()); continue }
    const hm = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hm && file) {
      const start = Number(hm[1])
      const count = hm[2] === undefined ? 1 : Number(hm[2])
      for (let n = start; n < start + Math.max(1, count); n += 1) map.get(file).add(n)
    }
  }
  return map
}

export function formatScan(scan) {
  const lines = [`## Test Gap Scan (base: ${scan.staged ? 'staged' : scan.base}, framework: ${scan.framework})`]
  lines.push('')
  if (!scan.functions.length) {
    lines.push('No changed functions found. Nothing to fill.')
    return lines.join('\n')
  }
  lines.push(`${scan.functions.length} changed function(s): ${scan.covered} covered, **${scan.gaps.length} without tests**.`)
  lines.push('')
  lines.push('| function | where | test exists |')
  lines.push('| --- | --- | --- |')
  for (const r of scan.functions) lines.push(`| ${r.name} | ${r.file}:${r.line} | ${r.hasTest ? `✅ ${r.evidence}` : '❌ missing'} |`)
  if (scan.gaps.length) lines.push('', `Next: test_gap_generate with functions: ${scan.gaps.map((g) => g.name).join(', ')}`)
  lines.push('', 'If Test Gap saved you a regression, ⭐ github.com/liuhange789/dsh-test-gap')
  return lines.join('\n')
}

export function generateTests(cwd, functions, framework, write = true) {
  const fw = framework || frameworkOf(cwd)
  const scan = functions?.length ? null : scanGap(cwd, {})
  const targets = functions?.length
    ? functions.map((name) => {
        const found = scanGap(cwd, {}).functions.find((f) => f.name === name)
        return found ?? { name, file: 'src/unknown.js', line: 0, exported: true }
      })
    : scan.gaps
  if (!targets.length) return { framework: fw, files: [], markdown: 'No uncovered changed functions to generate tests for. Run test_gap_scan first.' }
  const byFile = new Map()
  for (const t of targets) {
    if (!byFile.has(t.file)) byFile.set(t.file, [])
    byFile.get(t.file).push(t)
  }
  const generated = []
  for (const [rel, fns] of byFile) {
    const importPath = toImport(rel)
    const lines = []
    if (fw === 'vitest') lines.push(`import { describe, it, expect } from 'vitest'`)
    else if (fw === 'jest') { /* globals */ }
    else lines.push(`import test from 'node:test'`, `import assert from 'node:assert/strict'`)
    const names = fns.map((f) => f.name)
    lines.push(`import { ${names.join(', ')} } from '${importPath}'`, '')
    if (fw === 'vitest') lines.push(`describe('${rel}', () => {`)
    for (const fn of fns) {
      if (fw === 'vitest') {
        lines.push(`  it('${fn.name} is exported and callable', () => {`, `    expect(typeof ${fn.name}).toBe('function')`, `    // TODO: call ${fn.name} with real inputs and assert the result`, '  })')
      } else if (fw === 'jest') {
        lines.push(`test('${fn.name} is exported and callable', () => {`, `  expect(typeof ${fn.name}).toBe('function')`, `  // TODO: call ${fn.name} with real inputs and assert the result`, '})', '')
      } else {
        lines.push(`test('${fn.name} is exported and callable', () => {`, `  assert.equal(typeof ${fn.name}, 'function')`, `  // TODO: call ${fn.name} with real inputs and assert the result`, '})', '')
      }
    }
    if (fw === 'vitest') lines.push('})')
    const name = path.basename(rel).replace(/\.[^.]+$/, '')
    const outRel = `tests/generated/${name}.test.js`
    const outFull = path.join(cwd, outRel)
    if (write) {
      mkdirSync(path.dirname(outFull), { recursive: true })
      if (existsSync(outFull)) copyFileSync(outFull, `${outFull}.bak`)
      writeFileSync(outFull, lines.join('\n') + '\n', 'utf8')
    }
    generated.push({ file: outRel, functions: names, content: lines.join('\n') })
  }
  const md = [
    `## Generated tests (${fw}) — ${generated.length} file(s), ${targets.length} function(s)`,
    '',
    'Source files are not modified. Generated files land in `tests/generated/`.',
    '',
    ...generated.flatMap((g) => [`### ${g.file}`, '```js', g.content, '```', '']),
    'Run them with test_gap_run (only generated tests are executed).',
  ].join('\n')
  return { framework: fw, files: generated.map((g) => g.file), markdown: write ? md : `${md}\n\n(dry run: write=false, nothing written)` }
}

function toImport(rel) {
  const noExt = rel.replace(/\.[^.]+$/, '')
  return `../../${noExt}.js`
}

export function runGenerated(cwd, files = []) {
  const generatedDir = path.join(cwd, 'tests', 'generated')
  let targets = files?.length ? files.map((f) => path.resolve(cwd, f)) : []
  if (!targets.length && existsSync(generatedDir)) {
    targets = readdirSync(generatedDir).filter((f) => f.endsWith('.test.js')).map((f) => path.join(generatedDir, f))
  }
  if (!targets.length) return { ok: false, output: 'No generated test files found. Run test_gap_generate first.' }
  const run = spawnSync(process.execPath, ['--test', ...targets], { cwd, encoding: 'utf8', timeout: 120000, windowsHide: true })
  return { ok: run.status === 0, files: targets.map((t) => path.relative(cwd, t).split(path.sep).join('/')), output: `${run.stdout ?? ''}\n${run.stderr ?? ''}`.trim().slice(-2500) }
}