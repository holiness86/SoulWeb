const fs = require('node:fs/promises')
const path = require('node:path')

// Public URLs stay /uploads/...; only the physical storage location changes.
function createUploadStorage({ root, legacyRoot }) {
  if (!path.isAbsolute(root)) throw new Error('UPLOAD_DIR must be an absolute path')
  const directory = section => path.join(root, section)
  async function initialize() {
    await fs.mkdir(root, { recursive: true })
    await fs.access(root, fs.constants.W_OK)
    if (!legacyRoot || path.resolve(legacyRoot) === path.resolve(root)) return
    const marker = path.join(root, '.legacy-uploads-migrated-v1')
    try { await fs.access(marker); return } catch (err) { if (err.code !== 'ENOENT') throw err }
    async function copyDirectory(source, target) {
      const entries = await fs.readdir(source, { withFileTypes: true }).catch(err => {
        if (err.code === 'ENOENT') return []
        throw err
      })
      await fs.mkdir(target, { recursive: true })
      for (const entry of entries) {
        const from = path.join(source, entry.name), to = path.join(target, entry.name)
        if (entry.isDirectory()) await copyDirectory(from, to)
        else if (entry.isFile()) {
          // Never overwrite newer files already stored on the persistent volume.
          await fs.copyFile(from, to, fs.constants.COPYFILE_EXCL).catch(err => {
            if (err.code !== 'EEXIST') throw err
          })
        }
      }
    }
    await copyDirectory(legacyRoot, root)
    // Prevent deleted legacy uploads from reappearing on the next deployment.
    await fs.writeFile(marker, 'Legacy uploads copied successfully.\n', { flag: 'wx' }).catch(err => {
      if (err.code !== 'EEXIST') throw err
    })
  }
  return { root, directory, initialize }
}

const storage = createUploadStorage({
  root: process.env.UPLOAD_DIR || (process.platform === 'win32' ? path.join(__dirname, '.local/uploads') : '/files'),
  legacyRoot: path.join(__dirname, 'public/uploads')
})

module.exports = { ...storage, createUploadStorage }
