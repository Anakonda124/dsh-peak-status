// Copies the shipped halves from src/ to lib/, which is what package.json
// exports. `lib` stays committed so a linked checkout works without a build.
import { copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

await mkdir(join(root, 'lib'), { recursive: true })
for (const name of ['index.js', 'client.js']) {
  await copyFile(join(root, 'src', name), join(root, 'lib', name))
  console.log('built lib/' + name)
}
