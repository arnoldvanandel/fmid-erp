// Vergelijkt bestellingen uit de verkoopmail met de verkooporders in de ERP
// (die uit Axapta komen) en maakt daar de rapportmail van. Alleen rekenwerk:
// geen Firestore, geen mailbox, dus los te testen.

// Vaste klantkorting in procenten, per klantcode. Axapta geeft de ERP alleen de
// brutoprijs door; deze klanten bestellen tegen hun nettoprijs. Houd gelijk aan
// src/lib/klantKorting.js (orderbevestiging).
const KLANTKORTING = {
  5013: 70, // Bonfix
  5083: 65, // InstallatieBalie
}

const DAG = 24 * 60 * 60 * 1000

function tekst(waarde) {
  return String(waarde ?? '').trim()
}

function getal(waarde) {
  const n = Number(waarde)
  return Number.isFinite(n) ? n : 0
}

// "PO 010153", "010153" en "10153" zijn dezelfde bestelling.
export function normaliseerNummer(waarde) {
  return tekst(waarde).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^PO(?=\d)/, '').replace(/^0+/, '')
}

// Spaties en aanhalingstekens (inch) laten klanten vaak weg.
function normaliseerArtikel(waarde) {
  return tekst(waarde).toUpperCase().replace(/[\s"'”“″]/g, '')
}

// Gelijk, of gelijk op de beginletters na: "2301015012" is bij ons
// "PCC2301015012" en "116 42-42" is "A116 42-42".
function zelfdeArtikel(ons, vanKlant) {
  const a = normaliseerArtikel(ons)
  const b = normaliseerArtikel(vanKlant)
  if (!a || !b) return false
  if (a === b) return true
  return b.length >= 4 && a.endsWith(b) && /^[A-Z]{1,4}$/.test(a.slice(0, -b.length))
}

function datumNl(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(tekst(iso))
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '-'
}

function aantalNl(n) {
  return getal(n).toLocaleString('nl-NL', { maximumFractionDigits: 4 })
}

function prijsNl(n) {
  return `€ ${getal(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
}

function regelNaam(regel) {
  return tekst(regel.artikelnummerLeverancier) || tekst(regel.artikelnummerKlant) || tekst(regel.omschrijving) || 'regel'
}

// Zoekt de verkooporder bij een bestelling: op het bestelnummer van de klant, en
// anders op het ordernummer dat na invoer vóór het onderwerp wordt gezet ("7093 - …").
export function zoekOrder(orders, bestelnummer, onderwerpen = []) {
  const actief = orders.filter((o) => o.status !== 'geannuleerd')
  const nummer = normaliseerNummer(bestelnummer)
  if (nummer) {
    const opReferentie = actief.find((o) => normaliseerNummer(o.referentie) === nummer)
    if (opReferentie) return opReferentie
  }
  for (const onderwerp of onderwerpen) {
    const ordernummer = /^\s*(\d{4,6})\s*-/.exec(tekst(onderwerp))?.[1]
    const opNummer = ordernummer && actief.find((o) => tekst(o.ordernummer) === ordernummer)
    if (opNummer) return opNummer
  }
  return null
}

function heeftPrijs(regel) {
  return regel.prijs !== null && regel.prijs !== undefined
}

function stuksprijs(regel) {
  return getal(regel.prijs) / (getal(regel.prijsPer) || 1)
}

// Korting op één orderregel. LINEPERCENT uit Axapta heeft voorrang; anders de
// vaste klantkorting, behalve op BON-artikelen (die vallen erbuiten).
function regelKorting(orderregel, klantcode) {
  if (orderregel && Object.prototype.hasOwnProperty.call(orderregel, 'korting')) {
    const n = Number(orderregel.korting)
    return Number.isFinite(n) ? n : 0
  }
  if (tekst(orderregel?.artikelnummer).toUpperCase().startsWith('BON')) return 0
  return KLANTKORTING[klantcode] || KLANTKORTING[Number(klantcode)] || 0
}

// Met of zonder klantkorting: niet elk artikel valt onder de korting.
function prijsKlopt(regel, orderregel, korting) {
  if (!heeftPrijs(regel)) return false
  const bruto = getal(orderregel.prijs)
  return [bruto, bruto * (1 - korting / 100)].some((v) => Math.abs(v - stuksprijs(regel)) <= Math.max(0.005, v * 0.005))
}

// Verschillen tussen de regels op de bestelling en die van de verkooporder.
export function vergelijkRegels(regels, orderregels, order) {
  const verschillen = []
  const geleverd = ['geleverd', 'gefactureerd'].includes(order.status)

  // Per artikel van ons alle bijbehorende bestelregels, zodat een bestelling
  // die over twee regels is verdeeld geen vals verschil geeft.
  const perArtikel = new Map()
  // Latere leverdatums, artikelen met dezelfde datums bij elkaar.
  const later = new Map()
  for (const regel of regels) {
    const gevonden =
      orderregels.find(
        (r) =>
          zelfdeArtikel(r.artikelnummer, regel.artikelnummerLeverancier) ||
          zelfdeArtikel(r.artikelnummer, regel.artikelnummerKlant)
      ) ||
      // Dikwandige ringen eindigen bij ons op "+", wat klanten vaak weglaten. Het
      // artikel zonder plus bestaat ook, dus alleen als de prijs erbij past.
      orderregels.find(
        (r) =>
          zelfdeArtikel(tekst(r.artikelnummer).replace(/\+$/, ''), regel.artikelnummerLeverancier) &&
          prijsKlopt(regel, r, regelKorting(r, order.klantcode))
      )
    if (!gevonden) {
      verschillen.push(`${regelNaam(regel)}: ${aantalNl(regel.aantal)} besteld, maar niet gevonden in de order`)
      continue
    }
    const lijst = perArtikel.get(gevonden.artikelnummer) || []
    lijst.push(regel)
    perArtikel.set(gevonden.artikelnummer, lijst)
  }

  for (const [artikelnummer, besteld] of perArtikel) {
    const ingevoerd = orderregels.filter((r) => r.artikelnummer === artikelnummer)
    const som = (lijst) => lijst.reduce((s, r) => s + getal(r.aantal), 0)
    if (Math.abs(som(besteld) - som(ingevoerd)) > 0.001) {
      verschillen.push(`${artikelnummer}: ${aantalNl(som(besteld))} besteld, ${aantalNl(som(ingevoerd))} ingevoerd`)
    }

    for (const regel of besteld) {
      const korting = regelKorting(ingevoerd[0], order.klantcode)
      if (!heeftPrijs(regel) || ingevoerd.some((r) => prijsKlopt(regel, r, regelKorting(r, order.klantcode)))) continue
      verschillen.push(
        `${artikelnummer}: prijs op bestelling ${prijsNl(stuksprijs(regel))}, ` +
          `in de order ${prijsNl(getal(ingevoerd[0].prijs) * (1 - korting / 100))}` +
          (korting ? ` (${prijsNl(ingevoerd[0].prijs)} min ${korting}% korting)` : '')
      )
    }

    const gevraagd = besteld.map((r) => tekst(r.leverdatum)).filter(Boolean).sort()[0]
    const gepland = ingevoerd.map((r) => tekst(r.leverdatum)).filter(Boolean).sort().at(-1)
    if (!geleverd && gevraagd && gepland && gepland > gevraagd) {
      const sleutel = `Gevraagd op ${datumNl(gevraagd)}, gepland op ${datumNl(gepland)}`
      later.set(sleutel, [...(later.get(sleutel) || []), artikelnummer])
    }
  }

  for (const [datums, artikelen] of later) verschillen.push(`${datums}: ${artikelen.join(', ')}`)
  for (const r of orderregels) {
    if (!perArtikel.has(r.artikelnummer)) {
      verschillen.push(`${r.artikelnummer}: staat in de order (${aantalNl(r.aantal)}), maar niet op de bestelling`)
    }
  }
  return verschillen
}

// Voegt mails over dezelfde bestelling samen (bestelling, herinnering,
// doorgestuurde kopie) en zoekt per bestelling de verschillen. `orderregels` is
// een Map van order-id naar de regels van die order.
export function beoordeelMails(mails, orders, orderregels) {
  const groepen = new Map()
  for (const mail of mails) {
    if (mail.status !== 'gelezen' || mail.soort === 'overig') continue
    const sleutel = normaliseerNummer(mail.bestelnummer) || mail.id
    groepen.set(sleutel, [...(groepen.get(sleutel) || []), mail])
  }

  return [...groepen.values()].map((groep) => {
    groep.sort((a, b) => tekst(a.maildatum).localeCompare(tekst(b.maildatum)))
    const metRegels = groep.filter((m) => m.regels?.length)
    // De laatste volledige opgave telt; een herinnering alleen als er niets anders is.
    const bron = metRegels.filter((m) => m.soort !== 'herinnering').at(-1) || metRegels.at(-1) || groep.at(-1)
    const order = zoekOrder(orders, bron.bestelnummer, groep.map((m) => m.onderwerp))

    // Een vraag over een eerdere bestelling, zonder de orderregels erbij.
    const alleenVraag = !bron.regels?.length && groep.every((m) => m.soort === 'herinnering')

    const verschillen = []
    if (!order && !alleenVraag) {
      const leverdatum = (bron.regels || []).map((r) => tekst(r.leverdatum)).filter(Boolean).sort()[0]
      verschillen.push(
        `Nog niet ingevoerd in Axapta${leverdatum ? `, gevraagde leverdatum ${datumNl(leverdatum)}` : ''}`
      )
    }
    const dubbel = orders.filter(
      (o) =>
        order &&
        o.status !== 'geannuleerd' &&
        o.klantcode === order.klantcode &&
        normaliseerNummer(o.referentie) &&
        normaliseerNummer(o.referentie) === normaliseerNummer(order.referentie)
    )
    if (dubbel.length > 1 && !alleenVraag) {
      verschillen.push(`Mogelijk dubbel ingevoerd: orders ${dubbel.map((o) => o.ordernummer).join(', ')}`)
    }
    if (!bron.regels?.length && !alleenVraag) verschillen.push('Er zijn geen orderregels gelezen; controleer deze bestelling zelf')
    else if (order && !alleenVraag) verschillen.push(...vergelijkRegels(bron.regels, orderregels.get(order.id) || [], order))
    for (const mail of groep) {
      if (mail.soort === 'wijziging') verschillen.push(`Klant wijzigt de bestelling: ${mail.samenvatting}`)
      if (mail.soort === 'herinnering') verschillen.push(`Klant vraagt om reactie: ${mail.samenvatting}`)
    }
    for (const twijfel of bron.twijfels || []) verschillen.push(`Let op: ${twijfel}`)

    return {
      mailIds: groep.map((m) => m.id),
      klantNaam: order?.klantNaam || bron.klantNaam || bron.van || '',
      bestelnummer: bron.bestelnummer || '',
      ordernummer: order?.ordernummer || '',
      maildatum: groep[0].maildatum || '',
      ingevoerd: Boolean(order) || alleenVraag,
      verschillen,
      afgehandeld: groep.every((m) => m.afgehandeld),
    }
  })
}

function escapeHtml(waarde) {
  return tekst(waarde).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Rapportmail. `uitkomsten` komt uit beoordeelMails, `mislukt` zijn mails die
// niet gelezen konden worden: { van, onderwerp, fout }.
export function maakRapport({ uitkomsten, mislukt = [], nieuweMails, sinds, appUrl }) {
  const open = uitkomsten
    .filter((u) => !u.afgehandeld && u.verschillen.length)
    .sort((a, b) => Number(a.ingevoerd) - Number(b.ingevoerd) || b.maildatum.localeCompare(a.maildatum))
  const inleiding =
    `${nieuweMails} nieuwe mail${nieuweMails === 1 ? '' : 's'} gelezen, ` +
    `${uitkomsten.length} bestelling${uitkomsten.length === 1 ? '' : 'en'} sinds ${datumNl(sinds)} vergeleken met Axapta.`
  const kop = (u) =>
    [
      u.klantNaam || 'Onbekende klant',
      u.bestelnummer && `bestelling ${u.bestelnummer}`,
      u.ordernummer && `order ${u.ordernummer}`,
      `mail van ${datumNl(u.maildatum)}`,
    ]
      .filter(Boolean)
      .join(' · ')

  const blokken = open.map((u) => ({ kop: kop(u), punten: u.verschillen }))
  if (mislukt.length) {
    blokken.push({
      kop: 'Niet gelezen, bekijk deze mails zelf',
      punten: mislukt.map((m) => `${m.van}: ${m.onderwerp} (${m.fout})`),
    })
  }
  const aantal = open.length + mislukt.length
  const afsluiting = `Klaar met een bestelling? Zet hem op Afgehandeld in FMID ERP: ${appUrl}`
  const geen = 'Er zijn geen verschillen gevonden.'

  return {
    aantal,
    subject: aantal
      ? `Verkoopmail: ${aantal} bestelling${aantal === 1 ? '' : 'en'} om na te kijken`
      : 'Verkoopmail: geen verschillen',
    text: [
      inleiding,
      ...(blokken.length ? blokken.map((b) => [b.kop, ...b.punten.map((p) => `- ${p}`)].join('\n')) : [geen]),
      ...(open.length ? [afsluiting] : []),
    ].join('\n\n'),
    html:
      '<div style="font-family:Aptos,Calibri,Arial,sans-serif;font-size:12pt">' +
      `<p>${escapeHtml(inleiding)}</p>` +
      (blokken.length
        ? blokken
            .map(
              (b) =>
                `<p style="margin-bottom:4px"><strong>${escapeHtml(b.kop)}</strong></p>` +
                `<ul style="margin-top:0">${b.punten.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`
            )
            .join('')
        : `<p>${geen}</p>`) +
      (open.length
        ? `<p>Klaar met een bestelling? Zet hem op Afgehandeld in <a href="${escapeHtml(appUrl)}">FMID ERP</a>.</p>`
        : '') +
      '</div>',
  }
}

export function dagenTerug(dagen, nu = new Date()) {
  return new Date(nu.getTime() - dagen * DAG).toISOString().slice(0, 10)
}
