import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db } from '../firebase'

// Palletbonnen (verzendformulier SOP-FM-008): per pallet wat erop staat.
//   palletbonnen/{id}  palletnummer (PAL-000001), datum, klant, FMI-ordernummer,
//                      regels [{ artikel, volleDozen, perDoos, rest }],
//                      getelde dozen (controle), status open/afgerond.
// Nummers lopen via counters/palletbonnen. Een afgeronde palletbon blijft
// bewaard, zodat je later terug kunt zien wat er op de pallet stond.

export const STATUS_LABEL = { open: 'Open', afgerond: 'Afgerond' }
export const STATUS_BADGE = { open: 'badge-warning', afgerond: 'badge-success' }

function palletnummer(n) {
  return `PAL-${String(n).padStart(6, '0')}`
}

function vandaag() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getal(v) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// Dozen van één regel: de volle dozen plus één rest-doos als die er is.
export function dozenVanRegel(regel) {
  return Math.floor(getal(regel?.volleDozen)) + (getal(regel?.rest) > 0 ? 1 : 0)
}

export function stuksVanRegel(regel) {
  return Math.floor(getal(regel?.volleDozen)) * getal(regel?.perDoos) + getal(regel?.rest)
}

export function totaalDozen(regels) {
  return (regels || []).reduce((som, r) => som + dozenVanRegel(r), 0)
}

// Klopt de getelde hoeveelheid dozen met de regels? null = nog niet geteld.
export function controleDozen(palletbon) {
  const geteld = palletbon?.getelDozen
  if (geteld === null || geteld === undefined || geteld === '') return null
  return Number(geteld) === totaalDozen(palletbon.regels)
}

// `gegevens` vult klant en ordernummer alvast in (bijv. vanuit een picklijst).
export async function maakPalletbon({ gebruiker = '', gegevens = {} } = {}) {
  const ref = doc(collection(db, 'palletbonnen'))
  const nummer = await runTransaction(db, async (tx) => {
    const tellerRef = doc(db, 'counters', 'palletbonnen')
    const snap = await tx.get(tellerRef)
    const nieuw = (snap.exists() ? Number(snap.data().laatsteNummer) || 0 : 0) + 1
    tx.set(tellerRef, { laatsteNummer: nieuw }, { merge: true })
    const nr = palletnummer(nieuw)
    tx.set(ref, {
      palletnummer: nr,
      datum: vandaag(),
      klantId: gegevens.klantId || '',
      klantcode: gegevens.klantcode || '',
      klantNaam: gegevens.klantNaam || '',
      ordernummer: gegevens.ordernummer || '',
      opmerking: '',
      regels: [],
      getelDozen: null,
      pakbonGemaakt: false,
      status: 'open',
      aangemaaktDoor: gebruiker,
      aangemaaktOp: serverTimestamp(),
      gewijzigdOp: serverTimestamp(),
    })
    return nr
  })
  return { id: ref.id, palletnummer: nummer }
}

export async function laadPalletbon(id) {
  const snap = await getDoc(doc(db, 'palletbonnen', id))
  if (!snap.exists()) throw new Error('Palletbon niet gevonden.')
  return { id: snap.id, ...snap.data() }
}

// Alleen de velden die op het scherm te wijzigen zijn.
const VELDEN = ['datum', 'klantId', 'klantcode', 'klantNaam', 'ordernummer', 'opmerking', 'regels', 'getelDozen', 'pakbonGemaakt']

export async function slaPalletbonOp(id, gegevens) {
  const wijziging = Object.fromEntries(VELDEN.filter((v) => v in gegevens).map((v) => [v, gegevens[v]]))
  // Zoekvelden voor de lijst: artikelnummers op de pallet.
  if (gegevens.regels) {
    wijziging.artikelnummers = [...new Set(gegevens.regels.map((r) => r.artikelnummer).filter(Boolean))]
    wijziging.totaalDozen = totaalDozen(gegevens.regels)
  }
  await updateDoc(doc(db, 'palletbonnen', id), { ...wijziging, gewijzigdOp: serverTimestamp() })
}

export async function rondPalletbonAf(id, { gebruiker = '' } = {}) {
  const bon = await laadPalletbon(id)
  if (!bon.regels?.length) throw new Error('Er staat nog niets op de pallet.')
  if (controleDozen(bon) !== true) {
    throw new Error('Het getelde aantal dozen klopt niet met de regels. Tel de dozen opnieuw of pas de regels aan.')
  }
  await updateDoc(doc(db, 'palletbonnen', id), {
    status: 'afgerond',
    afgerondOp: serverTimestamp(),
    afgerondDoor: gebruiker,
    gewijzigdOp: serverTimestamp(),
  })
}

export async function heropenPalletbon(id) {
  await updateDoc(doc(db, 'palletbonnen', id), { status: 'open', gewijzigdOp: serverTimestamp() })
}

export async function verwijderPalletbon(id) {
  await deleteDoc(doc(db, 'palletbonnen', id))
}

// Aantal per volle doos: van het artikel, anders uit het verpakkingsvoorschrift.
export async function aantalPerDoos(artikel) {
  const vanArtikel = getal(artikel?.stuksPerDoos)
  if (vanArtikel) return vanArtikel
  if (!artikel?.artikelnummer) return 0
  try {
    const snap = await getDoc(doc(db, 'verpakkingen', artikel.artikelnummer))
    return snap.exists() ? getal(snap.data().aantalPerDoos) : 0
  } catch {
    return 0
  }
}

// Klant bij een FMI-ordernummer (verkooporder), of null.
export async function klantVanOrder(ordernummer) {
  const nummer = String(ordernummer || '').trim()
  if (!nummer) return null
  const snap = await getDocs(query(collection(db, 'verkooporders'), where('ordernummer', '==', nummer), limit(1)))
  if (snap.empty) return null
  const o = snap.docs[0].data()
  return { klantId: o.klantId || '', klantcode: o.klantcode || '', klantNaam: o.klantNaam || '' }
}

// Open palletbonnen, nieuwste eerst (om tijdens het picken een pallet te kiezen).
export async function openPalletbonnen() {
  const snap = await getDocs(query(collection(db, 'palletbonnen'), where('status', '==', 'open')))
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.palletnummer).localeCompare(String(a.palletnummer), 'nl', { numeric: true }))
}

// Sleutel van een palletregel die uit een pickstap komt. Bevestig je dezelfde
// stap opnieuw, dan wordt die regel aangepast in plaats van dubbel geteld.
export function pickSleutel(stapSleutel) {
  return `pick:${stapSleutel}`
}

export function regelVanPick(bon, stapSleutel) {
  return (bon?.regels || []).find((r) => r.sleutel === pickSleutel(stapSleutel)) || null
}

// Zet een gepickt artikel op de palletbon (of haalt het eraf bij 0 dozen).
export async function zetPickOpPalletbon(id, { stapSleutel, artikelId, artikelnummer, artikelnaam, perDoos, volleDozen, rest }) {
  const bon = await laadPalletbon(id)
  if (bon.status === 'afgerond') {
    throw new Error(`Palletbon ${bon.palletnummer} is al afgerond. Kies een andere pallet.`)
  }
  const sleutel = pickSleutel(stapSleutel)
  const regel = {
    sleutel,
    artikelId: artikelId || '',
    artikelnummer: artikelnummer || '',
    artikelnaam: artikelnaam || '',
    perDoos: getal(perDoos) || '',
    volleDozen: Math.floor(getal(volleDozen)),
    rest: getal(rest) || '',
  }
  const leeg = !regel.volleDozen && !regel.rest
  const regels = (bon.regels || []).filter((r) => r.sleutel !== sleutel)
  const plek = (bon.regels || []).findIndex((r) => r.sleutel === sleutel)
  if (!leeg) {
    if (plek >= 0) regels.splice(plek, 0, regel)
    else regels.push(regel)
  }
  await slaPalletbonOp(id, { regels })
  return { ...bon, regels }
}
