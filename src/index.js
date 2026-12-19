import { createLogger, registerCommand, registerTool, workspacePath } from './kit/host.js'
import { formatScan, generateTests, runGenerated, scanGap } from './core/gap.js'
import { isRepo } from './core/git.js'

export const name = 'dsh-test-gap'
export const inject = ['tools', 'commands']

const cwdOf = (exec) => exec?.agent?.workspace?.path ?? exec?.agent?.cwd ?? exec?.cwd ?? process.cwd()

export function apply(ctx) {
  const log = createLogger(ctx, name)
  const disposers = []

  disposers.push(
    registerTool(ctx, {
      name: 'test_gap_scan',
      description:
        'Find functions you changed (git diff against base, staged changes, or a single path) that have no test yet — checks test files for the function name and reads coverage output when present. Read-only.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          base: { type: 'string', description: 'Git ref to compare against (default HEAD)' },
          staged: { type: 'boolean', description: 'Use staged changes instead of the working diff' },
          path: { type: 'string', description: 'Restrict the scan to one source file' },
        },
      },
      async execute(args, exec) {
        const cwd = cwdOf(exec)
        if (!args.path && !isRepo(cwd)) throw new Error(`Not a git repository: ${cwd}`)
        const scan = scanGap(cwd, { base: args.base, staged: args.staged === true, path: args.path })
        log.info(`test_gap_scan: ${scan.gaps.length} gap(s) of ${scan.functions.length} changed function(s)`)
        return formatScan(scan)
      },
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'test_gap_generate',
      description:
        'Generate skeleton tests (node:test / vitest / jest) for uncovered changed functions and write them to tests/generated/ (never modifies source). Pass write=false for a dry run.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          functions: { type: 'array', items: { type: 'string' }, description: 'Function names to generate tests for; empty = all uncovered changed functions' },
          framework: { type: 'string', enum: ['node:test', 'vitest', 'jest'], description: 'Test framework (auto-detected when omitted)' },
          write: { type: 'boolean', description: 'Write files to tests/generated/ (default true); false = preview only' },
        },
      },
      async execute(args, exec) {
        const cwd = cwdOf(exec)
        const result = generateTests(cwd, args.functions, args.framework, args.write !== false)
        return result.markdown
      },
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'test_gap_run',
      description: 'Run ONLY the generated tests under tests/generated/ (or the given files) with node --test and return the pass/fail output.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          files: { type: 'array', items: { type: 'string' }, description: 'Specific generated test files; empty = all tests/generated/*.test.js' },
        },
      },
      async execute(args, exec) {
        const cwd = cwdOf(exec)
        const res = runGenerated(cwd, args.files)
        return `${res.ok ? '## ✅ Generated tests passed' : '## ❌ Generated tests failed'}\n\nFiles: ${(res.files ?? []).join(', ') || '(none)'}\n\n\`\`\`\n${res.output}\n\`\`\``
      },
    }),
  )

  disposers.push(
    registerCommand(ctx, {
      name: 'test-gap',
      description: 'Show changed functions missing tests. /test-gap [scan|generate [names]|run]',
      input: '[scan|generate|run] [base|function names]',
      handler: async (raw, invocation) => {
        const cwd = workspacePath(invocation)
        const parts = String(raw ?? '').split(/\s+/).filter(Boolean)
        const sub = parts[0] ?? 'scan'
        if (sub === 'generate') {
          const names = parts.slice(1).filter((p) => !p.startsWith('--'))
          const preview = parts.includes('--dry')
          const res = generateTests(cwd, names.length ? names : undefined, undefined, !preview)
          return res.markdown.split('\n').slice(0, 8).join('\n')
        }
        if (sub === 'run') {
          const res = runGenerated(cwd, parts.slice(1))
          return `${res.ok ? '✅ passed' : '❌ failed'}: ${(res.files ?? []).join(', ')}\n${res.output.slice(-800)}`
        }
        if (!isRepo(cwd)) throw new Error(`Not a git repository: ${cwd}`)
        const scan = scanGap(cwd, { base: sub === 'scan' ? (parts[1] ?? 'HEAD') : sub })
        return formatScan(scan)
      },
    }),
  )

  return () => {
    for (const dispose of disposers) {
      try { dispose?.() } catch { /* best effort */ }
    }
  }
}