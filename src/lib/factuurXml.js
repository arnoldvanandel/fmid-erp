import { BEDRIJF } from '../pages/inkooporders/bedrijf'
import { adresDelen } from '../pages/inkooporders/documentDelen'

// De factuur als XML-bestand (UBL 2.1, Europese factuurnorm EN 16931), zodat
// een boekhoudpakket hem kan inlezen. Alle bedragen komen uit het vastgelegde
// factuurdocument, zodat XML en PDF altijd gelijk zijn.

// Eenheden volgens UN/ECE Recommendation 20.
const EENHEIDCODES = { stuks: 'H87', meter: 'MTR', kg: 'KGM', liter: 'LTR', 'm²': 'MTK', doos: 'XBX', set: 'SET' }

function esc(v) {
  return String(v ?? '')
    // Stuurtekens zijn in XML niet toegestaan.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// Eén element; een lege waarde geeft niets.
function el(naam, waarde, attributen = '') {
  const tekst = String(waarde ?? '').trim()
  return tekst ? `<${naam}${attributen}>${esc(tekst)}</${naam}>` : ''
}

function groep(naam, ...delen) {
  const inhoud = delen.flat().filter(Boolean).join('')
  return inhoud ? `<${naam}>${inhoud}</${naam}>` : ''
}

function kaal(v) {
  return String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
}

function getal(v, decimalen) {
  return (Number(v) || 0).toFixed(decimalen)
}

// Landcode van een adres; zonder bekend land telt het BTW-nummer of de BTW-groep.
function landcode(adres, btwNummer, btwGroep) {
  if (adres.landcode) return adres.landcode
  const uitBtw = /^[A-Z]{2}/.exec(kaal(btwNummer))?.[0]
  if (uitBtw) return uitBtw === 'EL' ? 'GR' : uitBtw
  return btwGroep === 'NL' ? 'NL' : ''
}

// Wat er ontbreekt om straks een geldig XML-bestand te maken, of ''. Wordt
// gecontroleerd vóór het maken, omdat een factuur daarna vastligt.
export function factuurXmlProbleem(order) {
  if (!landcode(adresDelen(order.factuuradres), order.btwNummer, order.btwGroep)) {
    return 'Het land van het factuuradres is onbekend. Vul het land in bij de klant, kies het factuuradres op de order en sla op.'
  }
  return ''
}

// BTW-categorie volgens EN 16931.
function btwCategorie(percentage, btwGroep) {
  if (btwGroep === 'EU-IC') return { code: 'K', reden: 'VATEX-EU-IC', tekst: 'Intracommunautaire levering' }
  if (btwGroep === 'Non-EU') return { code: 'G', reden: 'VATEX-EU-G', tekst: 'Export buiten de EU' }
  return { code: Number(percentage) > 0 ? 'S' : 'Z' }
}

function adresXml(naam, adres, land) {
  return groep(
    naam,
    el('cbc:StreetName', adres.straat),
    el('cbc:AdditionalStreetName', adres.extra),
    el('cbc:CityName', adres.plaats),
    el('cbc:PostalZone', adres.postcode),
    groep('cac:Country', el('cbc:IdentificationCode', land))
  )
}

export function maakFactuurXml({ document: f, order }) {
  const valuta = f.valuta || 'EUR'
  const bedrag = (naam, v) => el(naam, getal(v, 2), ` currencyID="${esc(valuta)}"`)
  const btwSchema = '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>'
  const categorie = (naam, percentage, metReden) => {
    const c = btwCategorie(percentage, f.btwGroep)
    return groep(
      naam,
      el('cbc:ID', c.code),
      el('cbc:Percent', getal(percentage, 2)),
      metReden ? [el('cbc:TaxExemptionReasonCode', c.reden), el('cbc:TaxExemptionReason', c.tekst)] : '',
      btwSchema
    )
  }

  const eigenAdres = adresDelen({ straat: BEDRIJF.adres.join('\n') })
  const klantAdres = adresDelen(f.factuuradres)
  const leverAdres = adresDelen(f.leveradres)
  const klantLand = landcode(klantAdres, f.btwNummer, f.btwGroep)
  const klantBtw = kaal(f.btwNummer)
  const klantNaam = f.factuuradres?.naam || f.klantNaam

  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"',
    ' xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"',
    ' xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
    el('cbc:CustomizationID', 'urn:cen.eu:en16931:2017'),
    el('cbc:ID', f.factuurnummer),
    el('cbc:IssueDate', f.factuurdatum),
    el('cbc:DueDate', f.vervaldatum),
    el('cbc:InvoiceTypeCode', '380'),
    el('cbc:DocumentCurrencyCode', valuta),
    groep('cac:OrderReference', el('cbc:ID', f.referentie || f.ordernummer), el('cbc:SalesOrderID', f.ordernummer)),
    groep(
      'cac:AccountingSupplierParty',
      groep(
        'cac:Party',
        groep('cac:PartyName', el('cbc:Name', BEDRIJF.naam)),
        adresXml('cac:PostalAddress', eigenAdres, 'NL'),
        groep('cac:PartyTaxScheme', el('cbc:CompanyID', kaal(BEDRIJF.btwNummer)), btwSchema),
        groep(
          'cac:PartyLegalEntity',
          el('cbc:RegistrationName', BEDRIJF.naam),
          el('cbc:CompanyID', BEDRIJF.kvkNummer, ' schemeID="0106"')
        ),
        groep('cac:Contact', el('cbc:Telephone', BEDRIJF.telefoon), el('cbc:ElectronicMail', BEDRIJF.email))
      )
    ),
    groep(
      'cac:AccountingCustomerParty',
      groep(
        'cac:Party',
        groep('cac:PartyIdentification', el('cbc:ID', f.klantcode)),
        groep('cac:PartyName', el('cbc:Name', klantNaam)),
        adresXml('cac:PostalAddress', klantAdres, klantLand),
        klantBtw ? groep('cac:PartyTaxScheme', el('cbc:CompanyID', klantBtw), btwSchema) : '',
        groep('cac:PartyLegalEntity', el('cbc:RegistrationName', klantNaam)),
        groep('cac:Contact', el('cbc:Name', order?.contactpersoon))
      )
    ),
    groep(
      'cac:Delivery',
      el('cbc:ActualDeliveryDate', f.leverdatum),
      groep(
        'cac:DeliveryLocation',
        adresXml('cac:Address', leverAdres, leverAdres.landcode || klantLand)
      )
    ),
    groep(
      'cac:PaymentMeans',
      el('cbc:PaymentMeansCode', '30'),
      el('cbc:PaymentID', f.factuurnummer),
      groep(
        'cac:PayeeFinancialAccount',
        el('cbc:ID', kaal(BEDRIJF.iban)),
        groep('cac:FinancialInstitutionBranch', el('cbc:ID', BEDRIJF.bic))
      )
    ),
    groep('cac:PaymentTerms', el('cbc:Note', `${Number(f.betalingstermijn) || 0} dagen na factuurdatum`)),
    groep(
      'cac:TaxTotal',
      bedrag('cbc:TaxAmount', f.btwTotaal),
      (f.btw || []).map((b) =>
        groep(
          'cac:TaxSubtotal',
          bedrag('cbc:TaxableAmount', b.grondslag),
          bedrag('cbc:TaxAmount', b.bedrag),
          categorie('cac:TaxCategory', b.percentage, true)
        )
      )
    ),
    groep(
      'cac:LegalMonetaryTotal',
      bedrag('cbc:LineExtensionAmount', f.netto),
      bedrag('cbc:TaxExclusiveAmount', f.netto),
      bedrag('cbc:TaxInclusiveAmount', f.totaal),
      bedrag('cbc:PayableAmount', f.totaal)
    ),
    ...(f.regels || []).map((r, i) =>
      groep(
        'cac:InvoiceLine',
        el('cbc:ID', i + 1),
        el(
          'cbc:InvoicedQuantity',
          Number(r.aantal) || 0,
          ` unitCode="${EENHEIDCODES[String(r.eenheid || '').toLowerCase()] || 'C62'}"`
        ),
        bedrag('cbc:LineExtensionAmount', r.bedrag),
        groep(
          'cac:Item',
          el('cbc:Name', r.artikelnaam || r.artikelnummer),
          groep('cac:BuyersItemIdentification', el('cbc:ID', r.klantArtikelnummer)),
          groep('cac:SellersItemIdentification', el('cbc:ID', r.artikelnummer)),
          categorie('cac:ClassifiedTaxCategory', r.btwPercentage, false)
        ),
        groep('cac:Price', el('cbc:PriceAmount', getal(r.prijs, 4), ` currencyID="${esc(valuta)}"`))
      )
    ),
    '</Invoice>',
  ].join('')
}
