/**
 * 进程内测试入口。
 *
 * 为什么不用 `node --test tests/`：受限环境（Windows 沙箱）下测试运行器为每个文件
 * 派生子进程，会出现 spawn EPERM。这里改为在当前进程内依次 import 各测试文件，
 * 让 node:test 在同一个 root 里调度全部用例——行为一致，且没有子进程。
 *
 * 用法：node tests/run-all.mjs
 */

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const here = import.meta.dirname

const files = (await readdir(here))
  .filter(name => name.endsWith('.test.mjs'))
  .sort()

for (const name of files) {
  await import(pathToFileURL(join(here, name)).href)
}
