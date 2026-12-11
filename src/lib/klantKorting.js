// Vaste klantkorting in procenten, per klantcode. Axapta geeft de ERP de
// brutoprijs (SALESPRICE) en per regel het kortingspercentage (LINEPERCENT).
// Op de orderbevestiging: brutoprijs, kolom %, totaal ná korting — zoals Axapta.
// Houd de vaste percentages gelijk aan functions/verkoopmailVergelijk.js.
const KLANTKORTING = {
  5013: 70, // Bonfix
  5083: 65, // InstallatieBalie
}

export function klantKorting(klantcode) {
  const code = String(klantcode ?? '').trim()
  return KLANTKORTING[code] || KLANTKORTING[Number(code)] || 0
}

// Korting op één orderregel. Heeft de sync LINEPERCENT gezet (ook 0%), dan die
// gebruiken. Anders: vaste klantkorting, behalve BON-artikelen (die vallen
// erbuiten, zie Axapta-bevestiging Bonfix).
export function regelKorting(regel, klantcode) {
  if (regel && Object.prototype.hasOwnProperty.call(regel, 'korting')) {
    const n = Number(regel.korting)
    return Number.isFinite(n) ? n : 0
  }
  const artikel = String(regel?.artikelnummer ?? '')
    .trim()
    .toUpperCase()
  if (artikel.startsWith('BON')) return 0
  return klantKorting(klantcode)
}

export function prijsNaKorting(prijs, kortingPct) {
  const p = Number(prijs) || 0
  const k = Number(kortingPct) || 0
  if (!k) return p
  return Math.round(p * (1 - k / 100) * 10000) / 10000
}

export function regelBedrag(aantal, prijs, kortingPct) {
  const bedrag = (Number(aantal) || 0) * prijsNaKorting(prijs, kortingPct)
  return Math.round(bedrag * 100) / 100
}
