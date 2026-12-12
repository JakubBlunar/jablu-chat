import { Logger } from '@nestjs/common'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { UploadsService } from './uploads.service'

/** JPEG structure whose start-of-frame claims a huge canvas and has no scan data. */
function oversizedJpeg(width: number, height: number): Buffer {
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8]),
    Buffer.from([0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
    Buffer.from([
      0xFF, 0xC0, 0x00, 0x11, 0x08,
      (height >> 8) & 0xff, height & 0xff,
      (width >> 8) & 0xff, width & 0xff,
      0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    ]),
    Buffer.from([0xFF, 0xDA, 0x00, 0x0C, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3F, 0x00, 0xFF, 0xD9]),
  ])
}

describe('uploads streamed to disk', () => {
  let dir: string
  let service: UploadsService

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'jablu-uploads-'))
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    service = new UploadsService({ get: (key: string, fallback?: unknown) => key === 'UPLOAD_DIR' ? dir : fallback } as never)
    expect(log).toHaveBeenCalledWith('Image processing slots are 2')
    log.mockRestore()
  })

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('stores and thumbnails an image from the file sharp reads', async () => {
    const incoming = join(dir, 'incoming', 'photo.png')
    await sharp({ create: { width: 16, height: 8, channels: 3, background: { r: 20, g: 40, b: 60 } } })
      .png()
      .toFile(incoming)
    const size = (await stat(incoming)).size

    const saved = await service.saveAttachment({
      path: incoming, buffer: undefined as never, size, mimetype: 'image/png', originalname: 'photo.png',
      fieldname: 'file', encoding: '7bit', destination: '', filename: '', stream: null as never,
    })

    expect(saved.type).toBe('image')
    expect(saved.width).toBe(16)
    expect(saved.height).toBe(8)
    expect(saved.thumbnailWidth).toBeLessThanOrEqual(896)
    const thumbName = saved.thumbnailUrl?.split('/').pop()
    expect(thumbName).toBeTruthy()
    expect((await stat(join(dir, 'thumbnails', thumbName!))).size).toBeGreaterThan(0)
    await expect(stat(incoming)).rejects.toThrow()
    expect(service.getWorkState().processing).toEqual({ active: 0, queued: 0 })
  })

  it('rejects a huge pixel count from the header without decoding', async () => {
    const incoming = join(dir, 'incoming', 'bomb.jpg')
    await writeFile(incoming, oversizedJpeg(20_000, 20_000))
    const started = Date.now()

    await expect(service.saveAttachment({
      path: incoming, buffer: undefined as never, size: 64, mimetype: 'image/jpeg', originalname: 'bomb.jpg',
      fieldname: 'file', encoding: '7bit', destination: '', filename: '', stream: null as never,
    })).rejects.toThrow('too large')

    expect(Date.now() - started).toBeLessThan(2_000)
    await expect(stat(incoming)).rejects.toThrow()
    expect(service.getWorkState().processing).toEqual({ active: 0, queued: 0 })
  })
})
