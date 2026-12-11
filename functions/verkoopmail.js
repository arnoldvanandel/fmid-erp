import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { defineSecret, defineString } from 'firebase-functions/params'
import { logger } from 'firebase-functions'
import { isAlgemeneFout, leesBestelling, metMailbox } from './verkoopmailLezen.js'
import { beoordeelMails, dagenTerug, maakRapport } from './verkoopmailVergelijk.js'

// Scan van de verkoopmail: leest nieuwe mails, vergelijkt de bestellingen met de
// verkooporders uit Axapta en mailt de verschillen. Loopt op werkdagen om 8:00
// en 14:00 uur en met de knop op de pagina Verkoopmail. Wijzigt geen orders.
//
//   verkoopmails/{id}          per mail wat eruit gelezen is (geen mailtekst)
//   verkoopmailScan/status     laatste scan en de gevonden verschillen
//   instellingen/verkoopmail   { actief }: automatisch scannen aan of uit
//
// Geheimen:  firebase functions:secrets:set VERKOOPMAIL_WACHTWOORD
//            firebase functions:secrets:set ANTHROPIC_API_KEY
const VERKOOPMAIL_HOST = defineString('VERKOOPMAIL_HOST')
const VERKOOPMAIL_USER = defineString('VERKOOPMAIL_USER')
const VERKOOPMAIL_RAPPORT_NAAR = defineString('VERKOOPMAIL_RAPPORT_NAAR')
const VERKOOPMAIL_WACHTWOORD = defineSecret('VERKOOPMAIL_WACHTWOORD')
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY')

// Tijdelijk loopt de scan niet hier maar op een pc, via Claude met een
// abonnement (mailproef/scan.mjs). Die gebruikt dezelfde onderdelen. Daarom staan
// scanVerkoopmail en scanVerkoopmailNu nog niet in index.js.

const APP_URL = 'https://fmid-erp-fc354.web.app/verkoopmail'
// Zo ver kijkt elke scan terug. Een bestelling die nog niet is ingevoerd, blijft
// dus twee weken in het rapport staan, tenzij iemand hem op Afgehandeld zet.
export const DAGEN_TERUG = 14
const MAX_POGINGEN = 3
const TEGELIJK = 3
const VASTGELOPEN_MS = 10 * 60 * 1000

const OPTIES = {
  region: 'europe-west1',
  secrets: [VERKOOPMAIL_WACHTWOORD, ANTHROPIC_API_KEY],
  timeoutSeconds: 540,
  memory: '1GiB',
}

// Eén scan tegelijk: twee scans door elkaar zouden elke mail dubbel laten lezen.
async function claimScan(db, statusRef, door) {
  return db.runTransaction(async (tx) => {
    const status = (await tx.get(statusRef)).data()
    const gestart = status?.gestartOp?.toMillis?.() || 0
    if (status?.bezig && Date.now() - gestart < VASTGELOPEN_MS) return false
    tx.set(statusRef, { bezig: true, gestartOp: FieldValue.serverTimestamp(), gestartDoor: door }, { merge: true })
    return true
  })
}

// De mails die nog niet (goed) gelezen zijn, elk met het aantal eerdere pogingen.
export async function bepaalTeLezen(db, koppen) {
  const refs = koppen.map((k) => db.collection('verkoopmails').doc(k.id))
  const bekend = new Map(refs.length ? (await db.getAll(...refs)).map((s) => [s.id, s.data()]) : [])

  // Na invoer zet een collega het ordernummer voor het onderwerp; dat nummer
  // is nodig om de order te vinden.
  for (const kop of koppen) {
    const oud = bekend.get(kop.id)
    if (oud && oud.onderwerp !== kop.onderwerp) {
      await db.collection('verkoopmails').doc(kop.id).update({ onderwerp: kop.onderwerp })
    }
  }

  return koppen
    .filter((k) => {
      const oud = bekend.get(k.id)
      return !oud || (oud.status === 'fout' && (oud.pogingen || 0) < MAX_POGINGEN)
    })
    .map((k) => ({ ...k, pogingen: bekend.get(k.id)?.pogingen || 0 }))
}

// Legt vast wat er uit een mail gelezen is, of waarom dat niet lukte.
export async function bewaarMail(db, kop, { bestelling, fout }) {
  await db.collection('verkoopmails').doc(kop.id).set({
    onderwerp: kop.onderwerp,
    van: kop.van,
    maildatum: kop.maildatum,
    pogingen: kop.pogingen + 1,
    verwerktOp: FieldValue.serverTimestamp(),
    afgehandeld: false,
    ...(bestelling ? { ...bestelling, status: 'gelezen', fout: '' } : { status: 'fout', fout: String(fout).slice(0, 300) }),
  })
}

async function leesNieuweMails(db, sinds, config) {
  return metMailbox({ ...config.mailbox, sinds }, async ({ koppen, haal }) => {
    const teLezen = await bepaalTeLezen(db, koppen)
    let gelezen = 0
    for (let i = 0; i < teLezen.length; i += TEGELIJK) {
      await Promise.all(
        teLezen.slice(i, i + TEGELIJK).map(async (kop) => {
          try {
            const bestelling = await leesBestelling(await haal(kop.uid), { apiKey: config.apiKey })
            await bewaarMail(db, kop, { bestelling })
            gelezen += 1
          } catch (err) {
            if (isAlgemeneFout(err)) throw new Error(`Claude is niet beschikbaar: ${err.message}`)
            logger.warn('Verkoopmail lezen mislukt', { id: kop.id, error: err.message })
            await bewaarMail(db, kop, { fout: err.message })
          }
        })
      )
    }
    return gelezen
  })
}

async function haalOrders(db, mails) {
  const orders = new Map()
  const voegToe = (snap) => snap.docs.forEach((d) => orders.set(d.id, { id: d.id, ...d.data() }))
  // Ruimer dan de mails: een herinnering kan over een oudere bestelling gaan.
  voegToe(await db.collection('verkooporders').where('orderdatum', '>=', dagenTerug(120)).get())

  const uitkomsten = beoordeelMails(mails, [...orders.values()], new Map())
  const nummers = new Set(uitkomsten.map((u) => u.ordernummer).filter(Boolean))
  const regels = new Map()
  await Promise.all(
    [...orders.values()]
      .filter((o) => nummers.has(o.ordernummer))
      .map(async (o) => {
        const snap = await db.collection('verkooporderregels').where('verkooporderId', '==', o.id).get()
        regels.set(o.id, snap.docs.map((d) => d.data()))
      })
  )
  return { orders: [...orders.values()], regels }
}

export async function mailRapport(db, rapport, naar) {
  await db.collection('mail').add({
    // Meer adressen mogen, gescheiden door een komma.
    to: naar.split(',').map((a) => a.trim()).filter(Boolean),
    message: { subject: rapport.subject, text: rapport.text, html: rapport.html },
    soort: 'verkoopmail',
    verzondenDoor: 'Verkoopmail-scan',
    datum: FieldValue.serverTimestamp(),
  })
}

// Vergelijkt alle gelezen bestellingen met Axapta, mailt het rapport en zet de
// uitkomst klaar voor de pagina Verkoopmail.
export async function rondScanAf({ db, door, sinds, nieuweMails, rapportNaar }) {
  const snap = await db.collection('verkoopmails').where('maildatum', '>=', sinds).get()
  const mails = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
  const { orders, regels } = await haalOrders(db, mails)
  const uitkomsten = beoordeelMails(mails, orders, regels)
  const mislukt = mails.filter((m) => m.status === 'fout' && !m.afgehandeld)
  const rapport = maakRapport({ uitkomsten, mislukt, nieuweMails, sinds, appUrl: APP_URL })

  await mailRapport(db, rapport, rapportNaar)
  await db.doc('verkoopmailScan/status').set({
    bezig: false,
    laatsteScan: FieldValue.serverTimestamp(),
    gestartDoor: door,
    nieuweMails,
    sinds,
    bestellingen: uitkomsten.length,
    uitkomsten: uitkomsten.filter((u) => u.verschillen.length),
    mislukt: mislukt.map((m) => ({ id: m.id, van: m.van, onderwerp: m.onderwerp, fout: m.fout })),
    fout: '',
  })
  return { rapport, bestellingen: uitkomsten.length }
}

// Geeft { aantal, nieuweMails }, of null als er al een scan loopt.
export async function voerScanUit({ db, door, config }) {
  const statusRef = db.doc('verkoopmailScan/status')
  if (!(await claimScan(db, statusRef, door))) return null

  try {
    const sinds = dagenTerug(DAGEN_TERUG)
    const nieuweMails = await leesNieuweMails(db, sinds, config)

    const { rapport, bestellingen } = await rondScanAf({ db, door, sinds, nieuweMails, rapportNaar: config.rapportNaar })
    logger.info('Verkoopmail gescand', { nieuweMails, bestellingen, verschillen: rapport.aantal })
    return { aantal: rapport.aantal, nieuweMails }
  } catch (err) {
    logger.error('Verkoopmail scannen mislukt', { error: err.message })
    await statusRef.set({ bezig: false, fout: err.message, foutOp: FieldValue.serverTimestamp() }, { merge: true })
    throw err
  }
}

function configUitParams() {
  return {
    mailbox: {
      host: VERKOOPMAIL_HOST.value(),
      port: 993,
      user: VERKOOPMAIL_USER.value(),
      pass: VERKOOPMAIL_WACHTWOORD.value(),
    },
    apiKey: ANTHROPIC_API_KEY.value(),
    rapportNaar: VERKOOPMAIL_RAPPORT_NAAR.value(),
  }
}

// Niet opnieuw proberen bij een fout: dat zou dubbele rapportmails kunnen geven.
// De volgende scan pakt vanzelf op wat is blijven liggen.
export const scanVerkoopmail = onSchedule(
  { ...OPTIES, schedule: '0 8,14 * * 1-5', timeZone: 'Europe/Amsterdam', retryCount: 0 },
  async () => {
    const db = getFirestore()
    const instelling = (await db.doc('instellingen/verkoopmail').get()).data()
    if (instelling?.actief === false) {
      logger.info('Verkoopmail-scan staat uit')
      return
    }
    const config = configUitParams()
    try {
      await voerScanUit({ db, door: 'Automatisch', config })
    } catch (err) {
      const melding = `De scan van de verkoopmail is mislukt: ${err.message}`
      await mailRapport(
        db,
        { subject: 'Verkoopmail: scan mislukt', text: melding, html: `<p>${melding.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>` },
        config.rapportNaar
      )
    }
  }
)

export const scanVerkoopmailNu = onCall({ ...OPTIES, invoker: 'public' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Log in om de verkoopmail te scannen.')
  const db = getFirestore()
  const profiel = (await db.doc(`users/${request.auth.uid}`).get()).data()
  if (!['invoer', 'admin'].includes(profiel?.role)) {
    throw new HttpsError('permission-denied', 'Geen rechten om de verkoopmail te scannen.')
  }
  let uitkomst
  try {
    uitkomst = await voerScanUit({ db, door: profiel.naam || profiel.email || '', config: configUitParams() })
  } catch (err) {
    throw new HttpsError('internal', err.message)
  }
  if (!uitkomst) throw new HttpsError('failed-precondition', 'Er loopt al een scan. Wacht tot die klaar is.')
  return uitkomst
})
