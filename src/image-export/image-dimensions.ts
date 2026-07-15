export type RasterDimensions = {width: number; height: number}

export function readRasterDimensions(bytes: Uint8Array): RasterDimensions | null {
    return readPngDimensions(bytes) || readJpegDimensions(bytes) || readGifDimensions(bytes) || readWebpDimensions(bytes)
}

function readPngDimensions(bytes: Uint8Array) {
    if (bytes.length < 24 || !matches(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return null
    return validDimensions(readUint32(bytes, 16), readUint32(bytes, 20))
}

function readJpegDimensions(bytes: Uint8Array) {
    if (bytes.length < 10 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
    let offset = 2
    while (offset + 8 < bytes.length) {
        if (bytes[offset] !== 0xff) {
            offset += 1
            continue
        }
        while (bytes[offset] === 0xff) offset += 1
        const marker = bytes[offset]
        offset += 1
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
        if (offset + 1 >= bytes.length) return null
        const length = (bytes[offset] << 8) | bytes[offset + 1]
        if (length < 2 || offset + length > bytes.length) return null
        if (isJpegStartOfFrame(marker) && length >= 7) {
            return validDimensions(
                (bytes[offset + 5] << 8) | bytes[offset + 6],
                (bytes[offset + 3] << 8) | bytes[offset + 4],
            )
        }
        offset += length
    }
    return null
}

function readGifDimensions(bytes: Uint8Array) {
    if (bytes.length < 10 || String.fromCharCode(...bytes.slice(0, 3)) !== 'GIF') return null
    return validDimensions(bytes[6] | (bytes[7] << 8), bytes[8] | (bytes[9] << 8))
}

function readWebpDimensions(bytes: Uint8Array) {
    if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null
    const kind = ascii(bytes, 12, 4)
    if (kind === 'VP8X') {
        return validDimensions(1 + readUint24LittleEndian(bytes, 24), 1 + readUint24LittleEndian(bytes, 27))
    }
    if (kind === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        return validDimensions(
            (bytes[26] | (bytes[27] << 8)) & 0x3fff,
            (bytes[28] | (bytes[29] << 8)) & 0x3fff,
        )
    }
    if (kind === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
        return validDimensions(
            1 + bytes[21] + ((bytes[22] & 0x3f) << 8),
            1 + ((bytes[22] >> 6) | (bytes[23] << 2) | ((bytes[24] & 0x0f) << 10)),
        )
    }
    return null
}

function isJpegStartOfFrame(marker: number) {
    return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
}

function matches(bytes: Uint8Array, signature: number[]) {
    return signature.every((value, index) => bytes[index] === value)
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
    return String.fromCharCode(...bytes.slice(offset, offset + length))
}

function readUint32(bytes: Uint8Array, offset: number) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function readUint24LittleEndian(bytes: Uint8Array, offset: number) {
    return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
}

function validDimensions(width: number, height: number) {
    return width > 0 && height > 0 ? {width, height} : null
}
