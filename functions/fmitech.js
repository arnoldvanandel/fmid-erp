import { randomUUID } from 'node:crypto'
import { getFirestore, FieldValue } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'
import { onDocumentUpdated } from 'firebase-functions/v2/firestore'
import { onRequest } from 'firebase-functions/v2/https'
import { defineSecret, defineString } from 'firebase-functions/params'
import { logger } from 'firebase-functions'

// Gedeeld geheim met FMI Tech (Laravel ERP_FMITECH_TOKEN).
const FMITECH_TOKEN = defineSecret('FMITECH_TOKEN')
const FMITECH_WEBHOOK_URL = defineString('FMITECH_WEBHOOK_URL', { default: '' })

const OPTIES = { region: 'europe-west1', secrets: [FMITECH_TOKEN], invoker: 'public' }

function json(res, status, body) {
  res.status(status).json(body)
}

function tokenUit(req) {
  const header = String(req.get('authorization') || '')
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : ''
}

function toegestaan(req) {
  const verwacht = FMITECH_TOKEN.value()
  const gekregen = tokenUit(req)
  return verwacht !== '' && gekregen !== '' && gekregen === verwacht
}

function tekst(waarde) {
  return String(waarde || '').trim()
}

function getal(waarde) {
  const n = Number(String(waarde ?? '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

function leesAantallen(tekstWaarde, hoofd) {
  const lijst = String(tekstWaarde || '')
    .split(/[;,\s/]+/)
    .map((t) => Number(t.replace(',', '.')))
    .filter((n) => Number.isFinite(n) && n > 0)
  if (hoofd > 0) lijst.push(hoofd)
  return [...new Set(lijst)].sort((a, b) => a - b)
}

function voorvoegsel(naam) {
  return String(naam || '')
    .normalize('NFD')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 3)
}

function onsArtikelnummer(klantNaam, klantArtikelnummer) {
  const prefix = voorvoegsel(klantNaam)
  const nummer = tekst(klantArtikelnummer)
  if (!nummer) return prefix
  if (!prefix || nummer.toUpperCase().startsWith(`${prefix}-`)) return nummer
  return `${prefix}-${nummer}`
}

function zoekTermen(artikelnummer, naam, klantArtikelnummer) {
  const termen = new Set()
  for (const bron of [artikelnummer, naam, klantArtikelnummer]) {
    for (const woord of String(bron || '').toLowerCase().split(/[^a-z0-9]+/)) {
      if (!woord) continue
      const stuk = woord.slice(0, 20)
      for (let i = 1; i <= stuk.length; i++) termen.add(stuk.slice(0, i))
    }
  }
  return [...termen]
}

function hoofdadres(klant) {
  return {
    naam: klant.naam || '',
    straat: klant.straat || '',
    postcode: klant.postcode || '',
    plaats: klant.plaats || '',
    land: klant.land || '',
  }
}

async function volgendNummer(db, teller, format) {
  const ref = db.collection('counters').doc(teller)
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const nieuw = (snap.exists ? Number(snap.data().laatsteNummer) || 0 : 0) + 1
    tx.set(ref, { laatsteNummer: nieuw }, { merge: true })
    return format(nieuw)
  })
}

async function vindAanbieding(db, aanvraagNummer) {
  const snap = await db.collection('calculaties').where('referentie', '==', aanvraagNummer).get()
  return snap.docs.find((d) => d.data().bron === 'fmitech') || null
}

async function vindKlant(db, sleutel) {
  const direct = await db.collection('klanten').doc(sleutel).get()
  if (direct.exists) return { klant: { id: direct.id, ...direct.data() } }

  const opCode = await db.collection('klanten').where('klantcode', '==', sleutel).limit(2).get()
  if (opCode.empty) return { klant: null }
  if (opCode.size > 1) return { fout: `Meerdere klanten met klantnummer ${sleutel}.` }
  const docSnap = opCode.docs[0]
  return { klant: { id: docSnap.id, ...docSnap.data() } }
}

async function zetBestandenOpArtikel(db, artikel, bestanden) {
  if (!Array.isArray(bestanden) || bestanden.length === 0) return
  const bucket = getStorage().bucket()
  for (const bestand of bestanden) {
    const naam = tekst(bestand.naam).replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'bestand'
    const buffer = Buffer.from(String(bestand.data || ''), 'base64')
    if (buffer.length === 0 || buffer.length > 20 * 1024 * 1024) {
      logger.warn('FMI Tech bestand overgeslagen', { artikel: artikel.artikelnummer, naam, bytes: buffer.length })
      continue
    }
    const storagePath = `artikelen/${artikel.id}/${Date.now()}-${naam}`
    const token = randomUUID()
    await bucket.file(storagePath).save(buffer, {
      contentType: tekst(bestand.contentType) || 'application/octet-stream',
      metadata: { metadata: { firebaseStorageDownloadTokens: token } },
    })
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(storagePath)}?alt=media&token=${token}`
    await db.collection('artikeldocumenten').add({
      artikelId: artikel.id,
      artikelnummer: artikel.artikelnummer || '',
      bestandsnaam: naam,
      storagePath,
      url,
      grootte: buffer.length,
      geuploadDoor: 'FMI Tech',
      datum: FieldValue.serverTimestamp(),
    })
  }
}

async function maakOfVindArtikel(db, { klant, artikelnummer, klantArtikelnummer, omschrijving }) {
  const bestaand = await db.collection('artikelen').where('artikelnummer', '==', artikelnummer).limit(1).get()
  if (!bestaand.empty) {
    const docSnap = bestaand.docs[0]
    return { id: docSnap.id, ...docSnap.data(), nieuw: false }
  }

  const payload = {
    artikelnummer,
    naam: omschrijving,
    eenheid: 'Stuks',
    artikeltype: 'Artikel',
    btwGroep: 'Hoog',
    barcodeDoos: '',
    barcodeZak: '',
    barcode: '',
    barcodeCodes: [],
    inkoopprijs: 0,
    inkoopprijsHoeveelheid: 1,
    verkoopprijs: 0,
    verkoopprijsHoeveelheid: 1,
    minVoorraad: 0,
    levertijd: 0,
    geblokkeerd: false,
    klantId: klant.id,
    klantcode: klant.klantcode || '',
    klantArtikelnummer,
    zoek: zoekTermen(artikelnummer, omschrijving, klantArtikelnummer),
    createdAt: FieldValue.serverTimestamp(),
  }
  const ref = await db.collection('artikelen').add(payload)
  return { id: ref.id, ...payload, nieuw: true }
}

// FMI Tech stuurt een nieuwe aanvraag. Er ontstaat één conceptaanbieding,
// dezelfde vorm als "Nieuwe aanbieding" in de ERP. Nog zonder calculatie.
export const importeerAanvraag = onRequest({ ...OPTIES, memory: '1GiB', timeoutSeconds: 120 }, async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { message: 'Alleen POST.' })
  if (!toegestaan(req)) return json(res, 401, { message: 'Ongeldig token.' })

  const body = req.body || {}
  const aanvraagNummer = tekst(body.aanvraagNummer)
  const erpKlantId = tekst(body.erpKlantId)
  const regels = Array.isArray(body.regels) ? body.regels : []

  if (!aanvraagNummer) return json(res, 422, { message: 'aanvraagNummer ontbreekt.' })
  if (!erpKlantId) return json(res, 422, { message: 'erpKlantId ontbreekt. Koppel het portaalbedrijf aan een ERP-klant.' })
  if (regels.length === 0) return json(res, 422, { message: 'De aanvraag heeft geen regels.' })

  const db = getFirestore()
  const bestaand = await vindAanbieding(db, aanvraagNummer)
  if (bestaand) {
    return json(res, 200, {
      calculatieId: bestaand.id,
      calculatienummer: bestaand.data().calculatienummer || '',
      aangemaakt: false,
    })
  }

  const gevonden = await vindKlant(db, erpKlantId)
  if (gevonden.fout) return json(res, 422, { message: gevonden.fout })
  if (!gevonden.klant) return json(res, 422, { message: `ERP-klantnummer ${erpKlantId} niet gevonden.` })
  const klant = gevonden.klant
  if (klant.geblokkeerd) return json(res, 422, { message: `Klant ${klant.klantcode || klant.naam} is geblokkeerd.` })

    const artikelRegels = []
  for (const regel of regels) {
    const regelNummer = getal(regel.regelNummer) || artikelRegels.length + 1
    const klantNummer = tekst(regel.artikelnummer) || `${aanvraagNummer}-${regelNummer}`
    const onsNummer = onsArtikelnummer(klant.naam, klantNummer)
    const omschrijving = tekst(regel.omschrijving) || klantNummer
    const artikel = await maakOfVindArtikel(db, {
      klant,
      artikelnummer: onsNummer,
      klantArtikelnummer: klantNummer,
      omschrijving,
    })
    if (artikel.geblokkeerd) {
      return json(res, 422, { message: `Artikel ${artikel.artikelnummer} is geblokkeerd.` })
    }
    if (artikel.nieuw) {
      await zetBestandenOpArtikel(db, artikel, regel.bestanden)
    }

    const hoofd = getal(regel.aantal)
    const aantallen = leesAantallen(regel.series, hoofd > 0 ? hoofd : 1)
    const extra = [tekst(regel.materiaal), tekst(regel.tolerantie), tekst(regel.oppervlaktebehandeling)]
      .filter(Boolean)
      .join(', ')
    for (const aantal of aantallen) {
      artikelRegels.push({
        artikelId: artikel.id,
        artikelnummer: artikel.artikelnummer || onsNummer,
        omschrijving: extra ? `${omschrijving} (${extra})` : omschrijving,
        klantArtikelnummer: klantNummer,
        revisie: '',
        eenheid: artikel.eenheid || 'Stuks',
        aantal,
        prijs: 0,
        fmitechRegelNummer: regelNummer,
        hoofdAantal: aantal === (hoofd > 0 ? hoofd : aantallen[0]),
      })
    }
  }

  const calculatienummer = await volgendNummer(db, 'calculaties', (n) => `CA-${String(n).padStart(6, '0')}`)
  const vandaag = new Date().toISOString().slice(0, 10)
  const aanbieding = {
    calculatienummer,
    soort: 'artikelen',
    bron: 'fmitech',
    status: 'concept',
    calculatiedatum: vandaag,
    klantId: klant.id,
    klantcode: klant.klantcode || '',
    klantNaam: klant.naam || '',
    adres: hoofdadres(klant),
    contactpersoon: tekst(body.contactpersoon) || klant.contactpersoon || '',
    taal: klant.taal || 'nl',
    valuta: klant.valuta || 'EUR',
    artikelnummer: [...new Set(artikelRegels.map((r) => r.artikelnummer))].join(', '),
    omschrijving: artikelRegels.length === 1 ? artikelRegels[0].omschrijving : `${artikelRegels.length} artikelregels`,
    artikelRegels,
    artikelIds: [...new Set(artikelRegels.map((r) => r.artikelId).filter(Boolean))],
    aantallen: artikelRegels.map((r) => r.aantal),
    regels: artikelRegels.map((r) => ({ aantal: r.aantal, prijs: 0 })),
    referentie: aanvraagNummer,
    fmitechAanvraagNummer: aanvraagNummer,
    fmitechAkkoordUrl: tekst(body.akkoordUrl),
    leveringsvoorwaarde: klant.leveringsvoorwaarde || '',
    levertijd: '',
    geldigDagen: 30,
    betalingstermijn: Number(klant.betalingstermijn ?? 30),
    opmerkingen: tekst(body.opmerkingen),
    notities: [
      `Aanvraag ${aanvraagNummer} uit FMI Tech.`,
      tekst(body.projectreferentie) ? `Project: ${tekst(body.projectreferentie)}` : '',
      tekst(body.gewensteLeverdatum) ? `Gewenste leverdatum: ${tekst(body.gewensteLeverdatum)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    behandeldDoor: 'FMI Tech',
    aangemaaktDoor: 'FMI Tech',
    datum: FieldValue.serverTimestamp(),
  }

  const ref = await db.collection('calculaties').add(aanbieding)
  logger.info('FMI Tech aanvraag geïmporteerd', { aanvraagNummer, calculatienummer, id: ref.id })
  return json(res, 200, { calculatieId: ref.id, calculatienummer, aangemaakt: true })
})

// Na akkoord in het portaal: verkooporder met de hoofdhoeveelheid van elke regel.
export const orderUitAanvraag = onRequest(OPTIES, async (req, res) => {
  if (req.method !== 'POST') return json(res, 405, { message: 'Alleen POST.' })
  if (!toegestaan(req)) return json(res, 401, { message: 'Ongeldig token.' })

  const aanvraagNummer = tekst(req.body?.aanvraagNummer)
  if (!aanvraagNummer) return json(res, 422, { message: 'aanvraagNummer ontbreekt.' })

  const db = getFirestore()
  const docSnap = await vindAanbieding(db, aanvraagNummer)
  if (!docSnap) return json(res, 404, { message: `Geen ERP-aanbieding voor ${aanvraagNummer}.` })

  const aanbieding = docSnap.data()
  const gevraagd = Array.isArray(req.body?.regelNummers)
    ? [...new Set(req.body.regelNummers.map(getal).filter((n) => n > 0))]
    : []

  const klantSnap = await db.collection('klanten').doc(aanbieding.klantId).get()
  if (!klantSnap.exists) return json(res, 422, { message: 'Klant van de aanbieding niet gevonden.' })
  const klant = { id: klantSnap.id, ...klantSnap.data() }

  const gekozenAantal = new Map()
  for (const rij of Array.isArray(req.body?.aantallen) ? req.body.aantallen : []) {
    const nr = getal(rij?.regelNummer)
    const aantal = getal(rij?.aantal)
    if (nr > 0 && aantal > 0) gekozenAantal.set(nr, aantal)
  }

  const metPrijs = (aanbieding.artikelRegels || []).filter((r) => getal(r.aantal) > 0 && getal(r.prijs) >= 0)
  const bron = metPrijs.length > 0 ? metPrijs : (aanbieding.artikelRegels || [])
  const perRegel = new Map()
  for (const regel of bron) {
    const nr = getal(regel.fmitechRegelNummer)
    const sleutel = nr > 0 ? nr : `los-${perRegel.size}`
    const lijst = perRegel.get(sleutel) || []
    lijst.push(regel)
    perRegel.set(sleutel, lijst)
  }
  let teOrdenen = []
  for (const [sleutel, lijst] of perRegel) {
    if (gevraagd.length > 0 && typeof sleutel === 'number' && !gevraagd.includes(sleutel)) continue
    const gewenst = typeof sleutel === 'number' ? gekozenAantal.get(sleutel) : undefined
    const gekozen = (gewenst ? lijst.find((r) => getal(r.aantal) === gewenst) : null)
      || lijst.find((r) => r.hoofdAantal)
      || lijst[0]
    if (gekozen) teOrdenen.push(gekozen)
  }
  if (teOrdenen.length === 0) return json(res, 422, { message: 'De aanbieding heeft geen regels om te bestellen.' })

  let orderRef = null
  let ordernummer = ''
  let hoogsteRegelnummer = 0
  const alBesteld = new Set()
  if (aanbieding.verkooporderId) {
    const orderSnap = await db.collection('verkooporders').doc(aanbieding.verkooporderId).get()
    if (orderSnap.exists) {
      orderRef = orderSnap.ref
      ordernummer = orderSnap.data().ordernummer || aanbieding.verkoopordernummer || ''
      const regelsSnap = await db.collection('verkooporderregels').where('verkooporderId', '==', orderSnap.id).get()
      for (const regelDoc of regelsSnap.docs) {
        const data = regelDoc.data()
        const nr = getal(data.fmitechRegelNummer)
        if (nr > 0) alBesteld.add(nr)
        alBesteld.add(`a:${data.artikelnummer}|${getal(data.aantal)}`)
        hoogsteRegelnummer = Math.max(hoogsteRegelnummer, getal(data.regelnummer))
      }
    }
  }

  const nogNiet = teOrdenen.filter((r) => {
    const nr = getal(r.fmitechRegelNummer)
    if (nr > 0 && alBesteld.has(nr)) return false
    return !alBesteld.has(`a:${r.artikelnummer}|${getal(r.aantal)}`)
  })
  if (orderRef && nogNiet.length === 0) {
    return json(res, 200, { ordernummer, aangemaakt: false })
  }
  teOrdenen = nogNiet

  if (!orderRef) {
    const adres = aanbieding.adres || hoofdadres(klant)
    ordernummer = await volgendNummer(db, 'verkooporders', (n) => `VO-${String(n).padStart(6, '0')}`)
    orderRef = await db.collection('verkooporders').add({
      ordernummer,
      klantId: klant.id,
      klantcode: klant.klantcode || '',
      klantNaam: klant.naam || aanbieding.klantNaam || '',
      status: 'bevestigd',
      orderdatum: new Date().toISOString().slice(0, 10),
      gewensteLeverdatum: '',
      referentie: aanvraagNummer,
      contactpersoon: aanbieding.contactpersoon || klant.contactpersoon || '',
      verkoper: 'FMI Tech',
      leveringsvoorwaarde: aanbieding.leveringsvoorwaarde || klant.leveringsvoorwaarde || '',
      leveringswijze: klant.leveringswijze || '',
      leveradresKeuze: 'hoofdadres',
      leveradres: adres,
      factuuradresKeuze: 'hoofdadres',
      factuuradres: adres,
      btwGroep: klant.btwGroep || 'NL',
      btwNummer: klant.btwNummer || '',
      valuta: aanbieding.valuta || klant.valuta || 'EUR',
      betalingstermijn: Number(aanbieding.betalingstermijn ?? klant.betalingstermijn ?? 30),
      taal: aanbieding.taal || klant.taal || 'nl',
      opmerkingen: `Akkoord via FMI Tech op aanvraag ${aanvraagNummer}.`,
      aangemaaktDoor: 'FMI Tech',
      bron: 'fmitech',
      fmitechAanvraagNummer: aanvraagNummer,
      calculatieId: docSnap.id,
      datum: FieldValue.serverTimestamp(),
    })
  }

  let regelnummer = hoogsteRegelnummer
  for (const regel of teOrdenen) {
    const artikelSnap = regel.artikelId ? await db.collection('artikelen').doc(regel.artikelId).get() : null
    const artikel = artikelSnap?.exists ? artikelSnap.data() : {}
    regelnummer += 10
    await db.collection('verkooporderregels').add({
      verkooporderId: orderRef.id,
      regelnummer,
      fmitechRegelNummer: getal(regel.fmitechRegelNummer) || null,
      artikelId: regel.artikelId || '',
      artikelnummer: regel.artikelnummer || '',
      artikelnaam: regel.omschrijving || artikel.naam || '',
      eenheid: regel.eenheid || artikel.eenheid || 'Stuks',
      btwGroep: artikel.btwGroep || 'Hoog',
      aantal: getal(regel.aantal),
      prijs: getal(regel.prijs),
      leverdatum: '',
      klantArtikelnummer: tekst(regel.klantArtikelnummer),
      geleverd: 0,
      gefactureerd: 0,
    })
    const nr = getal(regel.fmitechRegelNummer)
    if (nr > 0) alBesteld.add(nr)
  }

  const hoofdNummers = [...perRegel.keys()].filter((sleutel) => typeof sleutel === 'number')
  const allesBesteld = hoofdNummers.length > 0 && hoofdNummers.every((n) => alBesteld.has(n))
  await docSnap.ref.update({
    ...(allesBesteld ? { status: 'akkoord' } : {}),
    verkooporderId: orderRef.id,
    verkoopordernummer: ordernummer,
    gewijzigdOp: FieldValue.serverTimestamp(),
  })

  logger.info('Verkooporder uit FMI Tech akkoord', { aanvraagNummer, ordernummer, regels: teOrdenen.length })
  return json(res, 200, { ordernummer, aangemaakt: true })
})

// Als de aanbieding in ERP gemaild is, de PDF en prijzen naar het portaal sturen.
export const offerteNaarFmitech = onDocumentUpdated(
  { document: 'calculaties/{id}', region: 'europe-west1', secrets: [FMITECH_TOKEN] },
  async (event) => {
    const before = event.data?.before?.data() || {}
    const after = event.data?.after?.data() || {}
    if (after.bron !== 'fmitech') return
    if (!after.offerteStoragePath) return
    if (before.fmitechSyncTeller === after.fmitechSyncTeller) return
    if (!['verstuurd', 'akkoord'].includes(after.status)) return

    const url = FMITECH_WEBHOOK_URL.value()
    if (!url) {
      logger.error('FMITECH_WEBHOOK_URL ontbreekt, offerte niet teruggestuurd', { id: event.params.id })
      return
    }

    const [buffer] = await getStorage().bucket().file(after.offerteStoragePath).download()
    const regels = (after.artikelRegels || []).map((r) => ({
      // Zonder fmitechRegelNummer (handmatig aangepaste aanbieding) valt terug op 1.
      regelNummer: getal(r.fmitechRegelNummer) || 1,
      aantal: getal(r.aantal),
      prijsPerStuk: getal(r.prijs),
      hoofdAantal: Boolean(r.hoofdAantal),
    }))

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${FMITECH_TOKEN.value()}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        aanvraagNummer: after.fmitechAanvraagNummer || after.referentie,
        calculatienummer: after.calculatienummer || '',
        geldigDagen: getal(after.geldigDagen) || 30,
        pdfBase64: buffer.toString('base64'),
        regels,
      }),
    })

    if (!response.ok) {
      const fout = await response.text()
      logger.error('FMI Tech webhook weigerde de offerte', { status: response.status, fout })
      throw new Error(`FMI Tech webhook ${response.status}`)
    }
    logger.info('Offerte teruggestuurd naar FMI Tech', { aanvraag: after.referentie })
  }
)
