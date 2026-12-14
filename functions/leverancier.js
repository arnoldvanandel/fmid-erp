import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'

// Rol "leverancier" (bijv. Avres): een login voor een toeleverancier. Die heeft
// in firestore.rules nergens leesrechten; alles loopt via deze twee functies, die
// alleen de eigen openstaande inkooporders teruggeven, zonder prijzen.
// Welke leverancier het is, staat in users/{uid}.leverancierId (zet een beheerder
// onder Administratie).

const OPEN_STATUSSEN = ['besteld', 'deels ontvangen']
const OPTIES = { region: 'europe-west1', invoker: 'public', timeoutSeconds: 60, memory: '256MiB' }

async function leverancierVan(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Log eerst in.')
  const snap = await getFirestore().doc(`users/${request.auth.uid}`).get()
  const profiel = snap.data() || {}
  const leverancierId = String(profiel.leverancierId || '')
  if (profiel.role !== 'leverancier' || !leverancierId) {
    throw new HttpsError('permission-denied', 'Dit account is niet gekoppeld aan een leverancier.')
  }
  return { leverancierId, naam: profiel.naam || profiel.email || '' }
}

function datumTekst(waarde) {
  if (!waarde) return ''
  if (typeof waarde.toDate === 'function') return waarde.toDate().toISOString()
  return String(waarde)
}

// Open inkooporders van de eigen leverancier, met per regel alleen wat nodig is
// om gereed te melden, en per artikel de stickergegevens (labels).
export const leverancierOrders = onCall(OPTIES, async (request) => {
  const { leverancierId } = await leverancierVan(request)
  const db = getFirestore()
  const orderSnap = await db
    .collection('inkooporders')
    .where('leverancierId', '==', leverancierId)
    .where('status', 'in', OPEN_STATUSSEN)
    .get()

  const orders = []
  const artikelIds = new Set()
  for (const o of orderSnap.docs) {
    const order = o.data()
    const regelSnap = await db.collection('inkooporderregels').where('inkooporderId', '==', o.id).get()
    const regels = regelSnap.docs
      .map((r) => {
        const d = r.data()
        if (d.artikelId) artikelIds.add(d.artikelId)
        return {
          id: r.id,
          regelnummer: Number(d.regelnummer) || 0,
          artikelId: d.artikelId || '',
          artikelnummer: d.artikelnummer || '',
          artikelnaam: d.artikelnaam || '',
          leverancierArtikelnummer: d.leverancierArtikelnummer || '',
          eenheid: d.eenheid || '',
          aantal: Number(d.aantal) || 0,
          ontvangen: Number(d.ontvangen) || 0,
          gereed: d.gereed == null ? null : Number(d.gereed),
          gereedOp: datumTekst(d.gereedOp),
          gereedDoor: d.gereedDoor || '',
          leverdatum: d.leverdatum || order.verwachteLeverdatum || '',
        }
      })
      .sort((a, b) => a.regelnummer - b.regelnummer)
    orders.push({
      id: o.id,
      ordernummer: order.ordernummer || '',
      besteldatum: order.besteldatum || '',
      verwachteLeverdatum: order.verwachteLeverdatum || '',
      referentie: order.referentie || '',
      status: order.status || '',
      regels,
    })
  }
  orders.sort((a, b) => String(a.ordernummer).localeCompare(String(b.ordernummer), 'nl', { numeric: true }))

  // Alleen de labels van de artikelen, niet de rest (prijzen e.d.).
  const artikelen = []
  const ids = [...artikelIds]
  for (let i = 0; i < ids.length; i += 100) {
    const refs = ids.slice(i, i + 100).map((id) => db.collection('artikelen').doc(id))
    const snaps = await db.getAll(...refs, { fieldMask: ['artikelnummer', 'naam', 'labels'] })
    for (const s of snaps) {
      if (!s.exists) continue
      const d = s.data()
      artikelen.push({
        id: s.id,
        artikelnummer: d.artikelnummer || '',
        naam: d.naam || '',
        labels: Array.isArray(d.labels) ? d.labels : [],
      })
    }
  }
  // Zelfde sortering als vergelijkArtikelnummer in src/lib/labels.js.
  artikelen.sort((a, b) => String(a.artikelnummer).localeCompare(String(b.artikelnummer), 'nl', { sensitivity: 'base' }))

  return { orders, artikelen }
})

// Meldt hoeveel er van een inkooporderregel gereed is. Alleen voor een regel van
// een open inkooporder van de eigen leverancier, en niet meer dan besteld.
export const meldGereed = onCall(OPTIES, async (request) => {
  const { leverancierId, naam } = await leverancierVan(request)
  const regelId = String(request.data?.regelId || '')
  const gereed = Number(request.data?.gereed)
  if (!regelId || regelId.includes('/')) throw new HttpsError('invalid-argument', 'Geen orderregel gekozen.')
  if (!Number.isFinite(gereed) || gereed < 0) {
    throw new HttpsError('invalid-argument', 'Vul een aantal van 0 of meer in.')
  }

  const db = getFirestore()
  const regelRef = db.collection('inkooporderregels').doc(regelId)
  return db.runTransaction(async (tx) => {
    const regelSnap = await tx.get(regelRef)
    if (!regelSnap.exists) throw new HttpsError('not-found', 'Deze orderregel bestaat niet (meer).')
    const regel = regelSnap.data()
    const orderSnap = await tx.get(db.collection('inkooporders').doc(String(regel.inkooporderId || '-')))
    const order = orderSnap.data()
    if (!orderSnap.exists || order.leverancierId !== leverancierId) {
      throw new HttpsError('permission-denied', 'Deze orderregel hoort niet bij jouw bedrijf.')
    }
    if (!OPEN_STATUSSEN.includes(order.status)) {
      throw new HttpsError('failed-precondition', 'Deze inkooporder staat niet meer open.')
    }
    const besteld = Number(regel.aantal) || 0
    if (gereed > besteld) {
      throw new HttpsError('invalid-argument', `Er zijn maar ${besteld} besteld.`)
    }
    tx.update(regelRef, {
      gereed,
      gereedOp: FieldValue.serverTimestamp(),
      gereedDoor: naam,
    })
    return { gereed }
  })
})
