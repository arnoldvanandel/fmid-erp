// Montage: zakjes vullen op gewicht en een volle doos controleren.
// Bronnen, in deze volgorde: artikel (stuksPerZak/Doos, gewicht in gram),
// labels (aantal op zak- en doosetiket), verpakkingsmateriaal (tarra zak/doos),
// optioneel verpakkingsvoorschrift (gewicht per product in kg, tarra doos).

import { tarraDoosVanMateriaal, tarraZakVanMateriaal } from './verpakkingsmateriaal'

function getal(waarde) {
  const n = Number(waarde)
  return Number.isFinite(n) && n > 0 ? n : null
}

// Op het artikel: 'klein' of 'groot'. In een oud voorschrift kan ook vrije tekst staan.
export function leesSoortZak(waarde) {
  const t = String(waarde || '')
    .trim()
    .toLowerCase()
  if (!t) return null
  if (t === 'klein' || t.includes('klein')) return 'klein'
  if (t === 'groot' || t.includes('groot')) return 'groot'
  return null
}

export function soortZakLabel(soort) {
  if (soort === 'klein') return 'Klein zakje'
  if (soort === 'groot') return 'Groot zakje'
  return null
}

// Zelfde regel als labels.verpakkingVan: id eindigt op D (doos) of Z (zak).
function maxAantal(labels, soort) {
  let max = null
  for (const label of labels || []) {
    const id = String(label?.id || '')
    const isDoos = /D$/i.test(id)
    const isZak = /Z$/i.test(id)
    if (soort === 'Doos' ? !isDoos : !isZak) continue
    const n = getal(label.aantal)
    if (n != null && (max == null || n > max)) max = n
  }
  return max
}

// Wat de montage nodig heeft, uit artikel + labels + materiaal + optioneel voorschrift.
export function montageGegevens({ artikel, voorschrift, labels, materiaal } = {}) {
  const labelLijst = labels?.length ? labels : artikel?.labels || []
  const aantalPerZak =
    getal(artikel?.stuksPerZak) || maxAantal(labelLijst, 'Zak') || getal(voorschrift?.aantalPerZak)
  const aantalPerDoos =
    getal(artikel?.stuksPerDoos) || maxAantal(labelLijst, 'Doos') || getal(voorschrift?.aantalPerDoos)

  let zakkenPerDoos = getal(voorschrift?.zakkenPerDoos)
  if (!(zakkenPerDoos > 0) && aantalPerDoos > 0 && aantalPerZak > 0) {
    const berekend = aantalPerDoos / aantalPerZak
    if (Number.isInteger(berekend)) zakkenPerDoos = berekend
  }

  // Artikel.gewicht staat in gram; voorschrift.gewichtPerProduct in kg.
  const gram = getal(artikel?.gewicht)
  const gewichtPerProduct = getal(voorschrift?.gewichtPerProduct) || (gram != null ? gram / 1000 : null)
  const soortZak = leesSoortZak(artikel?.soortZak) || leesSoortZak(voorschrift?.soortZak)
  const tarraZak = tarraZakVanMateriaal(materiaal, soortZak)
  // Standaard bruine doos, tenzij het voorschrift een andere tarra heeft.
  const tarraDoos = getal(voorschrift?.tarraDoos) || tarraDoosVanMateriaal(materiaal)

  const ontbreekt = []
  if (!(gewichtPerProduct > 0)) ontbreekt.push('gewicht per product')
  if (!(aantalPerZak > 0)) ontbreekt.push('stuks per zakje')
  if (!(zakkenPerDoos > 0)) ontbreekt.push('stuks per doos (of zakjes per doos)')
  if (!soortZak) ontbreekt.push('soort zakje (klein/groot)')
  if (soortZak && tarraZak == null) {
    ontbreekt.push(soortZak === 'klein' ? 'gewicht klein zakje' : 'gewicht groot zakje')
  }
  if (tarraDoos == null) ontbreekt.push('gewicht standaard bruine doos')

  return {
    gewichtPerProduct,
    aantalPerZak,
    aantalPerDoos,
    zakkenPerDoos,
    tarraZak,
    tarraDoos,
    soortZak,
    ontbreekt,
    bron: {
      zak: getal(artikel?.stuksPerZak) ? 'artikel' : maxAantal(labelLijst, 'Zak') ? 'label' : 'voorschrift',
      doos: getal(artikel?.stuksPerDoos) ? 'artikel' : maxAantal(labelLijst, 'Doos') ? 'label' : 'voorschrift',
      gewicht: getal(voorschrift?.gewichtPerProduct) ? 'voorschrift' : gram != null ? 'artikel' : null,
      soortZak: leesSoortZak(artikel?.soortZak) ? 'artikel' : leesSoortZak(voorschrift?.soortZak) ? 'voorschrift' : null,
      tarraZak: tarraZak != null ? 'materiaal' : null,
      tarraDoos: getal(voorschrift?.tarraDoos) ? 'voorschrift' : tarraDoos != null ? 'materiaal' : null,
    },
  }
}

// Foutmarge per diameter (mm) uit omschrijving/afmetingen. Aanpasbaar in
// Administratie: instellingen/algemeen.montageMargePerDiameter +
// montageMargeStandaardGram (als de diameter niet herleidbaar is).
export const MONTAGE_DIAMETERS = ['15', '22', '28', '35', '54']
export const MONTAGE_MARGE_PER_DIAMETER_STANDAARD = {
  15: 10,
  22: 20,
  28: 30,
  35: 40,
  54: 50,
}
export const MONTAGE_MARGE_GRAM_STANDAARD = 30
export const MONTAGE_MARGE_KG = MONTAGE_MARGE_GRAM_STANDAARD / 1000

export function leesMontageMargeTabel(instellingen) {
  const standaardRaw = Number(instellingen?.montageMargeStandaardGram)
  const standaardGram =
    Number.isFinite(standaardRaw) && standaardRaw > 0 ? standaardRaw : MONTAGE_MARGE_GRAM_STANDAARD
  const opgeslagen = instellingen?.montageMargePerDiameter || {}
  const perDiameter = {}
  for (const d of MONTAGE_DIAMETERS) {
    const n = Number(opgeslagen[d])
    perDiameter[d] =
      Number.isFinite(n) && n > 0 ? n : MONTAGE_MARGE_PER_DIAMETER_STANDAARD[d] || standaardGram
  }
  return { standaardGram, perDiameter }
}

// Zoekt de maat (15/22/28/35/54) in artikelnummer, naam of afmetingen.
export function diameterUitArtikel(artikel) {
  const tekst = [artikel?.artikelnummer, artikel?.naam, artikel?.omschrijving]
    .filter(Boolean)
    .join(' ')
  const bekend = new Set(MONTAGE_DIAMETERS)

  const uitMm = tekst.match(/x\s*(\d+(?:[.,]\d+)?)\s*mm\b/i)
  if (uitMm) {
    const d = String(Math.round(Number(String(uitMm[1]).replace(',', '.'))))
    if (bekend.has(d)) return d
  }

  const uitNummer = String(artikel?.artikelnummer || '').match(/-(\d+)\s*$/)
  if (uitNummer && bekend.has(uitNummer[1])) return uitNummer[1]

  for (const veld of [artikel?.breedte, artikel?.hoogte, artikel?.diepte]) {
    if (veld == null || veld === '') continue
    const d = String(Math.round(Number(veld)))
    if (bekend.has(d)) return d
  }

  const gevonden = [...tekst.matchAll(/(?<![\d/,.])(15|22|28|35|54)(?![\d/,.])/g)].map((m) => m[1])
  if (gevonden.length) return gevonden[gevonden.length - 1]
  return null
}

export function leesMontageMargeKg(instellingen, artikel) {
  const { standaardGram, perDiameter } = leesMontageMargeTabel(instellingen)
  const diameter = diameterUitArtikel(artikel || {})
  const gram = diameter && perDiameter[diameter] != null ? perDiameter[diameter] : standaardGram
  return { kg: gram / 1000, gram, diameter }
}

// Aantal stuks in het zakje op de schaal. `doelStuks` mag lager zijn dan een
// vol zakje (restzak). `margeKg` hangt af van de diameter (Administratie).
export function telZakje({ kg, tarraZak = 0, gewichtPerProduct, aantalPerZak, doelStuks, margeKg }) {
  const doel = doelStuks > 0 ? doelStuks : aantalPerZak
  const inhoud = kg - tarraZak
  const aantal = Math.max(0, Math.round(inhoud / gewichtPerProduct))
  const afwijking = inhoud - doel * gewichtPerProduct
  const marge = margeKg > 0 ? margeKg : MONTAGE_MARGE_KG
  const klopt = aantal === doel && Math.abs(afwijking) <= marge
  return { aantal, klopt, afwijking, doel, marge }
}

export function zakGewicht({ tarraZak = 0, gewichtPerProduct, aantalPerZak }) {
  return aantalPerZak * gewichtPerProduct + tarraZak
}

// Inhoud van de doos: stuks per zakje bij elkaar (ook restzakjes).
export function doosVerwachtKg({ inhouden, tarraZak = 0, gewichtPerProduct }) {
  const lijst = inhouden || []
  const stuks = lijst.reduce((som, n) => som + (Number(n) || 0), 0)
  return stuks * gewichtPerProduct + lijst.length * tarraZak
}

// Dooscontrole. Marge: ± ½ × gewicht van één volle zak.
export function telDoos({ kg, tarraDoos = 0, perZak, zakkenPerDoos, inhouden, tarraZak = 0, gewichtPerProduct }) {
  const doelZakken = inhouden?.length > 0 ? inhouden.length : zakkenPerDoos
  const doelStuks =
    inhouden?.length > 0
      ? inhouden.reduce((som, n) => som + (Number(n) || 0), 0)
      : doelZakken * (gewichtPerProduct > 0 ? Math.round(perZak / gewichtPerProduct) : 0)
  const verwacht =
    inhouden?.length > 0
      ? doosVerwachtKg({ inhouden, tarraZak, gewichtPerProduct })
      : doelZakken * perZak
  const inhoud = kg - tarraDoos
  const zakken = perZak > 0 ? Math.max(0, Math.round(inhoud / perZak)) : doelZakken
  const afwijking = inhoud - verwacht
  const marge = perZak / 2
  const klopt = doelZakken > 0 && Math.abs(afwijking) <= marge
  // Schatting van stuks op de schaal: inhoud min tarra van de getelde zakjes.
  const nettoProduct = inhoud - doelZakken * tarraZak
  const gemetenStuks =
    gewichtPerProduct > 0 ? Math.max(0, Math.round(nettoProduct / gewichtPerProduct)) : 0
  return {
    zakken: inhouden?.length > 0 ? doelZakken : zakken,
    klopt,
    afwijking,
    doelZakken,
    doelStuks,
    gemetenStuks,
    verwacht,
  }
}

// Locatie van de doossticker uit de labellijst.
export function stickerLocatie(labels) {
  for (const label of labels || []) {
    const id = String(label?.id || '')
    if (!/D$/i.test(id)) continue
    const locatie = String(label.locatie || '').trim()
    if (locatie) return locatie
  }
  for (const label of labels || []) {
    const locatie = String(label?.locatie || '').trim()
    if (locatie) return locatie
  }
  return null
}

// De schaal is leeg als er minder dan een half product op ligt.
export function schaalLeeg(kg, gewichtPerProduct) {
  return kg < Math.max(gewichtPerProduct / 2, 0.0005)
}

// Voortgang per artikel, op deze pc.
const SLEUTEL = 'fmid-erp:montage:'

export function leesVoortgang(artikelnummer) {
  try {
    const v = JSON.parse(localStorage.getItem(SLEUTEL + artikelnummer)) || {}
    return {
      zakjes: Number(v.zakjes) || 0,
      dozen: Number(v.dozen) || 0,
      inhouden: Array.isArray(v.inhouden) ? v.inhouden.map((n) => Number(n) || 0) : [],
      dozenStuks: Array.isArray(v.dozenStuks) ? v.dozenStuks.map((n) => Number(n) || 0) : [],
      gestartOp: typeof v.gestartOp === 'string' ? v.gestartOp : null,
    }
  } catch {
    return legeVoortgang()
  }
}

export function legeVoortgang() {
  return { zakjes: 0, dozen: 0, inhouden: [], dozenStuks: [], gestartOp: null }
}

// Doos afgewogen: inhoud gaat naar de dozenlijst, de lopende doos wordt leeg.
export function doosAfgerond(v) {
  const stuks = (v.inhouden || []).reduce((s, n) => s + (Number(n) || 0), 0)
  return { ...v, zakjes: 0, dozen: v.dozen + 1, inhouden: [], dozenStuks: [...(v.dozenStuks || []), stuks] }
}

export function schrijfVoortgang(artikelnummer, voortgang) {
  try {
    localStorage.setItem(SLEUTEL + artikelnummer, JSON.stringify(voortgang))
  } catch {
    // Geen localStorage: dan alleen zolang de pagina openstaat.
  }
}
