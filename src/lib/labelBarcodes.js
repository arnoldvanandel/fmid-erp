// Labelcatalogus (PCC e.d.): gescande EAN of PCC-nummer → FMID-artikelnummer.
// Artikelen heten vaak PCC2301012012 terwijl op het etiket 2301012012 staat.

export function artikelnummerKandidaten(term) {
  const v = String(term || '').trim()
  if (!v) return []
  const uit = []
  const add = (x) => {
    const n = String(x || '').trim()
    if (n && !uit.includes(n)) uit.push(n)
  }
  add(v)
  if (/^PCC/i.test(v) && v.length > 3) add(v.slice(3))
  else if (/^\d{5,}$/.test(v)) add(`PCC${v}`)
  return uit
}

// Lazy: labelgegevens alleen laden als Firestore de code niet kent.
let catalogus = null

async function labelCatalogus() {
  if (catalogus) return catalogus
  const { default: labels } = await import('../../scripts/labelgegevens.json')
  const opBarcode = new Map()
  const opArtNr = new Map()
  for (const label of labels || []) {
    const barcode = String(label.barcode || '').trim()
    const artNr = String(label.artNr || '').trim()
    if (barcode && artNr && !opBarcode.has(barcode)) opBarcode.set(barcode, artNr)
    if (artNr && !opArtNr.has(artNr)) opArtNr.set(artNr, artNr)
  }
  catalogus = { opBarcode, opArtNr }
  return catalogus
}

export async function labelArtNrVanCode(code) {
  const waarde = String(code || '').trim()
  if (!waarde) return null
  const { opBarcode, opArtNr } = await labelCatalogus()
  return opBarcode.get(waarde) || opArtNr.get(waarde) || null
}
