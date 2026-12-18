import { JpxImage } from 'jpeg2000'
import { PNG } from 'pngjs'

export function decodePortrait(bytes) {
  try {
    const image = new JpxImage()
    image.failOnCorruptedImage = true
    image.parse(bytes)
    const { width, height, componentsCount, tiles } = image
    if (!width || !height || width * height > 1_000_000 ||
        (componentsCount !== 1 && componentsCount !== 3)) return null

    const png = new PNG({ width, height })
    const left = Math.min(...tiles.map(tile => tile.left))
    const top = Math.min(...tiles.map(tile => tile.top))
    for (const tile of tiles) {
      const x = tile.left - left
      const y = tile.top - top
      if (x + tile.width > width || y + tile.height > height ||
          tile.items.length !== tile.width * tile.height * componentsCount) return null

      for (let row = 0; row < tile.height; row++) {
        for (let col = 0; col < tile.width; col++) {
          const pixel = ((y + row) * width + x + col) * 4
          const item = (row * tile.width + col) * componentsCount
          png.data[pixel] = tile.items[item]
          png.data[pixel + 1] = tile.items[item + (componentsCount === 3 ? 1 : 0)]
          png.data[pixel + 2] = tile.items[item + (componentsCount === 3 ? 2 : 0)]
          png.data[pixel + 3] = 255
        }
      }
    }

    return { mimeType: 'image/png', base64: PNG.sync.write(png).toString('base64') }
  } catch {
    return null
  }
}
