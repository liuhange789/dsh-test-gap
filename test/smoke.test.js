import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, name, inject } from '../src/index.js'
import { frameworkOf, generateTests, runGenerated, scanGap } from '../src/core/gap.js'

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })

function mockCtx() {
  const tools = new Map()
  const commands = new Map()
  return {
    tools, commands,
    ctx: {
      log() {},
      tools: { register: (d) => { tools.set(d.name, d); return () => tools.delete(d.name) } },
      commands: { register: (d) => { commands.set(d.name, d); return () => commands.delete(d.name) } },
    },
  }
}

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-test-gap-'))
  git(dir, 'init', '-b', 'main')
  git(dir, 'config', 'user.email', 'test@example.com')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'commit.gpgsign', 'false')
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'fx', version: '1.0.0', type: 'module' }))
  await writeFile(path.join(dir, 'src', 'calc.js').replace('src/calc.js', 'calc.js'), 'export function add(a, b) {\n  return a + b\n}\nexport function mul(a, b) {\n  return a * b\n}\n').catch(async () => {
    await import('node:fs/promises').then((fs) => fs.mkdir(path.join(dir, 'src'), { recursive: true }))
    await writeFile(path.join(dir, 'src', 'calc.js'), 'export function add(a, b) {\n  return a + b\n}\nexport function mul(a, b) {\n  return a * b\n}\n')
  })
  await writeFile(path.join(dir, 'calc.test.js'), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { add } from './src/calc.js'\ntest('add', () => assert.equal(add(1, 2), 3))\n")
  await writeFile(path.join(dir, 'src', 'calc.js'), 'export function add(a, b) {\n  return a + b\n}\nexport function mul(a, b) {\n  return a * b\n}\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-m', 'init')
  // Uncommitted change touching both functions
  await writeFile(path.join(dir, 'src', 'calc.js'), 'export function add(a, b) {\n  const s = a + b\n  return s\n}\nexport function mul(a, b) {\n  const p = a * b\n  return p\n}\n')
  return dir
}

test('plugin contract: 3 tools + 1 command', () => {
  const { ctx, tools, commands } = mockCtx()
  const dispose = apply(ctx)
  assert.equal(name, 'dsh-test-gap')
  assert.deepEqual([...inject].sort(), ['commands', 'tools'])
  assert.deepEqual([...tools.keys()].sort(), ['test_gap_generate', 'test_gap_run', 'test_gap_scan'])
  assert.deepEqual([...commands.keys()], ['test-gap'])
  dispose()
  assert.equal(tools.size, 0)
})

test('scanGap: "add" is covered by the test file, "mul" is a gap', async () => {
  const dir = await fixture()
  try {
    assert.equal(frameworkOf(dir), 'node:test')
    const scan = scanGap(dir, {})
    const names = scan.functions.map((f) => f.name)
    assert.ok(names.includes('add') && names.includes('mul'))
    const add = scan.functions.find((f) => f.name === 'add')
    const mul = scan.functions.find((f) => f.name === 'mul')
    assert.equal(add.hasTest, true)
    assert.equal(add.evidence, 'calc.test.js')
    assert.equal(mul.hasTest, false)
    assert.deepEqual(scan.gaps.map((g) => g.name), ['mul'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('generateTests writes tests/generated without touching source and runGenerated passes', async () => {
  const dir = await fixture()
  try {
    const before = await readFile(path.join(dir, 'src', 'calc.js'), 'utf8')
    const res = generateTests(dir, undefined, 'node:test', true)
    assert.equal(res.framework, 'node:test')
    assert.ok(res.files.includes('tests/generated/calc.test.js'))
    const written = await readFile(path.join(dir, 'tests', 'generated', 'calc.test.js'), 'utf8')
    assert.match(written, /import \{ mul \} from '\.\.\/\.\.\/src\/calc\.js'/)
    assert.match(written, /typeof mul/)
    assert.equal(await readFile(path.join(dir, 'src', 'calc.js'), 'utf8'), before, 'source file must be untouched')
    assert.ok(existsSync(path.join(dir, 'tests', 'generated', 'calc.test.js')))
    const run = runGenerated(dir, [])
    assert.equal(run.ok, true, run.output)
    assert.deepEqual(run.files, ['tests/generated/calc.test.js'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('dry run (write=false) previews a vitest template and writes nothing', async () => {
  const dir = await fixture()
  try {
    const res = generateTests(dir, ['mul'], 'vitest', false)
    assert.match(res.markdown, /from 'vitest'/)
    assert.match(res.markdown, /expect\(typeof mul\)\.toBe\('function'\)/)
    assert.ok(!existsSync(path.join(dir, 'tests')), 'dry run must not create tests/')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('/test-gap command scans and lists mul as missing', async () => {
  const dir = await fixture()
  try {
    const { ctx, commands } = mockCtx()
    apply(ctx)
    const res = await commands.get('test-gap').handler({ rawInput: 'scan', agent: { cwd: dir } })
    assert.equal(res.kind, 'success')
    assert.match(res.text, /mul/)
    assert.match(res.text, /❌ missing/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})