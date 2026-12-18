// Verpakkingslabels uit temp3.xlsm (blad Labels). De weegkolom wordt niet gebruikt.

export const LABELPRINTER_URL = 'http://127.0.0.1:8791'
export const PRINTER_SLEUTEL = 'fmid.labelPrinter'

// Eén paginaformaat voor de labelprinter. Komt overeen met het afdrukbereik
// van de Excel-bladen (ongeveer 94 × 96 mm). De afdruk schuift 4 mm naar rechts
// zodat het bereik op de sticker valt.
export const LABEL_MAAT = { breedteMm: 96, hoogteMm: 98 }
export const AFDRUK_VERSCHUIVING_MM = 4

const MERK = {
  PCC: 'pcc.jpg',
  'PCC-V': 'pcc-v.jpg',
  INP: 'inp.jpg',
  'PCC-BONFIX': 'bonfix.png',
  'PCC-M-C': 'pcc-m-c.jpg',
  'PCC-INOX': 'pcc-inox.jpg',
  'PCC-M-C1': 'pcc-m-c1.jpg',
  ZEH: 'zeh.jpg',
}

// Snelkeuze op de labelpagina. De soorten zijn de Excel-bladen uit temp3.
export const LABEL_KLANTEN = [
  { id: 'ANBO', label: 'ANBO', soorten: ['Label'] },
  { id: 'PCC', label: 'PCC', soorten: ['PCC', 'PCC-V', 'PCC-INOX', 'PCC-KK', 'PCC-M-C', 'PCC-M-C1'] },
  { id: 'Zehnder', label: 'Zehnder', soorten: ['ZEH'] },
  { id: 'Betherma', label: 'Betherma', soorten: ['BET'] },
  { id: 'Bonfix', label: 'Bonfix', soorten: ['PCC-BONFIX'] },
  { id: 'HIT', label: 'HIT', soorten: ['HIT'] },
  { id: 'INP', label: 'INP', soorten: ['INP'] },
  { id: 'VSH', label: 'VSH', soorten: ['VSH'] },
]

// QR-code voor de verpakkingsverordening (EU-PPWR 2025/40, art. 15), aangeleverd door PCC.
// Alleen het label PCC krijgt hem; PCC-V, -INOX, -KK, -M-C en -M-C1 niet.
export const PPWR_QR = '/labels/ppwr-qr.png'

// Verpakkingscode (packaging ID) onder de batchcode, volgens het sjabloon van PCC.
// Zelfde code voor doos en zak.
export const PCC_VERPAKKINGSCODE = 'VP-01-F'

export function heeftPpwrQr(soort) {
  return soort === 'PCC'
}

export function klantVanSoort(soort) {
  return LABEL_KLANTEN.find((klant) => klant.soorten.includes(soort))?.id || ''
}

export function laadLabelcatalogus() {
  return import('../../scripts/labelgegevens.json').then((mod) => mod.default)
}

// Artikelnummers als tekst sorteren, teken voor teken (zoals de artikellijst en
// Axapta): 122002222 vóór 1282054 vóór 9641022, A010 15 vóór A010 22.
export function vergelijkArtikelnummer(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'nl', { sensitivity: 'base' })
}

// Artikelnummer van een label. Zonder artNr volgt het uit de labelcode:
// PCC2325042112D (doos) en PCC2325042112Z (zak) horen bij 2325042112.
function labelArtikelnummer(label) {
  if (label.artNr) return label.artNr
  const id = String(label.id || '')
  return id.match(/^PCC(\d+)[DZ]?$/i)?.[1] || id
}

// Artikelen van één klant, doos en zak bij elkaar, gesorteerd op artikelnummer.
export function artikelenVoorKlant(lijst, klantId) {
  const klant = LABEL_KLANTEN.find((k) => k.id === klantId)
  if (!klant || !lijst?.length) return []
  const soorten = new Set(klant.soorten)
  const groepen = new Map()
  for (const regel of lijst) {
    if (!soorten.has(regel.soort)) continue
    const nr = compact(labelArtikelnummer(regel)) || String(regel.barcode || '')
    if (!nr) continue
    if (!groepen.has(nr)) groepen.set(nr, [])
    groepen.get(nr).push(regel)
  }
  return [...groepen.values()]
    .map((groep) => ({
      sleutel: compact(labelArtikelnummer(groep[0])) || String(groep[0].barcode || ''),
      artikelnummer: labelArtikelnummer(groep[0]),
      naam: groep[0].nl1 || groep[0].type || '',
      labels: groep,
    }))
    .sort((a, b) => vergelijkArtikelnummer(a.artikelnummer, b.artikelnummer))
}

export function familieVan(soort) {
  if (soort === 'PCC-BONFIX') return 'bonfix'
  if (soort === 'ZEH') return 'zeh'
  if (soort === 'BET') return 'bet'
  if (soort === 'Label' || soort === 'VSH') return 'klassiek'
  return 'pcc'
}

export function merkBestand(soort) {
  return MERK[soort] ? `/labels/merk/${MERK[soort]}` : ''
}

export function fotoUrl(naam) {
  const bestand = String(naam || '').trim()
  if (!bestand || bestand === '0') return ''
  return `/labels/foto/${encodeURIComponent(bestand)}`
}

export function locatieUrl(locatie) {
  const naam = String(locatie || '').trim()
  if (naam !== 'korte zijde rechts' && naam !== 'lange zijde rechts') return ''
  return `/labels/locatie/${encodeURIComponent(naam)}.jpg`
}

// Doos (id eindigt op D) of zak (Z), zoals in de Excel-lijst.
export function verpakkingVan(label) {
  const id = String(label?.id || '')
  if (/D$/i.test(id)) return 'Doos'
  if (/Z$/i.test(id)) return 'Zak'
  return 'Verpakking'
}

// PCC drukt de datum als jj/mm, BET als mm-dd-jj (Excel-opmaak van die bladen).
// Het label PCC (met PPWR-QR) volgt het sjabloon van PCC: jj-mm.
export function labelDatum(soort, datum = new Date()) {
  const jj = String(datum.getFullYear()).slice(2)
  const mm = String(datum.getMonth() + 1).padStart(2, '0')
  const dd = String(datum.getDate()).padStart(2, '0')
  if (soort === 'BET') return `${mm}-${dd}-${jj}`
  if (heeftPpwrQr(soort)) return `${jj}-${mm}`
  return `${jj}/${mm}`
}

function compact(waarde) {
  return String(waarde || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

// Zelfde artikelnummer in de Excel-lijst (doos en zak horen bij elkaar).
function groepVan(lijst, label) {
  const nr = compact(label.artNr || label.id)
  if (!nr) return [label]
  const groep = lijst.filter((r) => compact(r.artNr || r.id) === nr)
  return groep.length ? groep : [label]
}

// Zoekt in de labellijst als het artikel in ERP geen label heeft.
export function zoekLabelgegevens(term, lijst) {
  const q = String(term || '').trim().toLowerCase()
  if (!q || !lijst?.length) return []
  const opBarcode = lijst.filter((r) => String(r.barcode) === String(term).trim())
  if (opBarcode.length) return [groepVan(lijst, opBarcode[0])]
  const c = compact(q)
  const groepen = new Map()
  for (const regel of lijst) {
    const hay = [regel.artNr, regel.id, regel.type, regel.nl1, regel.barcode].join(' ').toLowerCase()
    const past = hay.includes(q) || (c.length >= 4 && compact(regel.artNr).includes(c))
    if (!past) continue
    const nr = compact(regel.artNr || regel.id) || regel.barcode
    if (!groepen.has(nr)) groepen.set(nr, groepVan(lijst, regel))
    if (groepen.size >= 12) break
  }
  return [...groepen.values()]
}

// Herkent een label, ook als het ene uit Firestore komt en het andere uit de labellijst.
export function labelSleutel(label) {
  return label ? [label.soort, label.id, label.barcode].join('|') : ''
}

// Eén tabelregel per label, met de zoekteksten alvast klaar.
export function labelRegels(artikelen) {
  return artikelen.flatMap((artikel) =>
    (artikel.labels || []).map((label, index) => {
      const nummers = [artikel.artikelnummer, label.artNr, label.id, label.type]
      const klant = klantVanSoort(label.soort)
      return {
        key: `${klant}|${artikel.sleutel}|${index}`,
        sleutel: labelSleutel(label),
        artikel,
        label,
        index,
        klant,
        nummers: nummers.map(compact).filter(Boolean),
        tekst: [...nummers, artikel.naam, label.nl1, label.nl2].join(' ').toLowerCase(),
      }
    })
  )
}

// Volgorde van de labeltabel: per klant (ANBO eerst), dan op artikelnummer en dan op
// labelcode (doos vóór zak). Spaties en leestekens tellen niet mee, zodat A1041515
// (15-15) vóór A104 17-15 staat.
export function sorteerLabelRegels(regels) {
  const sleutel = (r) => [r.klant, compact(r.artikel.artikelnummer), String(r.label.id || '')]
  return regels
    .map((regel) => ({ regel, s: sleutel(regel) }))
    .sort((a, b) => {
      const i = a.s.findIndex((deel, n) => deel !== b.s[n])
      return i < 0 ? 0 : a.s[i] < b.s[i] ? -1 : 1
    })
    .map(({ regel }) => regel)
}

// Zoekt op (een deel van) het nummer, waarbij spaties, streepjes en een ontbrekende
// letter vooraan niet uitmaken ("10415" vindt "A104 15-15"), op barcode, of op losse
// woorden uit de omschrijving. Nummers die met de zoektekst beginnen staan bovenaan.
export function filterLabelRegels(regels, term) {
  const q = String(term || '').trim().toLowerCase()
  if (!q) return regels
  const c = compact(q)
  const woorden = q.split(/\s+/)
  const groepen = [[], [], []]
  for (const regel of regels) {
    const { nummers } = regel
    if (c && nummers.some((n) => n.startsWith(c) || n.replace(/^[a-z]+/, '').startsWith(c))) groepen[0].push(regel)
    else if (
      (c && nummers.some((n) => n.includes(c))) ||
      (/^\d{5,}$/.test(q) && String(regel.label.barcode || '').includes(q))
    )
      groepen[1].push(regel)
    else if (woorden.every((w) => regel.tekst.includes(w))) groepen[2].push(regel)
  }
  return groepen.flat()
}

// Regels met precies deze barcode, anders met precies dit nummer.
export function exacteLabelRegels(regels, term) {
  const q = String(term || '').trim()
  if (!q) return []
  const opBarcode = regels.filter((r) => String(r.label.barcode) === q)
  if (opBarcode.length) return opBarcode
  const c = compact(q)
  return c ? regels.filter((r) => r.nummers.includes(c)) : []
}

export function printerNaam() {
  try {
    return localStorage.getItem(PRINTER_SLEUTEL) || ''
  } catch {
    return ''
  }
}

export function bewaarPrinterNaam(naam) {
  localStorage.setItem(PRINTER_SLEUTEL, naam || '')
}

// Chrome blokkeert een https-site die http://127.0.0.1 aanroept, tenzij het verzoek
// als loopback is aangemerkt. Oudere browsers kennen die optie niet.
function labelprinterVerzoek(pad, opties = {}) {
  const url = `${LABELPRINTER_URL}${pad}`
  const basis = { mode: 'cors', ...opties }
  try {
    return new Request(url, { ...basis, targetAddressSpace: 'loopback' })
  } catch {
    return new Request(url, basis)
  }
}

async function labelprinterFetch(pad, opties) {
  try {
    return await fetch(labelprinterVerzoek(pad, opties))
  } catch (err) {
    const bericht = String(err?.message || '')
    if (/failed to fetch/i.test(bericht)) {
      throw new Error(
        'Geen antwoord van de labelprinter op deze pc. Laat het venster met node scripts/labelprinter.mjs openstaan. In Chrome: slotje bij het adres, site-instellingen, lokaal netwerk of loopback toestaan.'
      )
    }
    throw err
  }
}

// Chrome vraagt toestemming voor http://127.0.0.1 vanaf de live site.
// Niet de oude naam 'local-network-access': die laat oudere Chrome vastlopen.
export async function loopbackStatus() {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'onbekend'
  try {
    const status = await navigator.permissions.query({ name: 'loopback-network' })
    return status.state || 'onbekend'
  } catch {
    return 'onbekend'
  }
}

export async function haalPrintersOp() {
  const res = await labelprinterFetch('/printers')
  if (!res.ok) throw new Error('Labelprinter niet bereikbaar')
  const data = await res.json()
  return {
    printers: data.printers || [],
    printer: String(data.printer || '').trim(),
    anboPrinter: String(data.anboPrinter || '').trim(),
  }
}

// Aparte printer voor ANBO-labels (Toshiba B-472); leeg = gewone labelprinter.
export async function zetAnboPrinter(printer) {
  const res = await labelprinterFetch('/anbo-printer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ printer }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.fout || 'Printer voor ANBO-labels opslaan mislukt')
  return data.anboPrinter || ''
}

export async function zetPrinterVast(printer) {
  const res = await labelprinterFetch('/instelling', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ printer }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.fout || 'Printer vastzetten mislukt')
  bewaarPrinterNaam(data.printer || printer)
  return data.printer || printer
}

export async function drukAfOpPrinter({ printer, copies, pngBase64, widthMm, heightMm, label, familie }) {
  const res = await labelprinterFetch('/print', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ printer, copies, pngBase64, widthMm, heightMm, label, familie }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.fout || 'Afdrukken mislukt')
  return data
}

// Maakt een afbeelding van het label op het scherm en stuurt die naar de printer.
// Met `label` erbij kan de labelprinter het (bijv. op de Toshiba) ook rechtstreeks
// uit de gegevens opbouwen; de afbeelding blijft de terugval.
export async function drukElementAf(element, { printer, copies, label }) {
  const { default: html2canvas } = await import('html2canvas')
  const canvas = await html2canvas(element, { scale: 3, backgroundColor: '#ffffff', useCORS: true })
  const verschuivingPx = Math.round(canvas.width * (AFDRUK_VERSCHUIVING_MM / LABEL_MAAT.breedteMm))
  const vel = document.createElement('canvas')
  vel.width = canvas.width
  vel.height = canvas.height
  const ctx = vel.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, vel.width, vel.height)
  ctx.drawImage(canvas, verschuivingPx, 0)
  return drukAfOpPrinter({
    printer,
    copies,
    pngBase64: vel.toDataURL('image/png').split(',')[1],
    widthMm: LABEL_MAAT.breedteMm,
    heightMm: LABEL_MAAT.hoogteMm,
    label: label || undefined,
    familie: label ? familieVan(label.soort) : undefined,
  })
}
