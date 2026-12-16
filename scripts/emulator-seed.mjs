// Vult de lokale Firebase-emulators met testgegevens, om verkooporders,
// pakbonnen en facturen te testen zonder de echte data te raken.
//
//   npm run emulators        (terminal 1)
//   npm run seed:emulator    (terminal 2, eenmalig na het starten)
//   npm run dev:emulator     -> http://localhost:5174
//
// Inloggen met een van de testgebruikers hieronder (per rol één). Alles is fictief en verdwijnt
// zodra de emulators stoppen.

const PROJECT = 'demo-fmid-erp'
const AUTH = 'http://127.0.0.1:9099'
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`

export const TESTGEBRUIKERS = [
  { email: 'test@fmid.test', wachtwoord: 'fmid-test-1234', naam: 'Test Gebruiker', role: 'admin' },
  { email: 'invoer@fmid.test', wachtwoord: 'fmid-test-1234', naam: 'Test Invoer', role: 'invoer' },
  { email: 'magazijn@fmid.test', wachtwoord: 'fmid-test-1234', naam: 'Test Magazijn', role: 'magazijn' },
  // Toeleverancier (zoals Avres): ziet alleen de inkooporders van leveranciers/test-avres.
  {
    email: 'leverancier@fmid.test',
    wachtwoord: 'fmid-test-1234',
    naam: 'Test Avres',
    role: 'leverancier',
    leverancierId: 'test-avres',
  },
]

// JS-waarde -> Firestore REST-waarde.
function waarde(v) {
  if (v === null || v === undefined) return { nullValue: null }
  if (typeof v === 'boolean') return { booleanValue: v }
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }
  if (typeof v === 'string') return { stringValue: v }
  if (v instanceof Date) return { timestampValue: v.toISOString() }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(waarde) } }
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, w]) => [k, waarde(w)])) } }
}

async function zet(pad, data) {
  const res = await fetch(`${FS}/${pad}`, {
    method: 'PATCH',
    // "owner" omzeilt de beveiligingsregels; werkt alleen in de emulator.
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, waarde(v)])) }),
  })
  if (!res.ok) throw new Error(`${pad}: ${res.status} ${await res.text()}`)
}

async function maakGebruiker({ email, wachtwoord }) {
  const res = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: wachtwoord, returnSecureToken: true }),
  })
  const json = await res.json()
  if (json.localId) return json.localId
  // Bestaat al: inloggen om de uid te krijgen.
  const login = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: wachtwoord, returnSecureToken: true }),
  })
  return (await login.json()).localId
}

for (const g of TESTGEBRUIKERS) {
  const profiel = { email: g.email, naam: g.naam, role: g.role }
  if (g.leverancierId) profiel.leverancierId = g.leverancierId
  await zet(`users/${await maakGebruiker(g)}`, profiel)
}

const basisKlant = {
  zoeknaam: '',
  klantgroep: 'NL',
  telefoon: '',
  mobiel: '',
  fax: '',
  website: '',
  adresControleren: false,
  leveringsvoorwaarde: 'FH',
  leveringswijze: '',
  inclBtw: false,
  kvkNummer: '',
  geblokkeerd: false,
  valuta: 'EUR',
}

await zet('klanten/test-nl', {
  ...basisKlant,
  klantcode: '9001',
  naam: 'Testklant Nederland B.V.',
  contactpersoon: 'Jan de Vries',
  email: 'inkoop@testklant.test',
  orderbevestigingEmails: ['inkoop@testklant.test', 'planning@testklant.test'],
  factuurEmails: ['crediteuren@testklant.test'],
  straat: 'Teststraat 1',
  postcode: '1234 AB',
  plaats: 'Teststad',
  land: 'Nederland',
  btwGroep: 'NL',
  btwNummer: 'NL000000000B01',
  betalingstermijn: 30,
  taal: 'nl',
  adressen: [
    { type: 'levering', naam: 'Testklant Magazijn', straat: 'Magazijnweg 10', postcode: '5678 CD', plaats: 'Opslagdorp', land: 'Nederland', telefoon: '', email: '', adresControleren: false },
    { type: 'factuur', naam: 'Testklant Holding B.V.', straat: 'Postbus 99', postcode: '1234 ZZ', plaats: 'Teststad', land: 'Nederland', telefoon: '', email: '', adresControleren: false },
  ],
})

await zet('klanten/test-de', {
  ...basisKlant,
  klantgroep: 'EU',
  klantcode: '9002',
  naam: 'Testkunde GmbH',
  contactpersoon: 'Anna Schmidt',
  email: 'einkauf@testkunde.test',
  straat: 'Teststraße 5',
  postcode: 'D-12345',
  plaats: 'Teststadt',
  land: 'Duitsland',
  btwGroep: 'EU-IC',
  btwNummer: 'DE000000000',
  betalingstermijn: 14,
  taal: 'de',
  leveringsvoorwaarde: 'EXW',
  adressen: [],
})

const basisArtikel = {
  artikeltype: 'Artikel',
  artikelgroep: 'TEST',
  eenheid: 'Stuks',
  inkoopprijs: 1,
  inkoopprijsHoeveelheid: 1,
  verkoopprijsHoeveelheid: 1,
  btwGroep: 'Hoog',
  geblokkeerd: false,
  inkoopGeblokkeerd: false,
  verkoopGeblokkeerd: false,
}
// Vereenvoudigde versie van zoekTermen() uit src/lib/artikelZoeken.js.
function zoek(...teksten) {
  const termen = new Set()
  for (const w of teksten.join(' ').toLowerCase().split(/[\s-]+/).filter(Boolean)) {
    for (let i = 1; i <= Math.min(w.length, 20); i++) termen.add(w.slice(0, i))
  }
  const nummer = teksten[0].toLowerCase()
  for (let i = 1; i <= nummer.length; i++) termen.add(nummer.slice(0, i))
  return [...termen]
}

const artikelen = [
  {
    id: 'test-1',
    artikelnummer: 'TEST-001',
    naam: 'Testfitting 22 mm',
    verkoopprijs: 12.5,
    // Stickergegevens zoals scripts/importeer-labels.mjs ze op een artikel zet.
    labels: [
      {
        barcode: '8717845006532', id: 'BON2301012012D', type: '', artNr: '300915', aantal: 100, soort: 'PCC-BONFIX',
        nl1: 'BONFIX Press Staalverzinkt Puntstuk 1/2 x 12 mm.', sticker: 'BONFIX', locatie: 'korte zijde rechts',
      },
    ],
  },
  { id: 'test-2', artikelnummer: 'TEST-002', naam: 'Testbocht 90 graden 28 mm', verkoopprijs: 412, verkoopprijsHoeveelheid: 100 },
]
for (const { id, ...a } of artikelen) {
  await zet(`artikelen/${id}`, { ...basisArtikel, ...a, zoeknaam: '', zoek: zoek(a.artikelnummer, a.naam) })
}

await zet('locaties/test-hfd', { code: 'HFD', naam: 'Hoofdmagazijn' })
for (const artikel of ['test-1', 'test-2']) {
  await zet(`voorraadstanden/${artikel}__test-hfd`, {
    artikelId: artikel,
    artikelnummer: artikel === 'test-1' ? 'TEST-001' : 'TEST-002',
    locatieId: 'test-hfd',
    locatieCode: 'HFD',
    aantal: 100,
  })
}

await zet('verpakkingen/TEST-001', {
  artikelnummer: 'TEST-001', artikelnummerKlant: 'KL-4711', soortDoos: 'Doos 300x200x150',
  soortZak: 'PE-zak 200x300', aantalPerZak: 25, zakkenPerDoos: 4, storten: false, karton: true, kartonPerLaag: false,
  soortTape: 'Bruin 50 mm', etiketOpZak: false, etiketOpDoos: true, noppenfolie: false, gewichtPerProduct: 0.12,
  aantalPerDoos: 100, tarraDoos: 0.35, opmerkingen: 'Zakken dichtsealen',
})

// Open verkooporder (picken, inpakken) en open inkooporder (goederen ontvangen).
await zet('verkooporders/test-vo', {
  ordernummer: '24001', orderdatum: '2026-12-01', klantId: 'test-nl', klantcode: '9001',
  klantNaam: 'Testklant Nederland B.V.', referentie: 'TEST-REF', gewensteLeverdatum: '2026-12-18', status: 'bevestigd', datum: new Date(),
})
await zet('verkooporderregels/test-vo-10', {
  verkooporderId: 'test-vo', regelnummer: 10, artikelId: 'test-1', artikelnummer: 'TEST-001',
  artikelnaam: 'Testfitting 22 mm', eenheid: 'Stuks', aantal: 20, geleverd: 0, gefactureerd: 0, prijs: 12.5, btwPercentage: 21,
})
await zet('leveranciers/test-lev', { leverancierscode: '8001', naam: 'Testleverancier B.V.', plaats: 'Teststad' })
await zet('inkooporders/test-io', {
  ordernummer: 'IO-000001', leverancierId: 'test-lev', leverancierscode: '8001', leverancierNaam: 'Testleverancier B.V.',
  status: 'besteld', verwachteLeverdatum: '2026-12-15', datum: new Date(),
})
await zet('inkooporderregels/test-io-10', {
  inkooporderId: 'test-io', regelnummer: 10, artikelId: 'test-2', artikelnummer: 'TEST-002',
  artikelnaam: 'Testbocht 90 graden 28 mm', eenheid: 'Stuks', aantal: 50, ontvangen: 0, prijs: 2.1,
})
// Toeleverancier: een open en een concept-inkooporder (de concept-order ziet de
// leverancier niet).
await zet('leveranciers/test-avres', { leverancierscode: '8002', naam: 'Avres (test)', plaats: 'Teststad' })
await zet('inkooporders/test-io-avres', {
  ordernummer: 'IO-000002', leverancierId: 'test-avres', leverancierscode: '8002', leverancierNaam: 'Avres (test)',
  status: 'besteld', besteldatum: '2026-12-10', verwachteLeverdatum: '2026-12-20', referentie: 'Jan', datum: new Date(),
})
await zet('inkooporderregels/test-io-avres-10', {
  inkooporderId: 'test-io-avres', regelnummer: 10, artikelId: 'test-1', artikelnummer: 'TEST-001',
  artikelnaam: 'Testfitting 22 mm', eenheid: 'Stuks', aantal: 500, ontvangen: 0, prijs: 0.4,
})
await zet('inkooporderregels/test-io-avres-20', {
  inkooporderId: 'test-io-avres', regelnummer: 20, artikelId: 'test-2', artikelnummer: 'TEST-002',
  artikelnaam: 'Testbocht 90 graden 28 mm', eenheid: 'Stuks', aantal: 200, ontvangen: 0, prijs: 0.9,
})
await zet('inkooporders/test-io-avres-concept', {
  ordernummer: 'IO-000003', leverancierId: 'test-avres', leverancierscode: '8002', leverancierNaam: 'Avres (test)',
  status: 'concept', datum: new Date(),
})
await zet('inkooporderregels/test-io-avres-concept-10', {
  inkooporderId: 'test-io-avres-concept', regelnummer: 10, artikelId: 'test-2', artikelnummer: 'TEST-002',
  artikelnaam: 'Testbocht 90 graden 28 mm', eenheid: 'Stuks', aantal: 10, ontvangen: 0, prijs: 0.9,
})
// Orders met BON-artikelen, voor Stickers aanvragen (twee leveranciers, één artikel dubbel).
for (const [id, artikelnummer, bonfixNummer] of [['test-bon1', 'BON105 15-15', '53505'], ['test-bon2', 'BON104 22-22', '53010']]) {
  await zet(`artikelen/${id}`, {
    ...basisArtikel, artikelnummer, bonfixNummer, naam: `Testfitting ${artikelnummer}`, zoeknaam: '', zoek: zoek(artikelnummer),
  })
}
for (const [nr, lev, code, naam, regels] of [
  ['4', 'test-avres', '8002', 'Avres (test)', [['test-bon1', 'BON105 15-15', 500], ['test-bon2', 'BON104 22-22', 205]]],
  ['5', 'test-avres', '8002', 'Avres (test)', [['test-bon1', 'BON105 15-15', 300]]],
  ['6', 'test-lev', '8001', 'Testleverancier B.V.', [['test-bon2', 'BON104 22-22', 1000]]],
]) {
  await zet(`inkooporders/test-io-bon${nr}`, {
    ordernummer: `IO-00000${nr}`, leverancierId: lev, leverancierscode: code, leverancierNaam: naam,
    status: 'besteld', besteldatum: '2026-12-11', verwachteLeverdatum: '2026-12-22', datum: new Date(),
  })
  for (const [i, [artikelId, artikelnummer, aantal]] of regels.entries()) {
    await zet(`inkooporderregels/test-io-bon${nr}-${i}`, {
      inkooporderId: `test-io-bon${nr}`, regelnummer: (i + 1) * 10, artikelId, artikelnummer,
      artikelnaam: `Testfitting ${artikelnummer}`, eenheid: 'Stuks', aantal, ontvangen: 0, prijs: 0.4,
    })
  }
}
await zet('postnlSnelkoppelingen/_meta', { soort: 'meta', gezaaid: true })
await zet('postnlSnelkoppelingen/test-tegel', {
  titel: 'Testtegel', naam: 'Testklant Magazijn', voornaam: '', straat: 'Magazijnweg', huisnummer: '10',
  huisnummerToevoeging: '', postcode: '5678CD', plaats: 'Opslagdorp', land: 'NL', volgorde: 1, standaard: false,
})

console.log(
  `Emulator gevuld. Inloggen als ${TESTGEBRUIKERS.map((g) => g.email).join(', ')} (wachtwoord in scripts/emulator-seed.mjs).`
)
