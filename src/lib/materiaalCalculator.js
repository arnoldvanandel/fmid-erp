// Materiaalprijs per stuk uit stafmateriaal: soort, vorm en maat van de staf,
// de lengte van het product plus de toeslag op de lengte (zaagsnede,
// afsteken, vlakken), de prijs per kg of per meter en de toeslag op de prijs.

// Soortelijk gewicht in kg/dm³ (= gram per cm³).
export const MATERIALEN = {
  staal: { label: 'Staal', dichtheid: 7.85 },
  rvs: { label: 'RVS', dichtheid: 7.93 },
  messing: { label: 'Messing', dichtheid: 8.5 },
  aluminium: { label: 'Aluminium', dichtheid: 2.7 },
}

// Oppervlak van de doorsnede in mm². `maat` is de diameter (rond), de
// buitendiameter (buis) of de sleutelwijdte, de maat tussen twee platte zijden
// (zeskant, achtkant, vierkant). Een buis heeft daarnaast een wanddikte.
export const VORMEN = {
  rond: {
    label: 'Rond',
    maatLabel: 'Diameter',
    teken: 'Ø',
    oppervlak: (d) => (Math.PI / 4) * d * d,
  },
  buis: {
    label: 'Buis',
    maatLabel: 'Buitendiameter',
    teken: 'Ø',
    metWanddikte: true,
    // Buitencirkel min de binnencirkel (binnendiameter = D - 2 × wanddikte).
    oppervlak: (d, t) => {
      const binnen = Math.max(d - 2 * t, 0)
      return (Math.PI / 4) * (d * d - binnen * binnen)
    },
  },
  zeskant: {
    label: 'Zeskant',
    maatLabel: 'Sleutelwijdte',
    teken: 'SW',
    oppervlak: (s) => (Math.sqrt(3) / 2) * s * s,
  },
  achtkant: {
    label: 'Achtkant',
    maatLabel: 'Sleutelwijdte',
    teken: 'SW',
    oppervlak: (s) => 2 * (Math.SQRT2 - 1) * s * s,
  },
  vierkant: {
    label: 'Vierkant',
    maatLabel: 'Zijde',
    teken: '□',
    oppervlak: (a) => a * a,
  },
}

export const PRIJS_PER = { kg: 'per kg', meter: 'per meter' }

export const LEEG_MATERIAAL = {
  materiaal: 'staal',
  vorm: 'rond',
  maat: '',
  wanddikte: '',
  lengte: '',
  lengteToeslag: 3,
  prijsPer: 'kg',
  prijs: '',
  prijsToeslag: 0,
}

function getal(waarde) {
  const n = Number(waarde)
  return Number.isFinite(n) ? n : 0
}

// Alleen de bekende velden, als getallen, zoals we ze bij de kostenregel bewaren.
export function schoonMateriaal(m) {
  const bron = { ...LEEG_MATERIAAL, ...(m || {}) }
  return {
    materiaal: MATERIALEN[bron.materiaal] ? bron.materiaal : 'staal',
    vorm: VORMEN[bron.vorm] ? bron.vorm : 'rond',
    maat: getal(bron.maat),
    wanddikte: getal(bron.wanddikte),
    lengte: getal(bron.lengte),
    lengteToeslag: getal(bron.lengteToeslag),
    prijsPer: PRIJS_PER[bron.prijsPer] ? bron.prijsPer : 'kg',
    prijs: getal(bron.prijs),
    prijsToeslag: getal(bron.prijsToeslag),
  }
}

// Alle tussenstappen, zodat de calculator ze kan tonen.
export function berekenMateriaal(invoer) {
  const m = schoonMateriaal(invoer)
  const vorm = VORMEN[m.vorm]
  // Een buis zonder (geldige) wanddikte rekent niet: dan is er geen gewicht.
  const wandOk = !vorm.metWanddikte || (m.wanddikte > 0 && 2 * m.wanddikte < m.maat)
  const oppervlak = m.maat > 0 && wandOk ? vorm.oppervlak(m.maat, m.wanddikte) : 0 // mm²
  const kgPerMeter = (oppervlak * MATERIALEN[m.materiaal].dichtheid) / 1000
  const zaaglengte = m.lengte + m.lengteToeslag // mm per stuk
  const meters = zaaglengte / 1000
  const kgPerStuk = kgPerMeter * meters
  const prijsPerMeter = m.prijsPer === 'meter' ? m.prijs : m.prijs * kgPerMeter
  const kaal = prijsPerMeter * meters
  const perStuk = kaal * (1 + m.prijsToeslag / 100)

  let ontbreekt = ''
  if (!(m.lengte > 0)) ontbreekt = 'Vul de lengte van het product in.'
  else if (!(m.prijs > 0)) ontbreekt = 'Vul de materiaalprijs in.'
  else if (m.prijsPer === 'kg' && !(m.maat > 0))
    ontbreekt = `Vul de ${vorm.maatLabel.toLowerCase()} in om het gewicht te bepalen.`
  else if (m.prijsPer === 'kg' && vorm.metWanddikte && !(m.wanddikte > 0))
    ontbreekt = 'Vul de wanddikte van de buis in om het gewicht te bepalen.'
  else if (vorm.metWanddikte && m.wanddikte > 0 && m.maat > 0 && !wandOk)
    ontbreekt = 'De wanddikte moet kleiner zijn dan de helft van de buitendiameter.'

  return {
    ...m,
    binnendiameter: vorm.metWanddikte && wandOk ? m.maat - 2 * m.wanddikte : 0,
    oppervlak,
    kgPerMeter,
    zaaglengte,
    kgPerStuk,
    prijsPerMeter,
    kaal,
    perStuk,
    ontbreekt,
  }
}

// "RVS rond Ø25 × 183 mm" of "Staal buis Ø30×2 × 183 mm" voor de omschrijving
// van de kostenregel.
export function materiaalOmschrijving(invoer) {
  const m = schoonMateriaal(invoer)
  const vorm = VORMEN[m.vorm]
  const wand = vorm.metWanddikte && m.wanddikte > 0 ? `×${String(m.wanddikte).replace('.', ',')}` : ''
  const maat = m.maat > 0 ? ` ${vorm.teken}${String(m.maat).replace('.', ',')}${wand}` : ''
  const lengte = m.lengte > 0 ? ` × ${String(m.lengte + m.lengteToeslag).replace('.', ',')} mm` : ''
  return `${MATERIALEN[m.materiaal].label} ${vorm.label.toLowerCase()}${maat}${lengte}`
}
