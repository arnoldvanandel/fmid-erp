// Zet de barcodes uit "basissheet pcc verzenden.xlsm" op de artikelen.
//   tabblad brondata: EAN/GTIN per PCC-artikel (230001212 → PCC230001212 of
//                     het nummer zelf), met VE Karton (per doos) en VE Beutel (per zak)
//   tabblad Sheet1:   EAN per BON-artikel, met aantal per doos
// De EAN is de barcode op de doos (verzenden, palletbon). Bestaande gegevens
// worden nooit overschreven: alleen lege velden worden gevuld en de EAN komt
// bij barcodeCodes. Een EAN die al bij een ander artikel hoort, of die in het
// Excel bij twee artikelen staat, wordt overgeslagen en gemeld.
//
//   node scripts/importeer-pcc-barcodes.mjs "F:\Verzend documentatie\basissheet pcc verzenden.xlsm"            # telt alleen
//   node scripts/importeer-pcc-barcodes.mjs "F:\Verzend documentatie\basissheet pcc verzenden.xlsm" --schrijf  # schrijft

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import readXlsxFile from 'read-excel-file/node'

const SCHRIJVEN = process.argv.includes('--schrijf')
const BESTAND = process.argv.slice(2).find((a) => !a.startsWith('--'))
const PROJECT = 'fmid-erp-fc354'
const CLIENT_ID = '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com'
const CLIENT_SECRET = 'j9iVZfS8kkCEFUPaAeJV0sAi'
const MAX_TERM = 20

function woorden(tekst) {
  return String(tekst || '')
    .toLowerCase()
    .split(/[\s,;:()/\\+*"'[\]{}]+|(?<=\D)\.|\.(?=\D)/)
    .flatMap((w) => [w, ...w.split('-')])
    .map((w) => w.trim())
    .filter(Boolean)
}

function voorvoegsels(woord) {
  const w = woord.slice(0, MAX_TERM)
  const lijst = []
  for (let i = 1; i <= w.length; i++) lijst.push(w.slice(0, i))
  return lijst
}

function zoekTermen({ artikelnummer, naam, zoeknaam, barcode, barcodeDoos, barcodeZak, labels }) {
  const termen = new Set()
  const nummer = String(artikelnummer || '').toLowerCase().trim()
  for (const t of voorvoegsels(nummer)) termen.add(t)
  const extra = (labels || []).flatMap((l) => [l?.artNr, l?.id, l?.barcode, l?.type, l?.nl1])
  for (const w of [
    ...woorden(artikelnummer),
    ...woorden(naam),
    ...woorden(zoeknaam),
    ...woorden(barcode),
    ...woorden(barcodeDoos),
    ...woorden(barcodeZak),
    ...extra.flatMap(woorden),
  ]) {
    for (const t of voorvoegsels(w)) termen.add(t)
  }
  return [...termen]
}

function code(waarde) {
  return String(waarde ?? '').trim()
}

function sleutel(waarde) {
  return code(waarde).toLowerCase().replace(/\s+/g, '')
}

function decode(waarde) {
  if (!waarde) return undefined
  if ('stringValue' in waarde) return waarde.stringValue
  if ('integerValue' in waarde) return Number(waarde.integerValue)
  if ('doubleValue' in waarde) return waarde.doubleValue
  if ('booleanValue' in waarde) return waarde.booleanValue
  if ('nullValue' in waarde) return null
  if ('arrayValue' in waarde) return (waarde.arrayValue.values || []).map(decode)
  if ('mapValue' in waarde) {
    const obj = {}
    for (const [k, veld] of Object.entries(waarde.mapValue.fields || {})) obj[k] = decode(veld)
    return obj
  }
  return undefined
}

function encode(waarde) {
  if (waarde === null || waarde === undefined) return { nullValue: null }
  if (typeof waarde === 'string') return { stringValue: waarde }
  if (typeof waarde === 'boolean') return { booleanValue: waarde }
  if (typeof waarde === 'number') {
    return Number.isInteger(waarde) ? { integerValue: String(waarde) } : { doubleValue: waarde }
  }
  if (Array.isArray(waarde)) return { arrayValue: { values: waarde.map(encode) } }
  if (typeof waarde === 'object') {
    const fields = {}
    for (const [k, veld] of Object.entries(waarde)) fields[k] = encode(veld)
    return { mapValue: { fields } }
  }
  return { stringValue: String(waarde) }
}

async function token() {
  const cfg = JSON.parse(readFileSync(join(homedir(), '.config', 'configstore', 'firebase-tools.json'), 'utf8'))
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    refresh_token: cfg.tokens.refresh_token,
    grant_type: 'refresh_token',
  })
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body })
  const json = await res.json()
  if (!json.access_token) throw new Error(json.error_description || 'Geen toegang tot Firestore')
  return json.access_token
}

async function alleArtikelen(toegang) {
  const velden = [
    'artikelnummer',
    'naam',
    'zoeknaam',
    'barcode',
    'barcodeDoos',
    'barcodeZak',
    'barcodeCodes',
    'stuksPerDoos',
    'stuksPerZak',
    'labels',
  ]
  const mask = velden.map((v) => `mask.fieldPaths=${v}`).join('&')
  const basis = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/artikelen`
  const docs = []
  let pageToken = ''
  do {
    const url = `${basis}?pageSize=1000&${mask}${pageToken ? `&pageToken=${pageToken}` : ''}`
    const res = await fetch(url, { headers: { Authorization: `Bearer ${toegang}` } })
    const json = await res.json()
    if (!res.ok) throw new Error(json.error?.message || 'Artikelen lezen mislukt')
    for (const doc of json.documents || []) {
      const id = doc.name.split('/').pop()
      const artikel = {}
      for (const [k, veld] of Object.entries(doc.fields || {})) artikel[k] = decode(veld)
      docs.push({ id, name: doc.name, artikel })
    }
    pageToken = json.nextPageToken || ''
    process.stdout.write(`\r  gelezen ${docs.length}`)
  } while (pageToken)
  process.stdout.write('\n')
  return docs
}

function positief(v) {
  const n = Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : null
}

function isEan(v) {
  return /^\d{8,14}$/.test(code(v))
}

async function leesExcel(bestand) {
  if (!bestand) throw new Error('Geef het pad naar het Excel-bestand mee.')
  const bladen = await readXlsxFile(bestand)
  const blad = (naam) => bladen.find((b) => b.sheet.toLowerCase() === naam.toLowerCase())?.data || []
  const regels = []
  // brondata: twee kopregels (Duits/Engels en de eenheden).
  for (const r of blad('brondata').slice(2)) {
    const nummer = code(r[1])
    if (!nummer || !isEan(r[0])) continue
    regels.push({ bron: 'brondata', ean: code(r[0]), nummer, naam: code(r[3] || r[2]), perDoos: positief(r[6]), perZak: positief(r[7]) })
  }
  for (const r of blad('Sheet1').slice(1)) {
    const nummer = code(r[0])
    if (!nummer || !isEan(r[1])) continue
    regels.push({ bron: 'Sheet1', ean: code(r[1]), nummer, naam: '', perDoos: positief(r[2]), perZak: null })
  }
  return regels
}

function kandidaten(nummer) {
  const nr = code(nummer)
  const set = new Set([nr])
  if (!/^(PCC|BON)/i.test(nr)) set.add(`PCC${nr}`)
  return [...set]
}

function patchVoor(artikel, regel) {
  const codes = new Set((artikel.barcodeCodes || []).map(code).filter(Boolean))
  codes.add(regel.ean)
  const barcodeDoos = code(artikel.barcodeDoos) || regel.ean
  const barcodeZak = code(artikel.barcodeZak)
  codes.add(barcodeDoos)
  if (barcodeZak) codes.add(barcodeZak)
  const leeg = (v) => v === null || v === undefined || v === '' || Number(v) === 0
  const data = {
    barcode: code(artikel.barcode) || barcodeDoos || barcodeZak,
    barcodeDoos,
    barcodeZak,
    barcodeCodes: [...codes],
    stuksPerDoos: leeg(artikel.stuksPerDoos) ? regel.perDoos ?? artikel.stuksPerDoos ?? null : artikel.stuksPerDoos,
    stuksPerZak: leeg(artikel.stuksPerZak) ? regel.perZak ?? artikel.stuksPerZak ?? null : artikel.stuksPerZak,
  }
  data.zoek = zoekTermen({ ...artikel, ...data, labels: artikel.labels || [] })
  return data
}

function gewijzigd(oud, nieuw) {
  for (const v of ['barcode', 'barcodeDoos', 'barcodeZak', 'stuksPerDoos', 'stuksPerZak']) {
    if (String(oud[v] ?? '') !== String(nieuw[v] ?? '')) return true
  }
  const a = [...(oud.barcodeCodes || [])].map(String).sort().join('|')
  const b = [...(nieuw.barcodeCodes || [])].map(String).sort().join('|')
  return a !== b
}

const regels = await leesExcel(BESTAND)
const toegang = await token()
console.log(SCHRIJVEN ? 'Schrijven…' : 'Proef (niets schrijven)…')
const snap = await alleArtikelen(toegang)

const opNummer = new Map()
const opCode = new Map()
for (const doc of snap) {
  const k = sleutel(doc.artikel.artikelnummer)
  if (k) {
    if (!opNummer.has(k)) opNummer.set(k, [])
    opNummer.get(k).push(doc)
  }
  const a = doc.artikel
  for (const c of new Set([a.barcode, a.barcodeDoos, a.barcodeZak, ...(a.barcodeCodes || [])].map(code).filter(Boolean))) {
    if (!opCode.has(c)) opCode.set(c, new Set())
    opCode.get(c).add(doc.id)
  }
}

// Een EAN die in het Excel bij verschillende artikelnummers staat, is niet eenduidig.
const nummersPerEan = new Map()
for (const r of regels) {
  if (!nummersPerEan.has(r.ean)) nummersPerEan.set(r.ean, new Set())
  nummersPerEan.get(r.ean).add(sleutel(r.nummer))
}

const perDoc = new Map() // doc.id -> { doc, regels }
const ontbreekt = []
const dubbelInExcel = []
const anderArtikel = []
const meerdereTreffers = []
const gezienRegel = new Set()
for (const r of regels) {
  const regelSleutel = `${sleutel(r.nummer)}|${r.ean}`
  if (gezienRegel.has(regelSleutel)) continue
  gezienRegel.add(regelSleutel)
  if (nummersPerEan.get(r.ean).size > 1) {
    dubbelInExcel.push(`${r.ean}: ${r.nummer}`)
    continue
  }
  const docs = []
  for (const kandidaat of kandidaten(r.nummer)) {
    for (const doc of opNummer.get(sleutel(kandidaat)) || []) if (!docs.includes(doc)) docs.push(doc)
  }
  if (docs.length === 0) {
    ontbreekt.push(r.nummer)
    continue
  }
  if (docs.length > 1) {
    meerdereTreffers.push(`${r.nummer} → ${docs.map((d) => d.artikel.artikelnummer).join(', ')}`)
    continue
  }
  const doc = docs[0]
  const andere = [...(opCode.get(r.ean) || [])].filter((id) => id !== doc.id)
  if (andere.length) {
    const namen = snap.filter((d) => andere.includes(d.id)).map((d) => d.artikel.artikelnummer)
    anderArtikel.push(`${r.ean} (${r.nummer} → ${doc.artikel.artikelnummer}) staat al bij ${namen.join(', ')}`)
    continue
  }
  if (!perDoc.has(doc.id)) perDoc.set(doc.id, { doc, regels: [] })
  perDoc.get(doc.id).regels.push(r)
}

const bijwerken = []
let alGoed = 0
let andereDoos = 0
for (const { doc, regels: lijst } of perDoc.values()) {
  let artikel = doc.artikel
  for (const r of lijst) {
    if (code(artikel.barcodeDoos) && code(artikel.barcodeDoos) !== r.ean) {
      andereDoos += 1
      if (process.argv.includes("--details")) console.log(`  andere doosbarcode: ${doc.artikel.artikelnummer} heeft ${code(artikel.barcodeDoos)}, Excel ${r.ean} (${r.bron} ${r.nummer})`)
    }
    artikel = { ...artikel, ...patchVoor(artikel, r) }
  }
  if (!gewijzigd(doc.artikel, artikel)) {
    alGoed += 1
    continue
  }
  bijwerken.push({ name: doc.name, nummer: doc.artikel.artikelnummer, eans: lijst.map((r) => r.ean), oud: doc.artikel, data: artikel })
}

const toon = (titel, lijst, max = 15) => {
  console.log(`${titel}: ${lijst.length}`)
  if (lijst.length) console.log('   ' + lijst.slice(0, max).join('\n   ') + (lijst.length > max ? `\n   … en ${lijst.length - max} meer` : ''))
}
console.log(`Regels met EAN in het Excel: ${regels.length} (uniek ${gezienRegel.size})`)
console.log(`Artikelen bijwerken: ${bijwerken.length}`)
console.log(`  waarvan barcode nieuw: ${bijwerken.filter((b) => !code(b.oud.barcode) && !(b.oud.barcodeCodes || []).length).length}`)
console.log(`  waarvan stuks per doos aangevuld: ${bijwerken.filter((b) => !b.oud.stuksPerDoos && b.data.stuksPerDoos).length}`)
console.log(`  waarvan al een andere doosbarcode (EAN extra toegevoegd): ${andereDoos}`)
console.log(`Al goed: ${alGoed}`)
toon('Geen artikel in FMID ERP', ontbreekt, 20)
toon('EAN staat in het Excel bij meerdere artikelnummers (overgeslagen)', dubbelInExcel)
toon('EAN hoort al bij een ander artikel (overgeslagen)', anderArtikel)
toon('Meerdere artikelen passen (overgeslagen)', meerdereTreffers)
for (const b of bijwerken.slice(0, 5)) {
  console.log(`Voorbeeld: ${b.nummer} ← ${b.eans.join(', ')} · doos ${b.data.stuksPerDoos ?? '-'} · zak ${b.data.stuksPerZak ?? '-'}`)
}

if (!SCHRIJVEN) {
  console.log('Niets geschreven. Opnieuw met --schrijf om de artikelen bij te werken.')
  process.exit(0)
}

const velden = ['barcode', 'barcodeDoos', 'barcodeZak', 'barcodeCodes', 'stuksPerDoos', 'stuksPerZak', 'zoek']
let geschreven = 0
for (let i = 0; i < bijwerken.length; i += 400) {
  const deel = bijwerken.slice(i, i + 400)
  const writes = deel.map((item) => ({
    update: { name: item.name, fields: Object.fromEntries(velden.map((veld) => [veld, encode(item.data[veld])])) },
    updateMask: { fieldPaths: velden },
  }))
  const res = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:commit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${toegang}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error?.message || 'Schrijven mislukt')
  geschreven += deel.length
  console.log(`  ${geschreven}`)
}
console.log(`Bijgewerkt: ${geschreven}`)
