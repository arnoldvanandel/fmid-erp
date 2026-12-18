import { collection, documentId, getDoc, getDocs, doc, limit, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { laadLooproute, sorteerPicksOpLooproute } from './looproute'
import { alleLijnenIngepakt, inpakrapportVoorPick, pickSleutel, verdelingUitRapport } from './inpakrapport'
import { laadPickrapport } from './pickrapport'
import { groepeerPickstappen } from './pickVerpakking'
import { laadVerkooporderVoorAfdruk } from './verkooporders'

// Firestore staat max. 30 waarden per 'in'-query toe.
export async function haalOpIn(collectie, veld, waarden) {
  const uniek = [...new Set(waarden.filter(Boolean))]
  const docs = []
  for (let i = 0; i < uniek.length; i += 30) {
    const snap = await getDocs(query(collection(db, collectie), where(veld, 'in', uniek.slice(i, i + 30))))
    docs.push(...snap.docs.map((d) => ({ id: d.id, ...d.data() })))
  }
  return docs
}

// Vervangende artikelen: voor een A-artikel mag het BON-artikel met hetzelfde
// nummer gepakt worden als het A-artikel niet (genoeg) op voorraad is
// (A104 15-15 -> BON104 15-15, A108a 1/2-15 -> BON108A 1/2-15). Het BON-artikel
// wordt dan omgeboekt naar het A-artikel (zie boekOmboekingen in lib/voorraad.js)
// en als A-artikel geleverd.
export function vervangendeNummers(artikelnummer) {
  const m = /^A(.+)$/i.exec(String(artikelnummer || '').trim())
  if (!m) return []
  const rest = m[1]
  const [eerste, ...overig] = rest.split(' ')
  return [...new Set([`BON${rest}`, `BON${rest.toUpperCase()}`, `BON${[eerste.toUpperCase(), ...overig].join(' ')}`])]
}

// Bij Bonfix gaat het BON-artikel voor en is het A-artikel het alternatief.
// Een klant kan dit ook zelf aan of uit hebben (bonArtikelenEerst).
export function bonArtikelenEerst(klant) {
  if (!klant) return false
  if (typeof klant.bonArtikelenEerst === 'boolean') return klant.bonArtikelenEerst
  return /bonfix/i.test(String(klant.naam || ''))
}

async function verdeelOverVoorraad(openRegels, { bonEerst = false } = {}) {
  const kandidaten = openRegels.flatMap((r) => vervangendeNummers(r.artikelnummer))
  const vervangers = await haalOpIn('artikelen', 'artikelnummer', kandidaten)
  const vervangerVan = {}
  for (const r of openRegels) {
    const nummers = vervangendeNummers(r.artikelnummer)
    const v = vervangers.find((a) => nummers.includes(a.artikelnummer) && !a.geblokkeerd)
    if (v) vervangerVan[r.id] = v
  }

  const standen = (
    await haalOpIn('voorraadstanden', 'artikelId', [
      ...openRegels.map((r) => r.artikelId),
      ...Object.values(vervangerVan).map((v) => v.id),
    ])
  ).filter((s) => Number(s.aantal) > 0)

  const locatieDocs = await haalOpIn(
    'locaties',
    documentId(),
    standen.map((s) => s.locatieId)
  )
  const locatiesById = Object.fromEntries(locatieDocs.map((l) => [l.id, l]))

  // Voorraad per artikel+locatie die nog vrij is (één artikel kan op twee regels staan).
  const vrij = Object.fromEntries(standen.map((s) => [s.id, Number(s.aantal)]))
  const picks = []
  const tekorten = []

  for (const r of openRegels) {
    let nodig = r.nogTeLeveren
    const v = vervangerVan[r.id]
    const eigen = standen.filter((s) => s.artikelId === r.artikelId).sort((a, b) => vrij[b.id] - vrij[a.id])
    const vervangend = v ? standen.filter((s) => s.artikelId === v.id).sort((a, b) => vrij[b.id] - vrij[a.id]) : []
    const plekken = bonEerst ? [...vervangend, ...eigen] : [...eigen, ...vervangend]
    for (const s of plekken) {
      if (nodig <= 0) break
      const pak = Math.min(nodig, vrij[s.id])
      if (pak <= 0) continue
      vrij[s.id] -= pak
      nodig -= pak
      const isVervanger = v && s.artikelId === v.id
      picks.push({
        sleutel: `${r.id}-${s.id}`,
        regelId: r.id,
        regelnummer: r.regelnummer,
        orderId: r.orderId || '',
        ordernummer: r.ordernummer || '',
        artikelId: s.artikelId,
        artikelnummer: isVervanger ? v.artikelnummer : r.artikelnummer,
        artikelnaam: isVervanger ? v.naam : r.artikelnaam,
        vervangt: isVervanger ? r.artikelnummer : '',
        omboekenNaarId: isVervanger ? r.artikelId : '',
        locatieId: s.locatieId,
        klantArtikelnummer: r.klantArtikelnummer || '',
        eenheid: r.eenheid,
        // Locatiecode altijd uit `locaties` (niet uit een eventueel verkeerde
        // kopie op de voorraadstand), zodat de picklijst nooit een aantal toont.
        locatieCode: locatiesById[s.locatieId]?.code || s.locatieCode || '',
        sorteercode: Number(locatiesById[s.locatieId]?.sorteercode) || 0,
        aantal: pak,
        voorraadOpLocatie: Number(s.aantal),
        opLocatie: Number(s.aantal), // alias voor bestaande order-picklijst
      })
    }
    if (nodig > 0) {
      tekorten.push({
        regelId: r.id,
        regelnummer: r.regelnummer,
        orderId: r.orderId || '',
        ordernummer: r.ordernummer || '',
        artikelnummer: r.artikelnummer,
        artikelnaam: r.artikelnaam,
        eenheid: r.eenheid,
        artikelId: r.artikelId || '',
        nodig: r.nogTeLeveren,
        tekort: nodig,
        vervanger: v?.artikelnummer || '',
      })
    }
  }

  // Ook locaties tonen die voorraad hebben, maar niet nodig waren voor de
  // voorgestelde verdeling (één volle locatie verbergt anders de rest).
  const gezien = new Set(picks.map((p) => `${p.regelId}__${p.artikelId}__${p.locatieId}`))
  for (const r of openRegels) {
    const v = vervangerVan[r.id]
    const eigen = {
      artikelId: r.artikelId,
      artikelnummer: r.artikelnummer,
      artikelnaam: r.artikelnaam,
      vervangt: '',
      omboekenNaarId: '',
    }
    const vervangend = v
      ? {
          artikelId: v.id,
          artikelnummer: v.artikelnummer,
          artikelnaam: v.naam,
          vervangt: r.artikelnummer,
          omboekenNaarId: r.artikelId,
        }
      : null
    const bronnen = bonEerst
      ? [...(vervangend ? [vervangend] : []), eigen]
      : [eigen, ...(vervangend ? [vervangend] : [])]
    for (const bron of bronnen) {
      if (!bron.artikelId) continue
      for (const s of standen.filter((x) => x.artikelId === bron.artikelId)) {
        const sleutel = `${r.id}__${bron.artikelId}__${s.locatieId}`
        if (gezien.has(sleutel)) continue
        gezien.add(sleutel)
        picks.push({
          sleutel: `${r.id}-${s.id}-extra`,
          regelId: r.id,
          regelnummer: r.regelnummer,
          orderId: r.orderId || '',
          ordernummer: r.ordernummer || '',
          artikelId: bron.artikelId,
          artikelnummer: bron.artikelnummer,
          artikelnaam: bron.artikelnaam,
          vervangt: bron.vervangt,
          omboekenNaarId: bron.omboekenNaarId,
          locatieId: s.locatieId,
          klantArtikelnummer: r.klantArtikelnummer || '',
          eenheid: r.eenheid,
          locatieCode: locatiesById[s.locatieId]?.code || s.locatieCode || '',
          sorteercode: Number(locatiesById[s.locatieId]?.sorteercode) || 0,
          aantal: 0,
          voorraadOpLocatie: Number(s.aantal),
          opLocatie: Number(s.aantal),
        })
      }
    }
  }

  const looproute = await laadLooproute()
  let gesorteerd = sorteerPicksOpLooproute(picks, {
    locatiesById,
    afstanden: looproute.afstanden,
    startZone: looproute.startZone,
  })
  // Bij Bonfix: eerst alle BON-regels, daarna de A-artikelen als alternatief.
  if (bonEerst) {
    gesorteerd = [...gesorteerd].sort((a, b) => Number(!a.vervangt) - Number(!b.vervangt))
  }

  return { picks: gesorteerd, tekorten, locatiesById, looproute }
}

// Zelfde artikel op dezelfde locatie (uit meerdere orders) samenvoegen tot één
// pickregel, met de betrokken ordernummers erbij.
function voegPicksSamen(picks) {
  const map = new Map()
  for (const p of picks) {
    const key = [p.locatieId, p.artikelId, p.omboekenNaarId || '', p.vervangt || ''].join('__')
    const bestaand = map.get(key)
    if (!bestaand) {
      map.set(key, {
        ...p,
        sleutel: key,
        ordernummers: p.ordernummer ? [p.ordernummer] : [],
        regelIds: p.regelId ? [p.regelId] : [],
        verdeling: [verdelingStuk(p)],
      })
      continue
    }
    bestaand.aantal += p.aantal
    voegVerdelingToe(bestaand.verdeling, verdelingStuk(p))
    if (p.ordernummer && !bestaand.ordernummers.includes(p.ordernummer)) {
      bestaand.ordernummers.push(p.ordernummer)
    }
    if (p.regelId && !bestaand.regelIds.includes(p.regelId)) bestaand.regelIds.push(p.regelId)
    bestaand.opLocatie = Math.max(Number(bestaand.opLocatie) || 0, Number(p.opLocatie) || 0)
    bestaand.voorraadOpLocatie = Math.max(
      Number(bestaand.voorraadOpLocatie) || 0,
      Number(p.voorraadOpLocatie) || 0
    )
  }
  return [...map.values()]
}

function verdelingStuk(p) {
  return {
    orderId: p.orderId || '',
    ordernummer: p.ordernummer || '',
    regelId: p.regelId || '',
    regelnummer: p.regelnummer ?? '',
    aantal: Number(p.aantal) || 0,
  }
}

function voegVerdelingToe(lijst, stuk) {
  if (!stuk.aantal) return
  const zelfde = lijst.find((v) => v.regelId && v.regelId === stuk.regelId)
  if (zelfde) zelfde.aantal += stuk.aantal
  else lijst.push({ ...stuk })
}

async function voegVerpakkingToe(picks) {
  const ids = [...new Set(picks.flatMap((p) => [p.artikelId, p.omboekenNaarId].filter(Boolean)))]
  if (!ids.length) return picks
  const docs = await haalOpIn('artikelen', documentId(), ids)
  const perId = Object.fromEntries(docs.map((a) => [a.id, a]))
  return picks.map((p) => {
    const art = perId[p.artikelId] || {}
    return {
      ...p,
      stuksPerDoos: Number(art.stuksPerDoos) > 0 ? Number(art.stuksPerDoos) : 0,
      stuksPerZak: Number(art.stuksPerZak) > 0 ? Number(art.stuksPerZak) : 0,
    }
  })
}

// Verpakking (doos/zak) en het totaal dat er van het artikel openstaat,
// ook als dat over meerdere orders of locaties verdeeld is.
async function verrijkPicklijst(picks, tekorten, { bonEerst = false } = {}) {
  const metVerpakking = await voegVerpakkingToe(picks)
  let stappen = groepeerPickstappen(metVerpakking, tekorten, { bonEerst })
  const zonderVerpakking = stappen.filter((s) => s.artikelId && !s.stuksPerDoos && !s.stuksPerZak)
  if (zonderVerpakking.length) {
    const docs = await haalOpIn(
      'artikelen',
      documentId(),
      zonderVerpakking.map((s) => s.artikelId)
    )
    const perId = Object.fromEntries(docs.map((a) => [a.id, a]))
    stappen = stappen.map((s) => {
      const art = perId[s.artikelId]
      if (!art) return s
      return {
        ...s,
        stuksPerDoos: Number(art.stuksPerDoos) > 0 ? Number(art.stuksPerDoos) : s.stuksPerDoos || 0,
        stuksPerZak: Number(art.stuksPerZak) > 0 ? Number(art.stuksPerZak) : s.stuksPerZak || 0,
      }
    })
  }
  const openPerArtikel = new Map(stappen.map((s) => [s.sleutel, s.totaalOpen]))
  return {
    stappen: stappen.map((s) => ({ ...s, bonEerst })),
    picks: metVerpakking.map((p) => ({
      ...p,
      totaalOpen: openPerArtikel.get(String(p.omboekenNaarId || p.artikelId || p.artikelnummer || '')) ?? p.aantal,
    })),
  }
}

// Stelt de picklijst van een verkooporder samen: per orderregel wat nog
// geleverd moet worden, verdeeld over de locaties waar het artikel ligt
// (grootste voorraad eerst). Gesorteerd op looproute (afstandsmatrix of sorteercode).
export async function maakPicklijst(verkooporderId) {
  const gegevens = await laadVerkooporderVoorAfdruk(verkooporderId)
  const open = gegevens.regels
    .map((r) => ({
      ...r,
      orderId: gegevens.order.id,
      ordernummer: gegevens.order.ordernummer,
      nogTeLeveren: Math.max(0, (Number(r.aantal) || 0) - (Number(r.geleverd) || 0)),
    }))
    .filter((r) => r.nogTeLeveren > 0)

  const bonEerst = bonArtikelenEerst(gegevens.klant)
  const { picks: ruwePicks, tekorten } = await verdeelOverVoorraad(open, { bonEerst })
  const { picks, stappen } = await verrijkPicklijst(ruwePicks, tekorten, { bonEerst })
  return { ...gegevens, picks, stappen, tekorten, openRegels: open.length, bonEerst }
}

function orderIsOpen(order) {
  return order.status !== 'geannuleerd' && order.status !== 'geleverd'
}

// Orders hangen soms alleen met klantnummer aan de order, zonder klantId.
// Dan staan ze wel bij openstaande orders, maar niet op de picklijst.
async function ordersVanKlant(klant) {
  const snaps = []
  if (klant.id && !String(klant.id).startsWith('code:')) {
    snaps.push(getDocs(query(collection(db, 'verkooporders'), where('klantId', '==', klant.id))))
  }
  const code = String(klant.klantcode ?? '').trim()
  if (code) {
    snaps.push(getDocs(query(collection(db, 'verkooporders'), where('klantcode', '==', code))))
  }
  const gevonden = await Promise.all(snaps)
  const map = new Map()
  for (const snap of gevonden) {
    for (const d of snap.docs) map.set(d.id, { id: d.id, ...d.data() })
  }
  return [...map.values()].filter(orderIsOpen)
}

async function klantOphalen(klantId) {
  if (!klantId) return null
  if (String(klantId).startsWith('code:')) {
    const code = String(klantId).slice(5).trim()
    const snap = await getDocs(query(collection(db, 'klanten'), where('klantcode', '==', code), limit(1)))
    if (!snap.empty) return { id: snap.docs[0].id, ...snap.docs[0].data() }
    return { id: klantId, klantcode: code, naam: '' }
  }
  const snap = await getDoc(doc(db, 'klanten', klantId))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

// ---------------------------------------------------------------------------
// Leverdatumfilter (zoals de datumreeks in Axapta): alleen regels picken die
// binnen een periode geleverd moeten worden. De leverdatum is die van de regel,
// anders de gewenste leverdatum van de order. Regels zonder datum gaan altijd
// mee. Datums als 'jjjj-mm-dd', van/tot mogen leeg zijn (= open).
// ---------------------------------------------------------------------------

const DATUM = /^\d{4}-\d{2}-\d{2}$/

// `order` (ids van verkooporders, met komma's) beperkt de klant-picklijst tot
// die orders. In `periode.order` staat dan een string 'id1,id2'.
export function leesPeriode(searchParams) {
  const van = searchParams?.get('van') || ''
  const tot = searchParams?.get('tot') || ''
  const order = orderIds(searchParams?.get('order')).join(',')
  return { van: DATUM.test(van) ? van : '', tot: DATUM.test(tot) ? tot : '', order }
}

function orderIds(waarde) {
  const lijst = Array.isArray(waarde) ? waarde : String(waarde || '').split(',')
  return [...new Set(lijst.map((v) => String(v).trim()).filter((v) => /^[\w-]{1,100}$/.test(v)))]
}

// Querystring voor de picklijst-adressen, bijv. '?tot=2026-12-01' of '?order=abc,def' (of '').
// `order` mag een id, een lijst ids of 'id1,id2' zijn.
export function periodeQuery({ van = '', tot = '', order = '' } = {}) {
  const p = new URLSearchParams()
  const ids = orderIds(order)
  if (ids.length) p.set('order', ids.join(','))
  if (van) p.set('van', van)
  if (tot) p.set('tot', tot)
  const q = p.toString()
  return q ? `?${q}` : ''
}

function datumNl(iso) {
  const [j, m, d] = iso.split('-')
  return `${Number(d)}-${Number(m)}-${j}`
}

// Leesbare omschrijving, bijv. 't/m 1-12-2026' of '1-11-2026 t/m 30-11-2026'.
export function periodeTekst({ van = '', tot = '' } = {}) {
  if (van && tot) return van === tot ? datumNl(van) : `${datumNl(van)} t/m ${datumNl(tot)}`
  if (tot) return `t/m ${datumNl(tot)}`
  if (van) return `vanaf ${datumNl(van)}`
  return ''
}

export function leverdatumVanRegel(regel, order) {
  return String(regel?.leverdatum || order?.gewensteLeverdatum || '').slice(0, 10)
}

function binnenPeriode(datum, { van = '', tot = '' } = {}) {
  if (!DATUM.test(datum)) return true
  if (van && datum < van) return false
  if (tot && datum > tot) return false
  return true
}

// Alle open regels van één klant (over meerdere verkooporders) in één picklijst,
// op looproute. Zelfde artikel+locatie wordt samengevoegd. Met `periode`
// ({ van, tot }) alleen de regels met een leverdatum binnen die periode; met
// `periode.order` ('id1,id2') alleen de regels van die verkooporders.
export async function maakPicklijstPerKlant(klantId, periode = {}) {
  if (!klantId) throw new Error('Geen klant gekozen.')

  const gevondenKlant = await klantOphalen(klantId)
  if (!gevondenKlant) throw new Error('Klant niet gevonden.')

  const openOrdersKlant = await ordersVanKlant(gevondenKlant)
  const gevraagd = orderIds(periode.order)
  const orders = gevraagd.length ? openOrdersKlant.filter((o) => gevraagd.includes(o.id)) : openOrdersKlant
  if (gevraagd.length && orders.length < gevraagd.length) {
    throw new Error(
      gevraagd.length === 1
        ? 'Deze verkooporder staat niet (meer) open of hoort niet bij deze klant.'
        : 'Niet alle gekozen verkooporders staan (nog) open bij deze klant.'
    )
  }
  // Alleen deze orders (gesorteerd op nummer), of null = alle open orders.
  const alleenOrders = gevraagd.length
    ? [...orders].sort((a, b) => String(a.ordernummer).localeCompare(String(b.ordernummer), 'nl', { numeric: true }))
    : null
  const klant = gevondenKlant.naam
    ? gevondenKlant
    : { ...gevondenKlant, naam: orders.find((o) => o.klantNaam)?.klantNaam || '' }

  if (orders.length === 0) {
    return {
      klant,
      alleenOrders,
      orders: [],
      picks: [],
      stappen: [],
      tekorten: [],
      openRegels: 0,
      openOrders: 0,
      buitenPeriode: 0,
    }
  }

  const regels = await haalOpIn(
    'verkooporderregels',
    'verkooporderId',
    orders.map((o) => o.id)
  )
  const orderById = Object.fromEntries(orders.map((o) => [o.id, o]))

  const alleOpen = regels
    .map((r) => {
      const order = orderById[r.verkooporderId]
      return {
        ...r,
        orderId: order?.id || r.verkooporderId,
        ordernummer: order?.ordernummer || '',
        pickLeverdatum: leverdatumVanRegel(r, order),
        nogTeLeveren: Math.max(0, (Number(r.aantal) || 0) - (Number(r.geleverd) || 0)),
      }
    })
    .filter((r) => r.nogTeLeveren > 0 && orderById[r.verkooporderId])
  const open = alleOpen.filter((r) => binnenPeriode(r.pickLeverdatum, periode))

  const bonEerst = bonArtikelenEerst(klant)
  const { picks: ruwePicks, tekorten } = await verdeelOverVoorraad(open, { bonEerst })
  const picks = voegPicksSamen(ruwePicks)

  // Na samenvoegen opnieuw op looproute (volgorde blijft via locatieId).
  const looproute = await laadLooproute()
  const locatieIds = [...new Set(picks.map((p) => p.locatieId))]
  const locatieDocs = await haalOpIn('locaties', documentId(), locatieIds)
  const locatiesById = Object.fromEntries(locatieDocs.map((l) => [l.id, l]))
  let gesorteerd = sorteerPicksOpLooproute(picks, {
    locatiesById,
    afstanden: looproute.afstanden,
    startZone: looproute.startZone,
  })
  if (bonEerst) {
    gesorteerd = [...gesorteerd].sort((a, b) => Number(!a.vervangt) - Number(!b.vervangt))
  }
  const verrijkt = await verrijkPicklijst(gesorteerd, tekorten, { bonEerst })

  return {
    klant,
    alleenOrders,
    bonEerst,
    orders: orders
      .filter((o) => open.some((r) => r.orderId === o.id))
      .sort((a, b) => String(a.ordernummer).localeCompare(String(b.ordernummer), 'nl', { numeric: true })),
    picks: verrijkt.picks,
    stappen: verrijkt.stappen,
    tekorten,
    openRegels: open.length,
    openOrders: orders.filter((o) => open.some((r) => r.orderId === o.id)).length,
    // Open regels die door de datumreeks niet op deze lijst staan.
    buitenPeriode: alleOpen.length - open.length,
    leverdata: [...new Set(open.map((r) => r.pickLeverdatum).filter((d) => DATUM.test(d)))].sort(),
  }
}

function sorteerInpaklijnen(lijnen) {
  return [...lijnen].sort((a, b) => {
    const art = String(a.artikelnummer).localeCompare(String(b.artikelnummer), 'nl', { numeric: true })
    if (art !== 0) return art
    return String(a.ordernummer || '').localeCompare(String(b.ordernummer || ''), 'nl', { numeric: true })
  })
}

function voegLocatieToe(lijn, code) {
  const locatie = String(code || '').trim()
  if (!locatie) return
  if (!Array.isArray(lijn.locatieCodes)) lijn.locatieCodes = []
  if (!lijn.locatieCodes.includes(locatie)) lijn.locatieCodes.push(locatie)
}

function syncOrderVelden(lijn) {
  const ordernummers = [...new Set((lijn.bronnen || []).map((b) => b.ordernummer).filter(Boolean))]
  const orderIds = [...new Set((lijn.bronnen || []).map((b) => b.orderId).filter(Boolean))]
  lijn.ordernummers = ordernummers
  lijn.orderIds = orderIds
  lijn.ordernummer = ordernummers.join(' · ')
  lijn.orderId = orderIds[0] || lijn.orderId || ''
  lijn.regelId = lijn.bronnen?.[0]?.regelId || lijn.regelId || ''
  lijn.regelnummer = lijn.bronnen?.[0]?.regelnummer ?? lijn.regelnummer ?? ''
}

function voegOrderToe(lijn, stuk) {
  const ordernummer = stuk.ordernummer || ''
  const orderId = stuk.orderId || ''
  const regelId = stuk.regelId || ''
  const regelnummer = stuk.regelnummer ?? ''
  const aantal = Number(stuk.aantal) || 0
  if (!Array.isArray(lijn.bronnen)) lijn.bronnen = []
  const bestaand = lijn.bronnen.find((b) =>
    regelId ? b.regelId === regelId : b.orderId === orderId && String(b.regelnummer) === String(regelnummer)
  )
  if (bestaand) bestaand.aantal += aantal
  else lijn.bronnen.push({ orderId, ordernummer, regelId, regelnummer, aantal })
  syncOrderVelden(lijn)
}

// Nieuwe pickrapporten: zelfde artikel van meerdere verkooporders wordt
// één inpakregel. De orders blijven in bronnen/ordernummers bewaard.
function lijnenUitVerdeling(gepickt) {
  const map = new Map()
  for (const regel of gepickt) {
    const gepicktAantal = Number(regel.aantal) || 0
    if (gepicktAantal <= 0) continue
    // Verdeling over orders; ontbreekt die, dan toch één stuk met het gepickte aantal
    // (anders valt het artikel stil uit de inpaklijst).
    const stukken =
      Array.isArray(regel.verdeling) && regel.verdeling.length > 0
        ? regel.verdeling
        : [
            {
              orderId: regel.orderId || '',
              ordernummer: (regel.ordernummers && regel.ordernummers[0]) || regel.ordernummer || '',
              regelId: regel.regelId || '',
              regelnummer: regel.regelnummer ?? '',
              aantal: gepicktAantal,
            },
          ]
    for (const stuk of stukken) {
      const aantal = Number(stuk.aantal) || 0
      if (aantal <= 0) continue
      const artikelnummer = regel.artikelnummer || ''
      const sleutel = `art-${artikelnummer}`
      const bestaand = map.get(sleutel)
      if (bestaand) {
        bestaand.aantal += aantal
        voegLocatieToe(bestaand, regel.locatieCode)
        voegOrderToe(bestaand, { ...stuk, aantal })
        continue
      }
      const lijn = {
        sleutel,
        regelId: stuk.regelId || '',
        regelnummer: stuk.regelnummer ?? '',
        orderId: stuk.orderId || '',
        ordernummer: stuk.ordernummer || '',
        ordernummers: [],
        orderIds: [],
        bronnen: [],
        artikelnummer,
        artikelnaam: regel.artikelnaam || '',
        eenheid: regel.eenheid || '',
        aantal,
        locatieCodes: [],
      }
      voegLocatieToe(lijn, regel.locatieCode)
      voegOrderToe(lijn, { ...stuk, aantal })
      map.set(sleutel, lijn)
    }
  }
  return sorteerInpaklijnen([...map.values()])
}

// Oudere rapporten hebben geen verdeling. Dan het gepickte aantal verdelen
// over de open orderregels, nooit meer dan er gepickt is.
async function lijnenUitOudRapport(klantId, gepickt) {
  const klant = await klantOphalen(klantId)
  const orders = klant ? await ordersVanKlant(klant) : []
  if (orders.length === 0) return []

  const regels = await haalOpIn(
    'verkooporderregels',
    'verkooporderId',
    orders.map((o) => o.id)
  )
  const orderById = Object.fromEntries(orders.map((o) => [o.id, o]))
  const open = regels
    .map((r) => {
      const order = orderById[r.verkooporderId]
      const nog = Math.max(0, (Number(r.aantal) || 0) - (Number(r.geleverd) || 0))
      if (!order || nog <= 0) return null
      return {
        id: r.id,
        regelnummer: r.regelnummer ?? '',
        orderId: order.id,
        ordernummer: order.ordernummer || '',
        artikelnummer: r.artikelnummer || '',
        artikelnaam: r.artikelnaam || r.omschrijving || '',
        eenheid: r.eenheid || '',
        nog,
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(a.ordernummer).localeCompare(String(b.ordernummer), 'nl', { numeric: true }))

  const resterend = new Map()
  for (const regel of gepickt) {
    const nummer = regel.artikelnummer || ''
    if (!nummer) continue
    resterend.set(nummer, (resterend.get(nummer) || 0) + (Number(regel.aantal) || 0))
  }

  const map = new Map()
  for (const regel of open) {
    let gepicktNummer = ''
    if ((resterend.get(regel.artikelnummer) || 0) > 0) gepicktNummer = regel.artikelnummer
    else {
      const vervanger = gepickt.find(
        (p) => p.vervangt === regel.artikelnummer && (resterend.get(p.artikelnummer) || 0) > 0
      )
      if (vervanger) gepicktNummer = vervanger.artikelnummer
    }
    if (!gepicktNummer) continue
    const pak = Math.min(regel.nog, resterend.get(gepicktNummer) || 0)
    if (pak <= 0) continue
    resterend.set(gepicktNummer, (resterend.get(gepicktNummer) || 0) - pak)
    const bron = gepickt.find((p) => p.artikelnummer === gepicktNummer)
    const sleutel = `art-${gepicktNummer}`
    const bestaand = map.get(sleutel)
    if (bestaand) {
      bestaand.aantal += pak
      voegOrderToe(bestaand, {
        orderId: regel.orderId,
        ordernummer: regel.ordernummer,
        regelId: regel.id,
        regelnummer: regel.regelnummer,
        aantal: pak,
      })
      for (const p of gepickt) {
        if (p.artikelnummer !== gepicktNummer) continue
        voegLocatieToe(bestaand, p.locatieCode)
      }
      continue
    }
    const lijn = {
      sleutel,
      regelId: regel.id,
      regelnummer: regel.regelnummer,
      orderId: regel.orderId,
      ordernummer: regel.ordernummer,
      ordernummers: [],
      orderIds: [],
      bronnen: [],
      artikelnummer: gepicktNummer,
      artikelnaam: bron?.artikelnaam || regel.artikelnaam,
      eenheid: regel.eenheid || bron?.eenheid || '',
      aantal: pak,
      locatieCodes: [],
    }
    voegOrderToe(lijn, {
      orderId: regel.orderId,
      ordernummer: regel.ordernummer,
      regelId: regel.id,
      regelnummer: regel.regelnummer,
      aantal: pak,
    })
    for (const p of gepickt) {
      if (p.artikelnummer !== gepicktNummer) continue
      voegLocatieToe(lijn, p.locatieCode)
    }
    map.set(sleutel, lijn)
  }
  return sorteerInpaklijnen([...map.values()])
}

async function vulOntbrekendeOrdernummers(lijnen) {
  const ids = [
    ...new Set(
      lijnen.flatMap((l) => {
        const uitBronnen = (l.bronnen || []).filter((b) => b.orderId && !b.ordernummer).map((b) => b.orderId)
        if (l.orderId && !(l.ordernummers || []).length && !l.ordernummer) uitBronnen.push(l.orderId)
        return uitBronnen
      })
    ),
  ]
  if (ids.length === 0) return lijnen
  const gevonden = {}
  for (let i = 0; i < ids.length; i += 30) {
    const deel = ids.slice(i, i + 30)
    const snaps = await Promise.all(deel.map((id) => getDoc(doc(db, 'verkooporders', id))))
    for (const snap of snaps) {
      if (snap.exists()) gevonden[snap.id] = snap.data().ordernummer || ''
    }
  }
  return lijnen.map((l) => {
    const bronnen = (l.bronnen || []).map((b) =>
      b.ordernummer || !b.orderId ? b : { ...b, ordernummer: gevonden[b.orderId] || b.ordernummer || '' }
    )
    const bijgewerkt = { ...l, bronnen }
    syncOrderVelden(bijgewerkt)
    if (!bijgewerkt.ordernummer && l.orderId) {
      bijgewerkt.ordernummer = gevonden[l.orderId] || l.ordernummer || ''
      if (bijgewerkt.ordernummer) bijgewerkt.ordernummers = [bijgewerkt.ordernummer]
    }
    return bijgewerkt
  })
}

// Alleen wat er gepickt is, per orderregel. Niet-gepickte regels komen er niet op.
export async function maakInpaklijst(klantId) {
  if (!klantId) throw new Error('Geen klant gekozen.')

  const klant = await klantOphalen(klantId)
  if (!klant) throw new Error('Klant niet gevonden.')

  const rapport = await laadPickrapport(klant.id, { klantcode: klant.klantcode })
  const gepickt = (rapport?.regels || []).filter((r) => (Number(r.aantal) || 0) > 0)
  if (gepickt.length === 0) {
    return { klant, orders: [], lijnen: [], zonderPick: true }
  }

  const heeftVerdeling = gepickt.some((r) => Array.isArray(r.verdeling) && r.verdeling.length > 0)
  let lijnen = heeftVerdeling ? lijnenUitVerdeling(gepickt) : await lijnenUitOudRapport(klantId, gepickt)
  lijnen = await vulOntbrekendeOrdernummers(lijnen)

  // Fallback: verdeling zonder ordergegevens → alsnog via open orderregels.
  if (lijnen.length > 0 && lijnen.every((l) => !l.ordernummer)) {
    lijnen = await lijnenUitOudRapport(klantId, gepickt)
  }

  const orders = []
  const gezien = new Set()
  for (const lijn of lijnen) {
    const bronnen =
      Array.isArray(lijn.bronnen) && lijn.bronnen.length > 0
        ? lijn.bronnen
        : [{ orderId: lijn.orderId || '', ordernummer: lijn.ordernummer || '' }]
    for (const bron of bronnen) {
      const key = bron.orderId || bron.ordernummer
      if (!key || gezien.has(key)) continue
      gezien.add(key)
      orders.push({ id: bron.orderId || '', ordernummer: bron.ordernummer || '' })
    }
  }

  // Een pickronde wordt één keer ingepakt. Daarna pas weer na een nieuwe picklijst.
  const inpakrapport = await inpakrapportVoorPick(rapport)
  const alIngepakt = Boolean(
    inpakrapport &&
      (inpakrapport.pickrapportId
        ? inpakrapport.afgerond
        : alleLijnenIngepakt(lijnen, verdelingUitRapport(inpakrapport, lijnen)))
  )

  return {
    klant,
    orders,
    lijnen,
    zonderPick: false,
    gepicktOp: rapport.gepicktOp || '',
    pickrapportId: rapport.id || '',
    pick: pickSleutel(rapport.id, rapport.gepicktOp),
    inpakrapport,
    alIngepakt,
  }
}
