// PNG → LC-lijnen naar Toshiba B-472 over COM (zonder Python).
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { esc, stuurJob } from './toshiba-com.mjs'

const PITCH = '1050'
const MEDIA_W = '1000'
const MEDIA_H = '1000'
const ORIG_X = 20
const ORIG_Y = 20

function cacheMap() {
  const basis = process.env.LOCALAPPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Local')
  return join(basis, 'FMID', 'toshiba-cache')
}

function rijRuns(pix, rij, kolommen, drempel) {
  const runs = []
  let x = 0
  while (x < kolommen) {
    while (x < kolommen && pix[rij * kolommen + x] >= drempel) x++
    if (x >= kolommen) break
    const x1 = x
    while (x < kolommen && pix[rij * kolommen + x] < drempel) x++
    runs.push([x1, x])
  }
  return runs
}

async function pngNaarLc(pngPad, breedteMm, hoogteMm, stap01mm = 2, drempel = 160) {
  const stap = Math.max(1, Math.min(9, Number(stap01mm) || 2))
  const w01 = Math.max(10, Math.round(breedteMm * 10))
  const h01 = Math.max(10, Math.round(hoogteMm * 10))
  const kolommen = w01
  const rijen = Math.max(1, Math.ceil(h01 / stap))
  const { data } = await sharp(pngPad)
    .greyscale()
    .resize(kolommen, rijen, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const alle = []
  for (let r = 0; r < rijen; r++) alle.push(rijRuns(data, r, kolommen, drempel))

  const cmds = []
  let i = 0
  while (i < rijen) {
    const runs = alle[i]
    let dikte = stap
    let j = i + 1
    while (j < rijen && JSON.stringify(alle[j]) === JSON.stringify(runs) && dikte + stap <= 9) {
      dikte += stap
      j++
    }
    const y = ORIG_Y + i * stap + Math.floor(dikte / 2)
    if (y > 9999) break
    for (const [x1, x2] of runs) {
      const sx = Math.min(9999, ORIG_X + x1)
      const ex = Math.min(9999, ORIG_X + Math.max(x1 + 1, x2))
      cmds.push(`LC;${String(sx).padStart(4, '0')},${String(y).padStart(4, '0')},${String(ex).padStart(4, '0')},${String(y).padStart(4, '0')},0,${dikte}`)
    }
    i = j
  }
  return cmds
}

async function beeldBytes(pngPad, widthMm, heightMm, stap) {
  const sleutel = createHash('sha1')
    .update(await readFile(pngPad))
    .update(`|${widthMm}|${heightMm}|${stap}`)
    .digest('hex')
  const map = cacheMap()
  await mkdir(map, { recursive: true })
  const cachePad = join(map, `${sleutel}.bin`)
  try {
    return await readFile(cachePad)
  } catch {
    /* nieuw */
  }
  const cmds = await pngNaarLc(pngPad, widthMm, heightMm, stap)
  const delen = [esc(`D${PITCH},${MEDIA_W},${MEDIA_H}`), esc('C'), ...cmds.map((c) => esc(c))]
  const buf = Buffer.concat(delen)
  await writeFile(cachePad, buf)
  return buf
}

export async function drukPng({ pngPad, com, baud = 19200, copies = 1, widthMm = 96, heightMm = 98, stap = 2 }) {
  const n = Math.max(1, Math.min(500, Number(copies) || 1))
  const beeld = await beeldBytes(pngPad, Number(widthMm) || 96, Number(heightMm) || 98, Number(stap) || 2)
  const job = Buffer.concat([beeld, esc(`XS;I,${String(n).padStart(4, '0')},0002C3200`)])
  const uit = await stuurJob(com, baud, job)
  return { ...uit, copies: n, job: job.length }
}
