import { bonArtikelenEerst, haalOpIn, vervangendeNummers } from './picklijst'

// Voorraadcontrole vóór de orderbevestiging. Per open orderregel: is er genoeg
// van de eerste keus om de levertijd te halen, en zo niet, hoeveel kan het
// alternatief aanvullen? Zelfde volgorde als de picklijst: bij Bonfix eerst het
// BON-artikel en de A-artikelen (ANBO) als alternatief, bij andere klanten
// andersom. Kijkt naar de fysieke voorraad op alle locaties, niet naar wat al
// voor andere orders is gereserveerd.

// BON105 15-15 -> A105 15-15 (en A108a voor BON108A).
function ankerNummers(artikelnummer) {
  const m = /^BON(.+)$/i.exec(String(artikelnummer || '').trim())
  if (!m) return []
  const [eerste, ...overig] = m[1].split(' ')
  return [...new Set([`A${m[1]}`, `A${[eerste.toLowerCase(), ...overig].join(' ')}`])]
}

function isBon(artikelnummer) {
  return /^BON/i.test(String(artikelnummer || '').trim())
}

export async function controleerVoorraad({ order, klant, regels }) {
  const bonEerst = bonArtikelenEerst(klant || { naam: order?.klantNaam })
  const open = regels
    .map((r) => ({ ...r, nodig: Math.max(0, (Number(r.aantal) || 0) - (Number(r.geleverd) || 0)) }))
    .filter((r) => r.nodig > 0)

  const kandidaten = open.flatMap((r) => [
    r.artikelnummer,
    ...vervangendeNummers(r.artikelnummer),
    ...ankerNummers(r.artikelnummer),
  ])
  const artikelen = (await haalOpIn('artikelen', 'artikelnummer', kandidaten)).filter((a) => !a.geblokkeerd)
  const opNummer = (nummers) => artikelen.find((a) => nummers.includes(a.artikelnummer))

  const paren = open.map((r) => {
    const eigen = (r.artikelId && artikelen.find((a) => a.id === r.artikelId)) || opNummer([r.artikelnummer])
    const ander = opNummer(isBon(r.artikelnummer) ? ankerNummers(r.artikelnummer) : vervangendeNummers(r.artikelnummer))
    const bon = isBon(r.artikelnummer) ? eigen : ander
    const a = isBon(r.artikelnummer) ? ander : eigen
    const [eerste, alternatief] = bonEerst ? [bon, a] : [a, bon]
    return { regel: r, eerste: eerste || null, alternatief: alternatief || null }
  })

  const ids = paren.flatMap((p) => [p.eerste?.id, p.alternatief?.id]).filter(Boolean)
  const standen = await haalOpIn('voorraadstanden', 'artikelId', ids)
  const voorraad = {}
  for (const s of standen) {
    const n = Number(s.aantal) || 0
    if (n > 0) voorraad[s.artikelId] = (voorraad[s.artikelId] || 0) + n
  }
  // Wat nog vrij is, zodat twee regels met hetzelfde artikel niet dezelfde voorraad tellen.
  // De vroegste levertijd krijgt de voorraad het eerst.
  const vrij = { ...voorraad }
  const leverdatum = (r) => r.leverdatum || order?.gewensteLeverdatum || ''
  const opVolgorde = [...paren].sort(
    (a, b) =>
      (leverdatum(a.regel) || '9999').localeCompare(leverdatum(b.regel) || '9999') ||
      (Number(a.regel.regelnummer) || 0) - (Number(b.regel.regelnummer) || 0)
  )

  const perRegel = new Map()
  for (const { regel, eerste, alternatief } of opVolgorde) {
    const uitEerste = eerste ? Math.min(regel.nodig, vrij[eerste.id] || 0) : 0
    if (eerste) vrij[eerste.id] = (vrij[eerste.id] || 0) - uitEerste
    const rest = regel.nodig - uitEerste
    const uitAlternatief = alternatief && rest > 0 ? Math.min(rest, vrij[alternatief.id] || 0) : 0
    if (alternatief) vrij[alternatief.id] = (vrij[alternatief.id] || 0) - uitAlternatief
    const tekort = rest - uitAlternatief
    // Levertijd al bewust verschoven of afgesplitst: een tekort is dan gepland.
    const aangepast = Boolean(regel.levertijdAangepast || regel.gesplitstVan)
    const status = rest <= 0 ? 'ok' : tekort <= 0 ? 'alternatief' : aangepast ? 'later' : 'tekort'
    perRegel.set(regel.id, {
      regelId: regel.id,
      artikelnummer: regel.artikelnummer,
      artikelnaam: regel.artikelnaam,
      eenheid: regel.eenheid,
      leverdatum: leverdatum(regel),
      nodig: regel.nodig,
      eerste: eerste && { artikelnummer: eerste.artikelnummer, voorraad: voorraad[eerste.id] || 0, gebruikt: uitEerste },
      alternatief: alternatief && {
        artikelnummer: alternatief.artikelnummer,
        voorraad: voorraad[alternatief.id] || 0,
        gebruikt: uitAlternatief,
      },
      tekort,
      status,
    })
  }
  const uitkomst = paren.map((p) => perRegel.get(p.regel.id))

  return {
    bonEerst,
    regels: uitkomst,
    allesOk: uitkomst.every((u) => u.status === 'ok' || u.status === 'later'),
    aantalAlternatief: uitkomst.filter((u) => u.status === 'alternatief').length,
    aantalTekort: uitkomst.filter((u) => u.status === 'tekort').length,
    aantalLater: uitkomst.filter((u) => u.status === 'later').length,
  }
}
