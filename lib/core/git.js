import { execFileSync } from 'node:child_process'

export function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 })
}

export function tryGit(cwd, args) {
  try {
    return git(cwd, args)
  } catch {
    return ''
  }
}

export function isRepo(cwd) {
  return tryGit(cwd, ['rev-parse', '--is-inside-work-tree']).trim() === 'true'
}