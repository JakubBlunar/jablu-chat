import { BadRequestException, Logger } from '@nestjs/common'
import * as fs from 'node:fs/promises'
import { probeVideo } from './video-metadata'
import { AttachmentType } from '../prisma-client'
import { MAX_IMAGE_PIXELS, UploadsService } from './uploads.service'

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  unlinkSync: jest.fn(),
}))
jest.mock('node:fs/promises', () => ({
  writeFile: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
  rename: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('sharp', () => {
  const instance = {
    resize: jest.fn().mockReturnThis(),
    rotate: jest.fn().mockReturnThis(),
    webp: jest.fn().mockReturnThis(),
    jpeg: jest.fn().mockReturnThis(),
    toFile: jest.fn().mockResolvedValue({ width: 800, height: 600 }),
    toBuffer: jest.fn().mockResolvedValue(Buffer.from('converted')),
    metadata: jest.fn().mockResolvedValue({ width: 800, height: 600 }),
  }
  const sharpFn = jest.fn().mockReturnValue(instance)
  return { __esModule: true, default: sharpFn, _instance: instance }
})

jest.mock('./video-metadata', () => ({ probeVideo: jest.fn() }))
jest.mock('ffprobe-static', () => ({ path: '/mock/ffprobe' }))

jest.mock('node:crypto', () => ({
  randomUUID: jest.fn(() => 'test-uuid')
}))

const mockConfig = {
  get: jest.fn((key: string, fallback?: any) => {
    if (key === 'UPLOAD_DIR') return '/tmp/uploads'
    if (key === 'MAX_UPLOAD_SIZE_MB') return 10
    return fallback
  })
}

function makeFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    buffer: Buffer.from('test-data'),
    originalname: 'photo.png',
    mimetype: 'image/png',
    size: 1024,
    fieldname: 'file',
    encoding: '7bit',
    stream: null as any,
    destination: '',
    filename: '',
    path: '',
    ...overrides,
  }
}

describe('UploadsService', () => {
  let service: UploadsService

  beforeEach(() => {
    jest.clearAllMocks()
    service = new UploadsService(mockConfig as any)
  })

  describe('getMaxSizeMb', () => {
    it('returns the configured max size', () => {
      expect(service.getMaxSizeMb()).toBe(10)
    })
  })

  describe('getUploadDir', () => {
    it('returns resolved upload directory', () => {
      expect(service.getUploadDir()).toContain('uploads')
    })
  })

  describe('saveAttachment', () => {
    it('removes originals and partial previews after a processing failure', async () => {
      const sharp = jest.requireMock('sharp')._instance
      sharp.toFile.mockRejectedValueOnce(Error('thumbnail failed'))
      await expect(service.saveAttachment(makeFile())).rejects.toThrow('thumbnail failed')
      expect(fs.unlink).toHaveBeenCalledTimes(2)
      expect(service.getWorkState().processing).toEqual({ active: 0, queued: 0 })
    })

    it('cleans up a completed preview if the upload was cancelled during processing', async () => {
      const abort = new AbortController()
      const sharp = jest.requireMock('sharp')._instance
      sharp.toFile.mockImplementationOnce(async () => { abort.abort(); return { width: 800, height: 600 } })
      await expect(service.saveAttachment(makeFile(), abort.signal)).rejects.toThrow()
      expect(fs.unlink).toHaveBeenCalledTimes(2)
    })

    it('removes a partially written original when asynchronous writing fails', async () => {
      ;(fs.writeFile as jest.Mock).mockRejectedValueOnce(Error('disk full'))
      await expect(service.saveAttachment(makeFile({ mimetype: 'application/pdf', originalname: 'a.pdf' }))).rejects.toThrow('disk full')
      expect(fs.unlink).toHaveBeenCalledTimes(1)
    })
    it('keeps image processing to two slots', () => {
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
      new UploadsService(mockConfig as any)
      expect(log).toHaveBeenCalledWith('Image processing slots are 2')
      expect(service.getWorkState().processing).toEqual({ active: 0, queued: 0 })
      log.mockRestore()
    })

    it('reads a streamed upload from disk and caps the decode', async () => {
      const sharpFn = jest.requireMock('sharp').default as jest.Mock
      const file = makeFile({ path: '/tmp/uploads/incoming/photo.bin' })
      const result = await service.saveAttachment(file)

      expect(fs.writeFile).not.toHaveBeenCalled()
      expect(fs.rename).toHaveBeenCalledWith('/tmp/uploads/incoming/photo.bin', expect.stringContaining('test-uuid.png'))
      expect(sharpFn).toHaveBeenCalledWith('/tmp/uploads/incoming/photo.bin', expect.objectContaining({ limitInputPixels: MAX_IMAGE_PIXELS }))
      expect(sharpFn).toHaveBeenCalledWith(expect.stringContaining('test-uuid.png'), expect.objectContaining({ limitInputPixels: MAX_IMAGE_PIXELS }))
      expect(result.thumbnailUrl).toContain('_thumb.webp')
    })

    it('rejects an image above the pixel cap before sharp decodes it', async () => {
      const sharp = jest.requireMock('sharp')
      sharp._instance.metadata.mockResolvedValueOnce({ width: 20_000, height: 20_000 })
      const file = makeFile({ path: '/tmp/uploads/incoming/bomb.bin' })

      await expect(service.saveAttachment(file)).rejects.toThrow('too large')
      expect(sharp._instance.toFile).not.toHaveBeenCalled()
      expect(sharp._instance.toBuffer).not.toHaveBeenCalled()
      expect(fs.rename).not.toHaveBeenCalled()
      expect(fs.unlink).toHaveBeenCalledWith('/tmp/uploads/incoming/bomb.bin')
    })

    it('rejects files exceeding size limit', async () => {
      const file = makeFile({ size: 11 * 1024 * 1024 })

      await expect(service.saveAttachment(file)).rejects.toThrow(BadRequestException)
      await expect(service.saveAttachment(file)).rejects.toThrow('Max 10MB')
    })

    it('rejects disallowed MIME types', async () => {
      const file = makeFile({ mimetype: 'application/exe', originalname: 'virus.exe' })

      await expect(service.saveAttachment(file)).rejects.toThrow(BadRequestException)
      await expect(service.saveAttachment(file)).rejects.toThrow('not allowed')
    })

    it('falls back to extension-based MIME when mimetype is generic', async () => {
      const file = makeFile({ mimetype: 'application/octet-stream', originalname: 'image.png' })
      const result = await service.saveAttachment(file)

      expect(result.type).toBe(AttachmentType.image)
      expect(result.mimeType).toBe('image/png')
    })

    it('processes image files with dimensions and thumbnail', async () => {
      const file = makeFile({ mimetype: 'image/png' })
      const result = await service.saveAttachment(file)

      expect(result.type).toBe(AttachmentType.image)
      expect(result.width).toBe(800)
      expect(result.height).toBe(600)
      expect(result.thumbnailUrl).toContain('_thumb.webp')
      expect(result.thumbnailWidth).toBe(800)
      expect(result.thumbnailHeight).toBe(600)
      expect(result.url).toContain('test-uuid')
    })

    it('preserves animation for animated WebP and reserves oriented image dimensions', async () => {
      const mocked = jest.requireMock('sharp')._instance as { metadata: jest.Mock }
      mocked.metadata.mockResolvedValueOnce({ width: 800, height: 600, pages: 3 })
      const animated = await service.saveAttachment(makeFile({ mimetype: 'image/webp', originalname: 'moving.webp' }))
      expect(animated.type).toBe(AttachmentType.gif)
      expect(animated.thumbnailUrl).toBeNull()
      mocked.metadata.mockResolvedValueOnce({ width: 800, height: 600, orientation: 6 })
      const rotated = await service.saveAttachment(makeFile())
      expect([rotated.width, rotated.height]).toEqual([600, 800])
    })

    it('converts HEIC to JPEG', async () => {
      const file = makeFile({ mimetype: 'image/heic', originalname: 'photo.heic' })
      const result = await service.saveAttachment(file)

      expect(result.mimeType).toBe('image/jpeg')
      expect(result.url).toContain('.jpg')
    })

    it('classifies GIF correctly', async () => {
      const file = makeFile({ mimetype: 'image/gif', originalname: 'cat.gif' })
      const result = await service.saveAttachment(file)

      expect(result.type).toBe(AttachmentType.gif)
    })

    it('classifies video correctly', async () => {
      const ffMock = probeVideo as jest.Mock
      ffMock.mockResolvedValue({ streams: [{ codec_type: 'video', width: 1920, height: 1080 }] })

      const file = makeFile({ mimetype: 'video/mp4', originalname: 'clip.mp4' })
      const result = await service.saveAttachment(file)

      expect(result.type).toBe(AttachmentType.video)
      expect(result.width).toBe(1920)
      expect(result.height).toBe(1080)
    })

    it('returns null dimensions when ffprobe fails for video', async () => {
      const ffMock = probeVideo as jest.Mock
      ffMock.mockRejectedValue(new Error('ffprobe missing'))

      const file = makeFile({ mimetype: 'video/mp4', originalname: 'clip.mp4' })
      const result = await service.saveAttachment(file)

      expect(result.type).toBe(AttachmentType.video)
      expect(result.width).toBeNull()
      expect(result.height).toBeNull()
    })

    it('classifies non-media files as "file"', async () => {
      const file = makeFile({ mimetype: 'application/pdf', originalname: 'doc.pdf' })
      const result = await service.saveAttachment(file)

      expect(result.type).toBe(AttachmentType.file)
      expect(result.thumbnailUrl).toBeNull()
    })

    it('returns original filename', async () => {
      const file = makeFile({ originalname: 'my-photo.png' })
      const result = await service.saveAttachment(file)

      expect(result.filename).toBe('my-photo.png')
    })
  })

  describe('deleteFile', () => {
    const unlinkFile = fs.unlink as unknown as jest.Mock

    it('deletes a file within the upload directory', async () => {
      await service.deleteFile('/api/uploads/attachments/test.png')
      expect(unlinkFile).toHaveBeenCalled()
    })

    it('does NOT delete when path escapes upload directory', async () => {
      await service.deleteFile('/api/uploads/../../etc/passwd')
      expect(unlinkFile).not.toHaveBeenCalled()
    })

    it('does not throw when file does not exist', async () => {
      unlinkFile.mockRejectedValueOnce(new Error('ENOENT'))
      await expect(service.deleteFile('/api/uploads/attachments/missing.png')).resolves.toBeUndefined()
    })
  })
})
