// Inpakken met barcode en weegschaal (inpakstation). Naast het inpakken op de
// tablet (InpakMobiel); het eindresultaat is hetzelfde inpakrapport.
//
// Per scan: verpakking (zak/doos/los) × stuks, het verwachte gewicht komt uit
// het artikel (gewicht in gram) plus de tarra van zakje of bruine doos
// (instellingen/verpakkingsmateriaal). De scan telt pas mee als de schaal het
// verwachte gewicht laat zien.
//
//   inpakscans/{id}  klantId, klantcode, klantNaam, gebruiker, status open/afgerond,
//                    gestartOp, afgeslotenOp, dozen [{ doos, tarraKg, eindKg, verwachtKg,
//                    geopendOp, geslotenOp, door, afwijkingGeaccepteerd }],
//                    scans [{ id, tijd, doos, sleutel, artikelnummer, barcode, verpakking,
//                    stuks, verwachtKg, gemetenKg, gewogen, door }]

import { addDoc, collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { db } from '../firebase'
import { barcodeCodesVan } from './artikelZoeken'
import { tarraDoosVanMateriaal, tarraZakVanMateriaal } from './verpakkingsmateriaal'
import { leesSoortZak } from './montage'
import { bouwInpakrapport } from './inpakrapport'

export const VERPAKKINGEN = [
  { id: 'zak', label: 'Zak' },
  { id: 'doos', label: 'Doos' },
  { id: 'los', label: 'Los' },
]

function getal(waarde) {
  const n = Number(waarde)
  return Number.isFinite(n) && n > 0 ? n : null
}

// Gegevens van één artikel voor het scaninpakken.
export function scanArtikel(artikel, materiaal) {
  const gram = getal(artikel?.gewicht)
  const soortZak = leesSoortZak(artikel?.soortZak)
  return {
    id: artikel?.id || '',
    artikelnummer: artikel?.artikelnummer || '',
    naam: artikel?.naam || '',
    stukKg: gram != null ? gram / 1000 : null,
    stuksPerZak: getal(artikel?.stuksPerZak),
    stuksPerDoos: getal(artikel?.stuksPerDoos),
    tarraZak: tarraZakVanMateriaal(materiaal, soortZak) ?? 0,
    tarraDoos: tarraDoosVanMateriaal(materiaal) ?? 0,
    barcodeZak: String(artikel?.barcodeZak || '').trim(),
    barcodeDoos: String(artikel?.barcodeDoos || '').trim(),
    codes: barcodeCodesVan(artikel || {}),
  }
}

// Welke verpakking hoort bij deze barcode? Alleen zeker als zak- en
// doosbarcode verschillen; anders (bijv. Bonfix) kiest de inpakker.
export function verpakkingVanCode(info, code) {
  const c = String(code || '').trim()
  if (!info || !c) return null
  const isZak = info.barcodeZak && info.barcodeZak === c
  const isDoos = info.barcodeDoos && info.barcodeDoos === c
  if (isZak && !isDoos) return 'zak'
  if (isDoos && !isZak) return 'doos'
  return null
}

export function stuksVoorVerpakking(info, verpakking) {
  if (verpakking === 'zak') return info?.stuksPerZak || null
  if (verpakking === 'doos') return info?.stuksPerDoos || null
  return null
}

// Verwacht gewicht van één scan: product + verpakking.
export function verwachtScanKg(info, verpakking, stuks) {
  if (!(info?.stukKg > 0) || !(stuks > 0)) return null
  const product = info.stukKg * stuks
  if (verpakking === 'zak') return product + (info.tarraZak || 0)
  if (verpakking === 'doos') return product + (info.tarraDoos || 0)
  return product
}

// Stukgewicht (gram) uit een weging: wat erbij kwam min de verpakking, gedeeld door de stuks.
export function stukgewichtUitWeging(info, verpakking, stuks, erbijKg) {
  if (!(stuks > 0) || !(erbijKg > 0)) return null
  const tarra = verpakking === 'zak' ? info?.tarraZak || 0 : verpakking === 'doos' ? info?.tarraDoos || 0 : 0
  const gram = ((erbijKg - tarra) / stuks) * 1000
  return gram > 0 ? Math.round(gram * 100) / 100 : null
}

// Bewaart het stukgewicht bij het artikel, zodat de volgende keer gewogen kan worden.
export async function slaStukgewichtOp(artikelId, gram, gebruiker) {
  if (!artikelId) throw new Error('Artikel niet gevonden in de database.')
  if (!(gram > 0)) throw new Error('Vul een gewicht in groter dan 0.')
  await updateDoc(doc(db, 'artikelen', artikelId), {
    gewicht: gram,
    gewichtBron: 'inpakken',
    gewichtGewijzigdDoor: gebruiker || '',
    gewichtGewijzigdOp: serverTimestamp(),
  })
}

// Toegestane afwijking per scan: minstens 3 g, een half stuk (zodat het aantal
// stuks klopt) of 1% van het verwachte gewicht (verpakking wisselt iets).
export function scanMarge(info, verwachtKg) {
  return Math.max(0.003, 0.45 * (info?.stukKg || 0), 0.01 * (verwachtKg || 0))
}

// Controle van één scan op de schaal. `basisKg` is het gewicht vóór de scan.
export function beoordeelScan({ kg, basisKg, verwachtKg, info }) {
  const erbij = kg - basisKg
  const afwijking = erbij - verwachtKg
  const marge = scanMarge(info, verwachtKg)
  const stukKg = info?.stukKg || 0
  const stuksAfwijking = stukKg > 0 ? Math.round(afwijking / stukKg) : 0
  // Er moet echt iets bij gekomen zijn, ook als het artikel lichter is dan de marge.
  const erIsIetsBij = erbij >= Math.max(0.5 * verwachtKg, 0.0005)
  return { erbij, afwijking, marge, klopt: erIsIetsBij && Math.abs(afwijking) <= marge, stuksAfwijking }
}

// Controle van de volle doos bij het sluiten.
export function doosMarge(scansInDoos, infoPerSleutel) {
  const som = scansInDoos.reduce((s, sc) => s + (Number(sc.verwachtKg) || 0), 0)
  const halfStuk = Math.max(0, ...scansInDoos.map((sc) => 0.45 * (infoPerSleutel[sc.sleutel]?.stukKg || 0)))
  return Math.max(0.01, halfStuk, 0.01 * som)
}

export function doosVerwachtKg(doos, scansInDoos) {
  return (Number(doos?.tarraKg) || 0) + scansInDoos.reduce((s, sc) => s + (Number(sc.verwachtKg) || 0), 0)
}

export function ingepaktVan(scans, sleutel) {
  return (scans || []).filter((s) => s.sleutel === sleutel).reduce((som, s) => som + (Number(s.stuks) || 0), 0)
}

// ---- Voortgang op deze pc ----

const VOORTGANG = (klantId) => `fmid-erp:inpakscan:${klantId}`

export function legeScanVoortgang() {
  return { registratieId: null, gestartOp: null, dozen: [], scans: [], huidigeDoos: null }
}

export function leesScanVoortgang(klantId) {
  try {
    const v = JSON.parse(localStorage.getItem(VOORTGANG(klantId)))
    if (!v) return legeScanVoortgang()
    return {
      registratieId: v.registratieId || null,
      gestartOp: v.gestartOp || null,
      dozen: Array.isArray(v.dozen) ? v.dozen : [],
      scans: Array.isArray(v.scans) ? v.scans : [],
      huidigeDoos: v.huidigeDoos || null,
    }
  } catch {
    return legeScanVoortgang()
  }
}

export function schrijfScanVoortgang(klantId, voortgang) {
  try {
    localStorage.setItem(VOORTGANG(klantId), JSON.stringify(voortgang))
  } catch {
    // Firestore (inpakscans) houdt de registratie ook bij.
  }
}

export function wisScanVoortgang(klantId) {
  try {
    localStorage.removeItem(VOORTGANG(klantId))
  } catch {
    // niets
  }
}

// ---- Registratie in Firestore ----

export async function startRegistratie({ klant, gebruiker }) {
  const ref = await addDoc(collection(db, 'inpakscans'), {
    klantId: klant.id,
    klantcode: klant.klantcode || '',
    klantNaam: klant.naam || '',
    gebruiker: gebruiker || '',
    status: 'open',
    gestartOp: serverTimestamp(),
    dozen: [],
    scans: [],
  })
  return ref.id
}

export async function bewaarRegistratie(id, { dozen, scans, status, extra } = {}) {
  if (!id) return
  await setDoc(
    doc(db, 'inpakscans', id),
    {
      dozen: dozen || [],
      scans: scans || [],
      ...(status ? { status } : {}),
      ...(status === 'afgerond' ? { afgeslotenOp: serverTimestamp() } : {}),
      gewijzigdOp: serverTimestamp(),
      ...(extra || {}),
    },
    { merge: true }
  )
}

// Inpakrapport in hetzelfde formaat als het tablet-inpakken, plus de dozen met gewicht.
export function bouwScanInpakrapport({
  klant,
  lijnen,
  scans,
  dozen,
  gebruiker,
  registratieId,
  tekorten,
  pickrapportId,
  pickGepicktOp,
}) {
  const verdeling = (scans || []).map((s) => ({ sleutel: s.sleutel, doos: String(s.doos), aantal: Number(s.stuks) || 0 }))
  const rapport = bouwInpakrapport({ klant, lijnen, verdeling, gebruiker, pickrapportId, pickGepicktOp })
  return {
    ...rapport,
    methode: 'scan',
    registratieId: registratieId || '',
    dozenInfo: (dozen || []).map((d) => ({
      doos: String(d.doos),
      tarraKg: d.tarraKg ?? null,
      eindKg: d.eindKg ?? null,
      verwachtKg: d.verwachtKg ?? null,
      geslotenOp: d.geslotenOp || '',
      door: d.door || '',
      afwijkingGeaccepteerd: Boolean(d.afwijkingGeaccepteerd),
    })),
    tekorten: tekorten || [],
  }
}
