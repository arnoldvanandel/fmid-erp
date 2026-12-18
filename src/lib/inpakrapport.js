import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore'
import { db } from '../firebase'

const SLEUTEL = (klantId) => `inpakrapport-${klantId}`
const VOORTGANG = (klantId) => `inpakken-${klantId}`

export function leesAantal(waarde) {
  const n = Number(String(waarde ?? '').trim().replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

export function toegewezenAantal(verdeling, sleutel) {
  return (verdeling || [])
    .filter((v) => v.sleutel === sleutel)
    .reduce((som, v) => som + (Number(v.aantal) || 0), 0)
}

export function restAantal(lijn, verdeling) {
  return Math.max(0, (Number(lijn?.aantal) || 0) - toegewezenAantal(verdeling, lijn?.sleutel))
}

export function leesInpakvoortgang(klantId) {
  try {
    const raw = sessionStorage.getItem(VOORTGANG(klantId))
    if (!raw) return { index: 0, verdeling: [], doos: '1', pick: '' }
    const data = JSON.parse(raw)
    return {
      index: Number.isInteger(data.index) && data.index >= 0 ? data.index : 0,
      verdeling: Array.isArray(data.verdeling) ? data.verdeling : [],
      doos: String(data.doos || '1'),
      pick: String(data.pick || ''),
    }
  } catch {
    return { index: 0, verdeling: [], doos: '1', pick: '' }
  }
}

export function schrijfInpakvoortgang(klantId, voortgang) {
  try {
    sessionStorage.setItem(VOORTGANG(klantId), JSON.stringify(voortgang))
  } catch {
    // De loop gaat door; het rapport gaat bij afronden naar Firestore.
  }
}

// Eén pickronde: het rapport-id plus het moment van picken. Een nieuwe ronde
// (ook met hetzelfde rapport-id) heeft een andere gepicktOp.
export function pickSleutel(pickrapportId, gepicktOp) {
  if (!pickrapportId) return ''
  return `${pickrapportId}|${gepicktOp || ''}`
}

function inpakrapportId({ klantId, pickrapportId, pickGepicktOp }) {
  if (!pickrapportId) return klantId
  const tijd = Date.parse(pickGepicktOp || '')
  return Number.isFinite(tijd) ? `${pickrapportId}-${tijd}` : pickrapportId
}

export function bouwInpakrapport({ klant, lijnen, verdeling, gebruiker, pickrapportId = '', pickGepicktOp = '' }) {
  const perSleutel = Object.fromEntries((lijnen || []).map((l) => [l.sleutel, l]))
  const regels = (verdeling || [])
    .map((v) => {
      const lijn = perSleutel[v.sleutel]
      const aantal = Number(v.aantal) || 0
      const doos = String(v.doos || '').trim()
      if (!lijn || !doos || aantal <= 0) return null
      const ordernummers = (lijn.ordernummers || [lijn.ordernummer]).filter(Boolean)
      return {
        doos,
        ordernummer: ordernummers.join(' · ') || lijn.ordernummer || '',
        ordernummers,
        orderId: lijn.orderId || '',
        regelnummer: lijn.regelnummer ?? '',
        artikelnummer: lijn.artikelnummer || '',
        artikelnaam: lijn.artikelnaam || '',
        eenheid: lijn.eenheid || '',
        locatieCode: (lijn.locatieCodes || []).filter(Boolean).join(', ') || lijn.locatieCode || '',
        aantal,
        bronnen: Array.isArray(lijn.bronnen) ? lijn.bronnen : [],
      }
    })
    .filter(Boolean)

  const id = inpakrapportId({ klantId: klant.id, pickrapportId, pickGepicktOp })
  return {
    id,
    klantId: klant.id,
    klantcode: klant.klantcode || '',
    klantNaam: klant.naam || '',
    pickrapportId: pickrapportId || '',
    pickGepicktOp: pickGepicktOp || '',
    afgerond: true,
    gebruiker: gebruiker || '',
    ingepaktOp: new Date().toISOString(),
    regels,
  }
}

// Wat er al in een doos zit, terug als verdeling voor het inpakscherm.
export function verdelingUitRapport(rapport, lijnen) {
  const bekend = new Set((lijnen || []).map((l) => l.sleutel))
  return (rapport?.regels || [])
    .map((r) => ({ sleutel: `art-${r.artikelnummer}`, doos: String(r.doos || ''), aantal: Number(r.aantal) || 0 }))
    .filter((v) => bekend.has(v.sleutel) && v.doos && v.aantal > 0)
}

export function alleLijnenIngepakt(lijnen, verdeling) {
  return (lijnen || []).length > 0 && lijnen.every((l) => restAantal(l, verdeling) <= 1e-6)
}

// Het inpakrapport van precies deze pickronde, of null.
// Oude rapporten (één per klant, zonder pickrapportId) tellen als ze na het picken zijn gemaakt.
export async function inpakrapportVoorPick(pickrapport) {
  if (!pickrapport?.klantId) return null
  const sleutel = pickSleutel(pickrapport.id, pickrapport.gepicktOp)
  const past = (r) =>
    r &&
    (r.pickrapportId
      ? pickSleutel(r.pickrapportId, r.pickGepicktOp) === sleutel
      : String(r.ingepaktOp || '') >= String(pickrapport.gepicktOp || ''))
  const lokaal = leesInpakrapportLokaal(pickrapport.klantId)
  let gevonden = past(lokaal) && lokaal.pickrapportId ? lokaal : null
  try {
    if (pickrapport.id) {
      const id = inpakrapportId({
        klantId: pickrapport.klantId,
        pickrapportId: pickrapport.id,
        pickGepicktOp: pickrapport.gepicktOp,
      })
      const snap = await getDoc(doc(db, 'inpakrapporten', id))
      if (snap.exists() && past(snap.data())) gevonden = nieuwer(gevonden, { id: snap.id, ...snap.data() })
    }
    if (!gevonden) {
      const snap = await getDoc(doc(db, 'inpakrapporten', pickrapport.klantId))
      if (snap.exists() && past(snap.data())) gevonden = { id: snap.id, ...snap.data() }
    }
  } catch {
    // Zonder Firestore alleen de lokale kopie.
  }
  return gevonden
}

function voegLocatieTekstToe(regel, code) {
  const locatie = String(code || '').trim()
  if (!locatie) return
  const bekend = String(regel.locatieCode || '')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean)
  if (bekend.includes(locatie)) return
  regel.locatieCode = bekend.length ? `${bekend.join(', ')}, ${locatie}` : locatie
}

function voegOrdernummersToe(regel, bron) {
  const nums = [...new Set([...(regel.ordernummers || []), ...((bron.ordernummers || [bron.ordernummer]).filter(Boolean))])]
  regel.ordernummers = nums
  regel.ordernummer = nums.join(' · ')
}

export function dozenVanRapport(regels) {
  const dozen = new Map()
  for (const r of regels || []) {
    if (!dozen.has(r.doos)) dozen.set(r.doos, new Map())
    const perRegel = dozen.get(r.doos)
    const sleutel = r.artikelnummer || [r.orderId, r.regelnummer].join('|')
    const bestaand = perRegel.get(sleutel)
    if (bestaand) {
      bestaand.aantal += Number(r.aantal) || 0
      voegLocatieTekstToe(bestaand, r.locatieCode)
      voegOrdernummersToe(bestaand, r)
    } else {
      const ordernummers = (r.ordernummers || [r.ordernummer]).filter(Boolean)
      perRegel.set(sleutel, {
        ...r,
        aantal: Number(r.aantal) || 0,
        ordernummers,
        ordernummer: ordernummers.join(' · ') || r.ordernummer || '',
      })
    }
  }
  return [...dozen.entries()]
    .sort(([a], [b]) => String(a).localeCompare(String(b), 'nl', { numeric: true }))
    .map(([doos, perRegel]) => [doos, [...perRegel.values()]])
}

export function schrijfInpakrapportLokaal(rapport) {
  try {
    sessionStorage.setItem(SLEUTEL(rapport.klantId), JSON.stringify(rapport))
  } catch {
    // Firestore is de kopie voor de pc.
  }
}

export function leesInpakrapportLokaal(klantId) {
  try {
    const raw = sessionStorage.getItem(SLEUTEL(klantId))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function nieuwer(a, b) {
  if (!a) return b
  if (!b) return a
  const tijdA = a.ingepaktOp || ''
  const tijdB = b.ingepaktOp || ''
  return String(tijdA) >= String(tijdB) ? a : b
}

// Eén document per pickronde, zodat eerdere rapporten in het overzicht blijven.
export async function slaInpakrapportOp(rapport) {
  await setDoc(doc(db, 'inpakrapporten', rapport.id || rapport.klantId), rapport)
}

export async function laadInpakrapportOpId(id) {
  const snap = await getDoc(doc(db, 'inpakrapporten', id))
  if (!snap.exists()) return null
  return { id: snap.id, ...snap.data() }
}

// Het laatste inpakrapport van deze klant.
export async function laadInpakrapport(klantId) {
  let opgeslagen = null
  try {
    const [oud, lijst] = await Promise.all([
      getDoc(doc(db, 'inpakrapporten', klantId)),
      getDocs(query(collection(db, 'inpakrapporten'), where('klantId', '==', klantId))),
    ])
    if (oud.exists()) opgeslagen = { id: oud.id, ...oud.data() }
    for (const d of lijst.docs) opgeslagen = nieuwer(opgeslagen, { id: d.id, ...d.data() })
  } catch {
    opgeslagen = null
  }
  return nieuwer(opgeslagen, leesInpakrapportLokaal(klantId))
}
