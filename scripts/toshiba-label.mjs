// Snel ANBO-label (familie klassiek) naar Toshiba B-472 over COM — puur Node.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { esc, stuurJob } from './toshiba-com.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FOTO_MAP = join(ROOT, 'public', 'labels', 'foto')

const ORIG = 20
const PITCH = '1050'
const MEDIA_W = '1000'
const MEDIA_H = '1000'

const OX = 4.0 - 11.6 - 0.3
const OY = -2.2
const ADRES_EXTRA_X = 9.5
const ADRES_EXTRA_Y = 1.7
const KOLOM_EXTRA_X = 11.0

const KLEIN_VERGROTING = '1,15'
const KLEIN_MM = 1.6 * 1.5
const GROOT_MM = 3.0
const DENSITY = 7
const TEKENING_DREMPEL = 120

const Y = [0]
for (const pt of [18, 19.5, 24, 6, 15.75, 15.75, 15.75, 18.75, 12.75, 12.75, 12.75, 12.75, 12.75, 12.75, 10.5, 27.75, 10.5]) {
  Y.push(Y[Y.length - 1] + (pt * 25.4) / 72)
}

const ADRES = 'Loswal 5 4271 BA Dussen Tel: +31 (0)416-392233 Email: Info@fmid.nl'

function d01(mm) {
  return Math.max(0, Math.min(9999, Math.round(ORIG + mm * 10)))
}

function schoon(tekst) {
  return String(tekst ?? '')
    .replace(/\n/g, ' ')
    .replace(/\x00/g, '')
    .trim()
}

class Job {
  constructor() {
    this.delen = []
    this.pc = 0
    this.pv = 0
  }

  lijn(x1, y1, x2, y2, dikte01) {
    const d = Math.max(1, Math.min(9, dikte01))
    // Binnen het D-gebied houden (breedte/dikte meegerekend), anders LC-fout.
    const clamp = (v) => Math.max(d, Math.min(9999 - d, v))
    const xa = clamp(d01(x1))
    const ya = clamp(d01(y1))
    const xb = clamp(d01(x2))
    const yb = clamp(d01(y2))
    if (xa === xb && ya === yb) return
    this.delen.push(
      esc(
        `LC;${xa.toString().padStart(4, '0')},${ya.toString().padStart(4, '0')},${xb.toString().padStart(4, '0')},${yb.toString().padStart(4, '0')},0,${d}`
      )
    )
  }

  tekst(x, top, tekst, { extraKlein = false } = {}) {
    tekst = schoon(tekst)
    if (!tekst) return
    const mag = extraKlein ? '1,1' : KLEIN_VERGROTING
    const cap = extraKlein ? 1.6 : KLEIN_MM
    const basis = top + cap
    this.delen.push(
      esc(
        `PC${String(this.pc).padStart(3, '0')};${d01(x).toString().padStart(4, '0')},${d01(basis).toString().padStart(4, '0')},${mag},G,00,B=${tekst}`
      )
    )
    this.pc += 1
  }

  vet(x, top, tekst, capMm) {
    tekst = schoon(tekst)
    if (!tekst) return
    const hoogte = Math.round((capMm / 0.745) * 10)
    const basis = top + capMm
    this.delen.push(
      esc(
        `PV${String(this.pv).padStart(2, '0')};${d01(x).toString().padStart(4, '0')},${d01(basis).toString().padStart(4, '0')},${String(hoogte).padStart(4, '0')},${String(hoogte).padStart(4, '0')},B,00,B=${tekst}`
      )
    )
    this.pv += 1
  }

  bytes() {
    return Buffer.concat(this.delen)
  }
}

// Printereigen Code 128 (XB/RB): streepbreedtes vallen precies op de 8 dots/mm
// van de kop. Zelf getekende LC-lijnen (0,1 mm) gaven ongelijke strepen die de
// scanner niet las.
const BARCODE_MODULE_DOTS = 8
// Gemeten op de B-472: 13 cijfers bij 5 dots = 47 mm breed (123 modules).
const MM_PER_MODULE_DOT = 47 / (123 * 5)

function code128ModulesAuto(waarde) {
  if (/^\d+$/.test(waarde)) {
    const paren = Math.floor(waarde.length / 2)
    const oneven = waarde.length % 2
    return 11 + paren * 11 + oneven * 22 + 11 + 13
  }
  return 11 + waarde.length * 11 + 11 + 13
}

function streepjescode(job, waarde, midden, top, hoogte) {
  const breedte = code128ModulesAuto(waarde) * BARCODE_MODULE_DOTS * MM_PER_MODULE_DOT
  const x = d01(midden - breedte / 2)
  const y = d01(top)
  const h = Math.max(1, Math.min(1000, Math.round(hoogte * 10)))
  job.delen.push(
    esc(
      `XB00;${String(x).padStart(4, '0')},${String(y).padStart(4, '0')},9,3,${String(BARCODE_MODULE_DOTS).padStart(2, '0')},0,${String(h).padStart(4, '0')},+0000000000,000,0,00`
    ),
    esc(`RB00;${waarde}`)
  )
}

async function tekening(job, pad, x0, top, breedte, hoogte) {
  if (!existsSync(pad)) return
  const kol = Math.round(breedte * 10)
  const rij = Math.round(hoogte * 10)
  const { data, info } = await sharp(pad)
    .greyscale()
    .resize(kol, rij, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const a = new Uint8Array(info.width * info.height)
  for (let i = 0; i < a.length; i++) a[i] = data[i] < TEKENING_DREMPEL ? 1 : 0

  const at = (x, y) => a[y * kol + x]
  const clear = (x0c, y0c, x1c, y1c) => {
    for (let y = y0c; y < y1c; y++) for (let x = x0c; x < x1c; x++) a[y * kol + x] = 0
  }
  const rijZwart = (y, x0c, x1c) => {
    for (let x = x0c; x < x1c; x++) if (!at(x, y)) return false
    return true
  }
  const kolZwart = (x, y0c, y1c) => {
    for (let y = y0c; y < y1c; y++) if (!at(x, y)) return false
    return true
  }

  for (let y = 0; y < rij; y++) {
    for (let x = 0; x < kol; x++) {
      if (!at(x, y)) continue
      let xe = x
      while (xe < kol && at(xe, y)) xe++
      let ye = y
      while (ye < rij && at(x, ye)) ye++
      if (xe - x >= ye - y) {
        let t = 1
        while (t < 9 && y + t < rij && rijZwart(y + t, x, xe)) t++
        clear(x, y, xe, y + t)
        const ym = top + (y + t / 2) / 10
        job.lijn(x0 + x / 10, ym, x0 + xe / 10, ym, t)
      } else {
        let t = 1
        while (t < 9 && x + t < kol && kolZwart(x + t, y, ye)) t++
        clear(x, y, x + t, ye)
        const xm = x0 + (x + t / 2) / 10
        job.lijn(xm, top + y / 10, xm, top + ye / 10, t)
      }
    }
  }
}

async function bouwKlassiek(label) {
  const job = new Job()
  const ox = OX
  const oy = OY

  job.tekst(ox + 1 + ADRES_EXTRA_X, Y[2] + ADRES_EXTRA_Y + oy, ADRES)

  ;[
    ['Type:', label.type],
    ['Artikel nr.:', label.artNr],
    ['Qty.:', label.aantal],
  ].forEach(([naam, waarde], i) => {
    const top = Y[4 + i] + 0.4 + oy
    job.vet(ox + 8, top, naam, GROOT_MM)
    job.vet(ox + 36 + KOLOM_EXTRA_X, top, waarde, GROOT_MM)
  })

  const foto = schoon(label.foto)
  if (foto && foto !== '0') {
    const fotoTop = Y[7] + 4.0
    await tekening(job, join(FOTO_MAP, foto), ox + 10, fotoTop + oy, 26.0, Y[13] + 0.9 - fotoTop)
  }

  const nu = new Date()
  const bn = `BN ${String(nu.getFullYear()).slice(2)}-${String(nu.getMonth() + 1).padStart(2, '0')}`
  job.tekst(ox + 10, Y[13] + 1.0 + oy, bn, { extraKlein: true })

  ;['nl1', 'nl2', 'en1', 'en2', 'de1', 'de2'].forEach((sleutel, i) => {
    job.tekst(ox + 40 + KOLOM_EXTRA_X, Y[8 + i] + 0.3 + oy, label[sleutel])
  })

  job.lijn(ox + 6, Y[14] + 1.6 + oy, ox + 90, Y[14] + 1.6 + oy, 2)
  const barcode = schoon(label.barcode)
  if (barcode) {
    streepjescode(job, barcode, ox + 46, Y[15] + 0.3 + oy, Y[16] - Y[15] - 1.0)
  }
  job.lijn(ox + 6, Y[16] + 3.4 + oy, ox + 90, Y[16] + 3.4 + oy, 2)
  if (barcode) {
    // Schatting: Helvetica-cijfer ≈ 0,95 mm breed bij 1× (hoofdletter 1,6 mm).
    const breedteMm = barcode.length * 0.95
    job.tekst(ox + 48 - breedteMm / 2, Y[16] + 0.5 + oy, barcode)
  }

  return job.bytes()
}

export async function drukKlassiek({ label, com = 'COM5', baud = 19200, copies = 1, density = DENSITY }) {
  const n = Math.max(1, Math.min(500, Number(copies) || 1))
  const dens = Math.max(0, Math.min(10, Number(density) || DENSITY))
  const job = Buffer.concat([
    esc(`D${PITCH},${MEDIA_W},${MEDIA_H}`),
    esc(`AY;+${String(dens).padStart(2, '0')},0`),
    esc('C'),
    await bouwKlassiek(label),
    esc(`XS;I,${String(n).padStart(4, '0')},0002C3200`),
  ])
  const uit = await stuurJob(com, baud, job)
  return { ...uit, copies: n, baud: Number(baud) || 19200, job: job.length }
}
