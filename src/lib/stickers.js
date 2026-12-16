// Stickers bestellen bij Bonfix.
//
// BON-artikelen (bijv. "BON105 15-15") worden bij een toeleverancier zoals
// Avres gemaakt en verpakt. Voor elke order daar moeten bij Bonfix stickers
// besteld worden, die Bonfix rechtstreeks naar die toeleverancier stuurt.
// Bonfix kent de artikelen onder een eigen nummer (Bonfix-nummer, bijv. 53505)
// en een eigen code ("A105 15-15"); die code volgt uit ons artikelnummer.
//
// Aanvragen mag maar één keer per week. Daarom gaan meerdere inkooporders samen
// in één mail (zie pages/inkooporders/StickersAanvragen.jsx), met per
// toeleverancier een eigen blok: stickers + afleveradres.
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore'
import { db } from '../firebase'
import { haalArtikelenOp } from './artikelZoeken'
import { MAIL_FONT, standaardHandtekening, tekstNaarHtml } from './inkooporderMail'
import { laadInkooporderVoorAfdruk } from './inkooporders'

export const BONFIX = { naam: 'Mike', email: 'Westerop@bonfix.nl' }

export function isBonArtikel(artikelnummer) {
  return /^BON/i.test(String(artikelnummer || '').trim())
}

// "BON105 15-15" -> "A105 15-15"
export function bonfixCode(artikelnummer) {
  return 'A' + String(artikelnummer).trim().slice(3)
}

// Een paar stickers extra voor misdrukken: +20, naar boven afgerond op 10.
export function aantalStickers(aantal) {
  return Math.ceil(((Number(aantal) || 0) + 20) / 10) * 10
}

// Wacht deze order nog op een stickeraanvraag? Alleen orders die echt besteld
// zijn en nog niet (helemaal) binnen; concepten tellen pas mee na het bestellen.
export function wachtOpStickers(order) {
  return (order.status === 'besteld' || order.status === 'deels ontvangen') && !order.stickersBesteldOp
}

// Stickerregels voor de BON-artikelen van een of meer inkooporders, met het
// Bonfix-nummer uit het artikel. Hetzelfde artikel op meerdere orders wordt één
// regel: de aantallen opgeteld, en maar één keer extra voor misdrukken.
async function stickerRegels(orderregels) {
  const bon = orderregels.filter((r) => isBonArtikel(r.artikelnummer))
  const artikelen = await haalArtikelenOp(bon.map((r) => r.artikelId))
  const perArtikel = new Map()
  for (const r of bon) {
    const eenheid = r.eenheid || 'Stuks'
    const sleutel = `${r.artikelnummer}|${eenheid}`
    const regel = perArtikel.get(sleutel) || {
      artikelnummer: r.artikelnummer,
      bonfixNummer: artikelen[r.artikelId]?.bonfixNummer || '',
      bonfixCode: bonfixCode(r.artikelnummer),
      besteld: 0,
      eenheid,
    }
    regel.besteld += Number(r.aantal) || 0
    perArtikel.set(sleutel, regel)
  }
  return [...perArtikel.values()].map((r) => ({ ...r, aantal: aantalStickers(r.besteld) }))
}

// Haalt de gekozen inkooporders op en maakt per toeleverancier één blok voor de
// aanvraag: { sleutel, leverancier, naam, orders, regels, zakjes, afleveradres }.
export async function laadStickerBlokken(inkooporderIds) {
  const geladen = await Promise.all(inkooporderIds.map((id) => laadInkooporderVoorAfdruk(id)))
  const groepen = new Map()
  for (const g of geladen) {
    const sleutel = g.order.leverancierId || g.order.id
    if (!groepen.has(sleutel)) groepen.set(sleutel, [])
    groepen.get(sleutel).push(g)
  }
  return Promise.all(
    [...groepen].map(async ([sleutel, lijst]) => {
      const { leverancier, order } = lijst[0]
      return {
        sleutel,
        leverancier,
        naam: leverancier?.naam || order.leverancierNaam || 'de toeleverancier',
        orders: lijst.map((g) => g.order),
        regels: await stickerRegels(lijst.flatMap((g) => g.regels)),
        zakjes: false,
        afleveradres: standaardAfleveradres(leverancier),
      }
    })
  )
}

function escapeHtml(tekst) {
  return String(tekst).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Afleveradres van de stickers: de toeleverancier (de leverancier van de
// inkooporder). Het laatst gebruikte adres staat bij de leverancier in
// `stickerAfleveradres`, want het adres in de stamgegevens is soms een postbus.
function standaardAfleveradres(leverancier) {
  if (leverancier?.stickerAfleveradres) return leverancier.stickerAfleveradres
  return [
    leverancier?.naam,
    leverancier?.straat,
    [leverancier?.postcode, leverancier?.plaats].filter(Boolean).join(' '),
    leverancier?.contactpersoon ? `T.a.v. ${leverancier.contactpersoon}.` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

const KOLOMMEN = ['Bonfix nummer', 'Artikelnummer', 'Hoeveelheid', 'Eenheid']

function tabelHtml(regels) {
  const cel = 'border:1px solid #999;padding:3px 10px'
  return (
    `<table style="border-collapse:collapse;${MAIL_FONT}">` +
    `<tr>${KOLOMMEN.map((k) => `<th style="${cel};text-align:left;background:#eceefa">${k}</th>`).join('')}</tr>` +
    regels
      .map(
        (r) =>
          `<tr><td style="${cel}">${escapeHtml(r.bonfixNummer)}</td><td style="${cel}">${escapeHtml(r.bonfixCode)}</td>` +
          `<td style="${cel};text-align:right">${escapeHtml(r.aantal)}</td><td style="${cel}">${escapeHtml(r.eenheid)}</td></tr>`
      )
      .join('') +
    '</table>'
  )
}

function tabelTekst(regels) {
  return [KOLOMMEN.join('\t'), ...regels.map((r) => [r.bonfixNummer, r.bonfixCode, r.aantal, r.eenheid].join('\t'))].join('\n')
}

// Eén mail met per toeleverancier een vraag, tabel en afleveradres.
export function maakStickerBericht({ blokken, gebruiker, handtekening }) {
  const aanhef = `Dag ${BONFIX.naam},`
  const groet = handtekening?.trim() || standaardHandtekening(gebruiker)
  const delen = blokken.map(({ naam, regels, zakjes, afleveradres }, i) => {
    const vraag = `${i === 0 ? 'Zouden' : 'En zouden'} jullie de volgende stickers${zakjes ? ' en een doos zakjes' : ''} naar ${naam} kunnen sturen?`
    const slot = [`Deze items staan al bij ${naam.replace(/\.$/, '')}.`, '', 'Het adres is:', afleveradres.trim()].join('\n')
    return {
      text: `${vraag}\n\n${tabelTekst(regels)}\n\n${slot}`,
      html: `${tekstNaarHtml(vraag)}<br><br>${tabelHtml(regels)}<br>${tekstNaarHtml(slot)}`,
    }
  })
  return {
    subject: 'Stickers',
    text: [aanhef, ...delen.map((d) => d.text), groet].join('\n\n'),
    html:
      `<div style="${MAIL_FONT};color:#000">` +
      [tekstNaarHtml(aanhef), ...delen.map((d) => d.html), tekstNaarHtml(groet)].join('<br><br>') +
      '</div>',
  }
}

// Zet één mail klaar voor de Cloud Function verstuurMail en legt op alle
// inkooporders vast dat de stickers besteld zijn. Alles in één batch, zodat er
// nooit een mail uitgaat terwijl een order nog als openstaand blijft staan.
export async function mailStickers({ blokken, ontvangers, gebruiker, gebruikerEmail, handtekening }) {
  const aan = [...new Set(ontvangers.map((e) => e.trim()).filter(Boolean))]
  const cc = gebruikerEmail && !aan.includes(gebruikerEmail) ? [gebruikerEmail] : []
  const orderIds = blokken.flatMap((b) => b.orders.map((o) => o.id))

  const batch = writeBatch(db)
  const mailRef = doc(collection(db, 'mail'))
  batch.set(mailRef, {
    to: aan,
    cc,
    message: maakStickerBericht({ blokken, gebruiker, handtekening }),
    inkooporderIds: orderIds,
    soort: 'stickers',
    verzondenDoor: gebruiker || '',
    datum: serverTimestamp(),
  })
  for (const id of orderIds) {
    batch.update(doc(db, 'inkooporders', id), {
      stickersBesteldOp: serverTimestamp(),
      stickersBesteldDoor: gebruiker || '',
      stickersBesteldNaar: aan,
      stickersBesteldCc: cc,
      stickersMailId: mailRef.id,
    })
  }
  for (const { leverancier, afleveradres } of blokken) {
    if (leverancier?.id && afleveradres.trim() !== (leverancier.stickerAfleveradres || '')) {
      batch.update(doc(db, 'leveranciers', leverancier.id), { stickerAfleveradres: afleveradres.trim() })
    }
  }
  await batch.commit()
}
