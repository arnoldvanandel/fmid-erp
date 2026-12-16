import { LEVERINGSVOORWAARDEN } from '../../lib/stamgegevens'

// Onderdelen die alle documenten delen (inkooporder, orderbevestiging, pakbon,
// factuur). Opmaak: .doc-* in afdruk.css.

// Eenheden en ons land in de taal van de leverancier of klant.
const EENHEDEN = {
  de: { stuks: 'Stk.', meter: 'm', kg: 'kg', set: 'Satz' },
  en: { stuks: 'pcs', meter: 'm', kg: 'kg', set: 'set' },
}
export const NEDERLAND = { nl: 'Nederland', de: 'Niederlande', en: 'the Netherlands' }

// Landnamen staan bij klanten en leveranciers in het Nederlands; in het adres
// op een Duits of Engels document vertalen we de bekende landen.
const LANDEN = {
  duitsland: { de: 'Deutschland', en: 'Germany' },
  belgië: { de: 'Belgien', en: 'Belgium' },
  frankrijk: { de: 'Frankreich', en: 'France' },
  spanje: { de: 'Spanien', en: 'Spain' },
  italië: { de: 'Italien', en: 'Italy' },
  oostenrijk: { de: 'Österreich', en: 'Austria' },
  zwitserland: { de: 'Schweiz', en: 'Switzerland' },
  polen: { de: 'Polen', en: 'Poland' },
  tsjechië: { de: 'Tschechien', en: 'Czech Republic' },
  zweden: { de: 'Schweden', en: 'Sweden' },
  noorwegen: { de: 'Norwegen', en: 'Norway' },
  denemarken: { de: 'Dänemark', en: 'Denmark' },
  roemenië: { de: 'Rumänien', en: 'Romania' },
  'verenigd koninkrijk': { de: 'Vereinigtes Königreich', en: 'United Kingdom' },
}

export function landNaam(land, taal) {
  return LANDEN[String(land || '').trim().toLowerCase()]?.[taal] || land
}

// Land onder het adres, behalve bij Nederland.
export function landRegel(land, taal) {
  if (!land || /^(nederland|the netherlands)$/i.test(land)) return ''
  return landNaam(land, taal).toUpperCase()
}

// "Switzerland" of "Deutschland" -> de sleutel in LANDEN; onbekend -> ''.
function bekendLand(tekst) {
  const zoek = String(tekst || '').trim().toLowerCase()
  if (['nederland', 'the netherlands', 'netherlands', 'niederlande'].includes(zoek)) return 'nederland'
  return (
    Object.keys(LANDEN).find((nl) => nl === zoek || Object.values(LANDEN[nl]).some((n) => n.toLowerCase() === zoek)) || ''
  )
}

// Het adres onder de naam, regel voor regel: straat, postcode en plaats, land.
// Bij orders uit Axapta staat het hele adres als blok met regeleinden in
// `straat`, soms met de postcode ook nog apart; dat blok wordt hier gesplitst.
export function adresRegels(adres, taal) {
  if (!adres) return []
  const regels = String(adres.straat || '')
    .split(/[\r\n]+/)
    .map((r) => r.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
  let land = String(adres.land || '').trim()
  if (regels.length > 1 && bekendLand(regels[regels.length - 1])) land = regels.pop()

  const plaatsregel = [adres.postcode, adres.plaats].map((v) => String(v || '').trim()).filter(Boolean).join(' ')
  const kaal = (v) => v.replace(/\s/g, '').toLowerCase()
  if (plaatsregel && !regels.some((r) => kaal(r).includes(kaal(plaatsregel)))) regels.push(plaatsregel)

  const metPlaats = regels.map((r, i) => {
    const m = i > 0 && /^((?:[A-Z]{1,2}-)?\d{4,5}(?:\s?[A-Z]{2})?)\s+(\D+)$/.exec(r)
    return m ? `${m[1]} ${m[2].toUpperCase()}` : r
  })
  if (!land && metPlaats.some((r) => /^\d{4}\s?[A-Z]{2}\s/.test(r))) land = 'Nederland'
  const sleutel = bekendLand(land)
  const landTekst = sleutel === 'nederland' ? NEDERLAND[taal] || NEDERLAND.nl : landNaam(sleutel || land, taal)
  return [...metPlaats, landTekst ? landTekst.toUpperCase() : ''].filter(Boolean)
}

const LANDCODES = {
  nederland: 'NL', duitsland: 'DE', belgië: 'BE', frankrijk: 'FR', spanje: 'ES', italië: 'IT', oostenrijk: 'AT',
  zwitserland: 'CH', polen: 'PL', tsjechië: 'CZ', zweden: 'SE', noorwegen: 'NO', denemarken: 'DK', roemenië: 'RO',
  'verenigd koninkrijk': 'GB',
}

// Hetzelfde adres in losse velden, voor het XML-bestand bij de factuur.
// `landcode` is leeg als het land onbekend is.
export function adresDelen(adres) {
  const regels = adresRegels(adres, 'nl')
  const laatste = regels[regels.length - 1]
  let landcode = LANDCODES[bekendLand(laatste)] || ''
  if (landcode || (adres?.land && laatste === String(adres.land).trim().toUpperCase())) regels.pop()
  if (!landcode && /^[A-Z]{2}$/i.test(String(adres?.land || '').trim())) landcode = adres.land.trim().toUpperCase()

  let postcode = String(adres?.postcode || '').trim()
  let plaats = String(adres?.plaats || '').trim()
  const i = regels.findIndex((r, n) => n > 0 && /^(?:[A-Z]{1,2}-)?\d{4,5}(?:\s?[A-Z]{2})?\s+\D+$/.test(r))
  if (i > 0) {
    const m = /^((?:[A-Z]{1,2}-)?\d{4,5}(?:\s?[A-Z]{2})?)\s+(\D+)$/.exec(regels[i])
    postcode = postcode || m[1]
    plaats = plaats || m[2]
    regels.splice(i, 1)
  }
  const [straat = '', ...extra] = regels
  return { straat, extra: extra.join(', '), postcode, plaats, landcode }
}

export function eenheid(tekst, taal) {
  return EENHEDEN[taal]?.[String(tekst || '').toLowerCase()] || tekst
}

// "DAP" -> "DAP — Delivered at Place"; vrije tekst blijft zoals hij is.
export function leveringTekst(levering) {
  const code = String(levering || '').trim()
  return LEVERINGSVOORWAARDEN[code.toUpperCase()] ? `${code.toUpperCase()} — ${LEVERINGSVOORWAARDEN[code.toUpperCase()]}` : code
}

export function Veld({ label, children }) {
  return (
    <div className="doc-veld">
      <div className="doc-label">{label}</div>
      <div className="doc-waarde">{children || '—'}</div>
    </div>
  )
}
