import { BEDRIJF } from '../pages/inkooporders/bedrijf'
import { adresDelen } from '../pages/inkooporders/documentDelen'

// De factuur als XML-bestand (UBL 2.1, Europese factuurnorm EN 16931), zodat
// een boekhoudpakket hem kan inlezen. Standaard volgens de Nederlandse CIUS
// (NLCIUS); via Administratie → E-factuur kan het ook Peppol BIS Billing 3.0
// worden. Factuurnummer, datums en regels komen uit het vastgelegde
// factuurdocument, zodat XML en PDF altijd gelijk zijn.

export const XML_PROFIELEN = {
  nlcius: 'NLCIUS (Nederlandse e-factuur)',
  peppol: 'Peppol BIS Billing 3.0',
}

const CUSTOMIZATION = {
  nlcius: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:nen.nl:nlcius:v1.0',
  peppol: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0',
}
const PEPPOL_PROFIEL = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0'

// Eenheden volgens UN/ECE Recommendation 20.
const EENHEIDCODES = { stuks: 'H87', meter: 'MTR', kg: 'KGM', liter: 'LTR', 'm²': 'MTK', doos: 'XBX', set: 'SET' }

// Peppol-adres (EAS-code) bij een btw-nummer, per land van het btw-nummer.
const BTW_SCHEMA = {
  AT: '9914', BE: '9925', BG: '9926', CH: '9927', CY: '9928', CZ: '9929', DE: '9930', EE: '9931',
  ES: '9920', FR: '9957', GB: '9932', EL: '9933', HR: '9934', HU: '9910', IE: '9935', IT: '0211',
  LT: '9937', LU: '9938', LV: '9939', MT: '9943', NL: '9944', PL: '9945', PT: '9946', RO: '9947',
  SI: '9949', SK: '9950',
}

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

// Afronden op centen, net als berekenTotalen in lib/verkooporders.js.
function centen(v) {
  return Math.round((Number(v) || 0) * 100) / 100
}

// Landcode van een adres; zonder bekend land telt het BTW-nummer of de BTW-groep.
function landcode(adres, btwNummer, btwGroep) {
  if (adres.landcode) return adres.landcode
  const uitBtw = /^[A-Z]{2}/.exec(kaal(btwNummer))?.[0]
  if (uitBtw) return uitBtw === 'EL' ? 'GR' : uitBtw
  return btwGroep === 'NL' || btwGroep === 'NL-verlegd' ? 'NL' : ''
}

// Een Nederlands KvK-nummer heeft 8 cijfers.
function kvkVan(nummer) {
  const k = String(nummer || '').replace(/\D/g, '')
  return k.length === 8 ? k : ''
}

// Peppol-adres van de klant: het KvK-nummer, anders het btw-nummer.
function eindpunt(kvk, btwNummer) {
  if (kvk) return { id: kvk, schema: '0106' }
  const btw = kaal(btwNummer)
  const schema = BTW_SCHEMA[btw.slice(0, 2)]
  return btw && schema ? { id: btw, schema } : null
}

function klantGegevens(order, klant, f) {
  const klantAdres = adresDelen(f?.factuuradres || order?.factuuradres)
  const btwNummer = f?.btwNummer ?? order?.btwNummer
  const btwGroep = f?.btwGroep || order?.btwGroep
  const land = landcode(klantAdres, btwNummer, btwGroep)
  const kvkNummer = String(f?.kvkNummer || klant?.kvkNummer || '').trim()
  return { klantAdres, btwNummer, btwGroep, land, kvkNummer, kvk: land === 'NL' ? kvkVan(kvkNummer) : '' }
}

// Wat er ontbreekt om straks een geldig XML-bestand te maken, of ''. Wordt
// gecontroleerd vóór het maken, omdat een factuur daarna vastligt.
export function factuurXmlProbleem(order) {
  const { land } = klantGegevens(order)
  if (!land) {
    return 'Het land van het factuuradres is onbekend. Vul het land in bij de klant, kies het factuuradres op de order en sla op.'
  }
  if (order.btwGroep === 'NL-verlegd' && !order.btwNummer) {
    return 'Bij BTW verlegd moet het BTW-nummer van de klant op de factuur. Vul het in bij de klant.'
  }
  return ''
}

// Wat in het XML-bestand beter kan, maar de factuur niet tegenhoudt.
export function factuurXmlWaarschuwingen(order, klant) {
  const { land, kvk, btwNummer } = klantGegevens(order, klant)
  const lijst = []
  if (land === 'NL' && !kvk) {
    lijst.push(
      'Het KvK-nummer van de klant ontbreekt (of heeft geen 8 cijfers). Een Nederlandse e-factuur hoort het KvK-nummer van de klant te bevatten. Vul het in bij de klant; de factuur kan wel worden gemaakt.'
    )
  }
  if (!eindpunt(kvk, btwNummer)) {
    lijst.push('Zonder KvK- of BTW-nummer heeft de klant geen Peppol-adres in het XML-bestand.')
  }
  return lijst
}

// BTW-categorie van een factuurregel volgens EN 16931 (UNCL5305).
// Nieuwe facturen leggen de categorie per regel vast (btwCategorie); bij
// oudere facturen volgt die uit de BTW-groep van de klant en het percentage.
function regelCategorie(r, btwGroepKlant) {
  if (r.btwCategorie) return r.btwCategorie
  if (btwGroepKlant === 'EU-IC') return 'K'
  if (btwGroepKlant === 'Non-EU') return 'G'
  if (btwGroepKlant === 'NL-verlegd') return 'AE'
  return Number(r.btwPercentage) > 0 ? 'S' : 'Z'
}

// Reden van vrijstelling per categorie (alleen bij 0% om een andere reden dan het tarief).
const VRIJSTELLING = {
  AE: { code: 'VATEX-EU-AE', tekst: 'Btw verlegd' },
  K: { code: 'VATEX-EU-IC', tekst: 'Intracommunautaire levering' },
  G: { code: 'VATEX-EU-G', tekst: 'Export buiten de EU' },
  E: { tekst: 'Vrijgesteld van btw' },
}

// BTW-overzicht per categorie en percentage, met dezelfde afronding als de PDF.
function btwOverzicht(regels, btwGroepKlant) {
  const perGroep = new Map()
  for (const r of regels) {
    const code = regelCategorie(r, btwGroepKlant)
    const percentage = code === 'S' ? Number(r.btwPercentage) || 0 : 0
    const sleutel = `${code}|${percentage}`
    const g = perGroep.get(sleutel) || { code, percentage, grondslag: 0 }
    g.grondslag += Number(r.bedrag) || 0
    perGroep.set(sleutel, g)
  }
  return [...perGroep.values()]
    .map((g) => {
      const grondslag = centen(g.grondslag)
      return { ...g, grondslag, bedrag: g.code === 'S' ? Math.round(grondslag * g.percentage) / 100 : 0 }
    })
    .sort((a, b) => b.percentage - a.percentage || a.code.localeCompare(b.code))
}

// Een postbus of antwoordnummer is geen afleveradres.
function isPostbus(adres) {
  return /\b(postbus|postfach|p\.?\s*o\.?\s*box|antwoordnummer|bo[iî]te postale)\b/i.test(
    [adres.straat, adres.extra].join(' ')
  )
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

// Afleveradres: dat van de factuur (overgenomen van de order), anders van de
// order of het hoofdadres van de klant. Geen fysiek adres → geen cac:Delivery,
// behalve bij een intracommunautaire levering: daar zijn de leverdatum en het
// land van aflevering verplicht (EN 16931 BR-IC-11/12).
function afleveringXml(f, order, klant, klantLand, categorieen) {
  const kandidaten = [f.leveradres, order?.leveradres, klant && { naam: klant.naam, straat: klant.straat, postcode: klant.postcode, plaats: klant.plaats, land: klant.land }]
  const bron = kandidaten.find((a) => String(a?.straat || '').trim())
  const adres = bron ? adresDelen(bron) : null
  const fysiek = adres && !isPostbus(adres) && adres.plaats ? adres : null
  const icp = categorieen.includes('K')

  if (fysiek) {
    return groep(
      'cac:Delivery',
      el('cbc:ActualDeliveryDate', f.leverdatum || (icp ? f.factuurdatum : '')),
      groep('cac:DeliveryLocation', adresXml('cac:Address', fysiek, fysiek.landcode || klantLand)),
      groep('cac:DeliveryParty', groep('cac:PartyName', el('cbc:Name', bron.naam)))
    )
  }
  if (icp) {
    return groep(
      'cac:Delivery',
      el('cbc:ActualDeliveryDate', f.leverdatum || f.factuurdatum),
      groep('cac:DeliveryLocation', groep('cac:Address', groep('cac:Country', el('cbc:IdentificationCode', adres?.landcode || klantLand))))
    )
  }
  return ''
}

// `profiel`: 'nlcius' (standaard) of 'peppol'. `pdfBase64`: de PDF van de
// factuur; zonder PDF komt er geen bijlage in het XML-bestand.
export function maakFactuurXml({ document: f, order, klant, profiel = 'nlcius', pdfBase64 = '' }) {
  const valuta = f.valuta || 'EUR'
  const bedrag = (naam, v) => el(naam, getal(v, 2), ` currencyID="${esc(valuta)}"`)
  const btwSchema = '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>'
  const categorieXml = (naam, code, percentage, metReden) =>
    groep(
      naam,
      el('cbc:ID', code),
      el('cbc:Percent', getal(percentage, 2)),
      metReden ? [el('cbc:TaxExemptionReasonCode', VRIJSTELLING[code]?.code), el('cbc:TaxExemptionReason', VRIJSTELLING[code]?.tekst)] : '',
      btwSchema
    )

  const peppol = profiel === 'peppol'
  const regels = f.regels || []
  const eigenAdres = adresDelen({ straat: BEDRIJF.adres.join('\n') })
  const { klantAdres, land: klantLand, kvk: klantKvk, kvkNummer } = klantGegevens(order, klant, f)
  const klantBtw = kaal(f.btwNummer)
  const klantNaam = f.factuuradres?.naam || f.klantNaam
  const klantEindpunt = eindpunt(klantKvk, f.btwNummer)
  const eigenKvk = kvkVan(BEDRIJF.kvkNummer)

  // Totalen uit de regels: som van de regels = LineExtensionAmount, BTW per
  // categorie afgerond, en totaal = netto + BTW. Gelijk aan de PDF, omdat die
  // met dezelfde regels en afronding is berekend.
  const btw = btwOverzicht(regels, f.btwGroep)
  const netto = centen(regels.reduce((s, r) => s + (Number(r.bedrag) || 0), 0))
  const btwTotaal = centen(btw.reduce((s, b) => s + b.bedrag, 0))
  const totaal = centen(netto + btwTotaal)
  const pdf = String(pdfBase64 || '').replace(/\s/g, '')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"',
    ' xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"',
    ' xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">',
    el('cbc:CustomizationID', CUSTOMIZATION[peppol ? 'peppol' : 'nlcius']),
    peppol ? el('cbc:ProfileID', PEPPOL_PROFIEL) : '',
    el('cbc:ID', f.factuurnummer),
    el('cbc:IssueDate', f.factuurdatum),
    el('cbc:DueDate', f.vervaldatum),
    el('cbc:InvoiceTypeCode', '380'),
    el('cbc:DocumentCurrencyCode', valuta),
    groep('cac:OrderReference', el('cbc:ID', f.referentie || f.ordernummer), el('cbc:SalesOrderID', f.ordernummer)),
    pdf
      ? groep(
          'cac:AdditionalDocumentReference',
          el('cbc:ID', f.factuurnummer),
          `<cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="${esc(`Factuur_${f.factuurnummer}.pdf`)}">${esc(pdf)}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment>`
        )
      : '',
    groep(
      'cac:AccountingSupplierParty',
      groep(
        'cac:Party',
        el('cbc:EndpointID', eigenKvk || kaal(BEDRIJF.btwNummer), ` schemeID="${eigenKvk ? '0106' : '9944'}"`),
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
        klantEindpunt ? el('cbc:EndpointID', klantEindpunt.id, ` schemeID="${klantEindpunt.schema}"`) : '',
        groep('cac:PartyIdentification', el('cbc:ID', f.klantcode)),
        groep('cac:PartyName', el('cbc:Name', klantNaam)),
        adresXml('cac:PostalAddress', klantAdres, klantLand),
        klantBtw ? groep('cac:PartyTaxScheme', el('cbc:CompanyID', klantBtw), btwSchema) : '',
        groep(
          'cac:PartyLegalEntity',
          el('cbc:RegistrationName', klantNaam),
          // KvK-nummer van een Nederlandse klant; een buitenlands registratienummer zonder schema.
          klantKvk ? el('cbc:CompanyID', klantKvk, ' schemeID="0106"') : el('cbc:CompanyID', klantLand === 'NL' ? '' : kvkNummer)
        ),
        groep('cac:Contact', el('cbc:Name', order?.contactpersoon))
      )
    ),
    afleveringXml(f, order, klant, klantLand, btw.map((b) => b.code)),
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
      bedrag('cbc:TaxAmount', btwTotaal),
      btw.map((b) =>
        groep(
          'cac:TaxSubtotal',
          bedrag('cbc:TaxableAmount', b.grondslag),
          bedrag('cbc:TaxAmount', b.bedrag),
          categorieXml('cac:TaxCategory', b.code, b.percentage, true)
        )
      )
    ),
    groep(
      'cac:LegalMonetaryTotal',
      bedrag('cbc:LineExtensionAmount', netto),
      bedrag('cbc:TaxExclusiveAmount', netto),
      bedrag('cbc:TaxInclusiveAmount', totaal),
      bedrag('cbc:PayableAmount', totaal)
    ),
    ...regels.map((r, i) => {
      const code = regelCategorie(r, f.btwGroep)
      return groep(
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
          categorieXml('cac:ClassifiedTaxCategory', code, code === 'S' ? r.btwPercentage : 0, false)
        ),
        groep('cac:Price', el('cbc:PriceAmount', getal(r.prijs, 4), ` currencyID="${esc(valuta)}"`))
      )
    }),
    '</Invoice>',
  ].join('')
}
