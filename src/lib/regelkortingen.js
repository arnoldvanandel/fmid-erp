import { collection, documentId, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'

// Handelsovereenkomsten: regelkorting verkoop, zoals in Axapta (PRICEDISCTABLE,
// relatie "Regelkorting verkoop"). Een afspraak geldt voor
//   rekeningcode  tabel (één klant) | groep (klant-kortingsgroep) | alle klanten
//   artikelcode   tabel (één artikel) | groep (artikel-kortingsgroep) | alle artikelen
// met een percentage (en eventueel een tweede percentage), vanaf een aantal en
// binnen een periode. Afspraken uit Axapta hebben bron 'axapta' en worden door
// de sync bijgewerkt (koppeling/axapta_sync.py); eigen afspraken bron 'fmid'.
//
//   regelkortingen/{id}   { rekeningcode, rekening, artikelcode, artikel, valuta,
//                           vanafAantal, vanaf, tot, percentage1, percentage2,
//                           volgendeZoeken, bron }
//   klanten.regelkortingGroep, artikelen.regelkortingGroep

export const CODES = { tabel: 'Tabel', groep: 'Groep', alle: 'Alle' }

function tekst(waarde) {
  return String(waarde ?? '').trim()
}

function zelfde(a, b) {
  return tekst(a).toUpperCase() === tekst(b).toUpperCase()
}

export function prijsNaKorting(prijs, kortingPct) {
  const p = Number(prijs) || 0
  const k = Number(kortingPct) || 0
  if (!k) return p
  return Math.round(p * (1 - k / 100) * 10000) / 10000
}

export function regelBedrag(aantal, prijs, kortingPct) {
  return Math.round((Number(aantal) || 0) * prijsNaKorting(prijs, kortingPct) * 100) / 100
}

function geldig(k, datum, valuta, aantal) {
  if (k.valuta && valuta && !zelfde(k.valuta, valuta)) return false
  if (k.vanaf && datum && datum < k.vanaf) return false
  if (k.tot && datum && datum > k.tot) return false
  return (Number(k.vanafAantal) || 0) <= (Number(aantal) || 0)
}

function rekeningPast(k, code, klant) {
  if (k.rekeningcode !== code) return false
  if (code === 'alle') return true
  if (code === 'tabel') return zelfde(k.rekening, klant?.klantcode)
  return Boolean(tekst(klant?.regelkortingGroep)) && zelfde(k.rekening, klant.regelkortingGroep)
}

function artikelPast(k, code, artikel) {
  if (k.artikelcode !== code) return false
  if (code === 'alle') return true
  if (code === 'tabel') return zelfde(k.artikel, artikel?.artikelnummer)
  return Boolean(tekst(artikel?.regelkortingGroep)) && zelfde(k.artikel, artikel.regelkortingGroep)
}

// Zoekt de regelkorting zoals Axapta: eerst het artikel zelf, dan de
// artikelgroep, dan alle artikelen; per stap eerst de klant, dan de
// klantgroep, dan alle klanten. Per combinatie telt de afspraak met het
// hoogste "vanaf aantal". Staat "volgende zoeken" uit, dan stopt het zoeken;
// anders worden de percentages van volgende afspraken opgeteld.
// Geeft { percentage, afspraken }.
export function zoekRegelkorting(kortingen, { klant, artikel, aantal, datum = '', valuta = '' }) {
  let p1 = 0
  let p2 = 0
  const afspraken = []
  for (const artikelcode of ['tabel', 'groep', 'alle']) {
    for (const rekeningcode of ['tabel', 'groep', 'alle']) {
      const k = kortingen
        .filter(
          (x) =>
            artikelPast(x, artikelcode, artikel) &&
            rekeningPast(x, rekeningcode, klant) &&
            geldig(x, datum, valuta, aantal)
        )
        .sort((a, b) => (Number(b.vanafAantal) || 0) - (Number(a.vanafAantal) || 0))[0]
      if (!k) continue
      p1 += Number(k.percentage1) || 0
      p2 += Number(k.percentage2) || 0
      afspraken.push(k)
      if (!k.volgendeZoeken) {
        return { percentage: samen(p1, p2), afspraken }
      }
    }
  }
  return { percentage: samen(p1, p2), afspraken }
}

function samen(p1, p2) {
  const pct = 100 * (1 - (1 - p1 / 100) * (1 - p2 / 100))
  return Math.round(pct * 100) / 100
}

export async function laadRegelkortingen() {
  const snap = await getDocs(collection(db, 'regelkortingen'))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

async function laadArtikelen(ids) {
  const uniek = [...new Set(ids.filter(Boolean))]
  const artikelen = {}
  for (let i = 0; i < uniek.length; i += 30) {
    const snap = await getDocs(query(collection(db, 'artikelen'), where(documentId(), 'in', uniek.slice(i, i + 30))))
    for (const d of snap.docs) artikelen[d.id] = { id: d.id, ...d.data() }
  }
  return artikelen
}

// Vult bij elke regel zonder eigen `korting` (bijv. nog niet uit Axapta
// gesynchroniseerd) de korting uit de handelsovereenkomsten in.
export async function vulRegelkortingen({ order, klant, regels }) {
  const zonder = regels.filter((r) => typeof r.korting !== 'number')
  if (zonder.length === 0) return regels
  let kortingen, artikelen
  try {
    ;[kortingen, artikelen] = await Promise.all([
      laadRegelkortingen(),
      laadArtikelen(zonder.map((r) => r.artikelId)),
    ])
  } catch {
    // Magazijn mag de handelsovereenkomsten niet lezen; de picklijst heeft ze niet nodig.
    return regels
  }
  const klantGegevens = klant || { klantcode: order?.klantcode }
  return regels.map((r) => {
    if (typeof r.korting === 'number') return r
    const artikel = artikelen[r.artikelId] || { artikelnummer: r.artikelnummer }
    const { percentage } = zoekRegelkorting(kortingen, {
      klant: klantGegevens,
      artikel,
      aantal: r.aantal,
      datum: order?.orderdatum || '',
      valuta: order?.valuta || '',
    })
    return { ...r, korting: percentage }
  })
}
