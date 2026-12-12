import { mkdirSync } from 'fs'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'path'
import { diskStorage } from 'multer'

/** Directory multer fills while the request body is still arriving. */
export function incomingUploadDir(): string {
  const dir = join(resolve(process.env.UPLOAD_DIR || './uploads'), 'incoming')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Stream the body to disk. The process does not keep a second copy of the file. */
export function incomingUploadStorage() {
  return diskStorage({
    destination: (_req, _file, callback) => {
      try { callback(null, incomingUploadDir()) }
      catch (error) { callback(error as Error, '') }
    },
    filename: (_req, _file, callback) => callback(null, randomUUID()),
  })
}
