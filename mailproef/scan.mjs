// Scan van de verkoopmail vanaf een pc, zolang Claude via een abonnement leest
// in plaats van via de API (zie functions/verkoopmail.js). Een geplande taak in
// de Claude-app draait op werkdagen om 8:00 en 14:00 uur:
//
//   node mailproef/scan.mjs ophalen     nieuwe mails naar mailproef/scan/<id>/
//   (Claude leest mail.txt en de PDF's en schrijft per mail gelezen.json)
//   node mailproef/scan.mjs verwerken   vergelijkt met Axapta, mailt het rapport
//
// De mailbox wordt alleen gelezen. In Firestore schrijft dit script alleen in
// verkoopmails, verkoopmailScan en mail. Inloggen gaat via `firebase login`.

import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bepaalTeLezen, bewaarMail, DAGEN_TERUG, mailRapport, rondScanAf } from '../functions/verkoopmail.js'
import { INSTRUCTIE, kiesPdfs, mailAlsTekst, metMailbox, SCHEMA } from '../functions/verkoopmailLezen.js'
import { dagenTerug } from '../functions/verkoopmailVergelijk.js'

const laad = createRequire(new URL('../functions/index.js', import.meta.url))
const { Firestore } = laad('firebase-admin/firestore')
const { UserRefreshClient } = laad('google-auth-library')

const PROJECT = 'fmid-erp-fc354'
// Openbare client van de Firebase CLI (zelfde als scripts/backup.mjs).
const CLIENT_ID = '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com'
const CLIENT_SECRET = 'j9iVZfS8kkCEFUPaAeJV0sAi'
const RAPPORT_NAAR = 'ava@fmid.nl, wva@fmid.nl'
const MAP = fileURLToPath(new URL('scan/', import.meta.url))
const LIJST = join(MAP, 'lijst.json')

function verbindFirestore() {
  if (process.env.FIRESTORE_EMULATOR_HOST) return new Firestore({ projectId: 'demo-fmid-erp' })
  const pad = join(homedir(), '.config', 'configstore', 'firebase-tools.json')
  const { tokens } = JSON.parse(readFileSync(pad, 'utf8'))
  return new Firestore({
    projectId: PROJECT,
    authClient: new UserRefreshClient({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: tokens.refresh_token }),
  })
}

// Controleert gelezen.json tegen het schema waar de API-versie ook mee werkt.
function controleer(waarde, schema, pad = 'gelezen') {
  if (schema.anyOf) {
    if (schema.anyOf.some((s) => !controleer(waarde, s, pad))) return ''
    return `${pad} heeft een verkeerde waarde`
  }
  if (schema.type === 'null') return waarde === null ? '' : `${pad} moet null zijn`
  if (schema.type === 'number') return Number.isFinite(waarde) ? '' : `${pad} moet een getal zijn`
  if (schema.type === 'string') {
    if (typeof waarde !== 'string') return `${pad} moet tekst zijn`
    return !schema.enum || schema.enum.includes(waarde) ? '' : `${pad} moet ${schema.enum.join(', ')} zijn`
  }
  if (schema.type === 'array') {
    if (!Array.isArray(waarde)) return `${pad} moet een lijst zijn`
    return waarde.map((w, i) => controleer(w, schema.items, `${pad}[${i}]`)).find(Boolean) || ''
  }
  if (!waarde || typeof waarde !== 'object' || Array.isArray(waarde)) return `${pad} moet een object zijn`
  const onbekend = Object.keys(waarde).find((k) => !schema.properties[k])
  if (onbekend) return `${pad}.${onbekend} hoort er niet in`
  return schema.required.map((k) => controleer(waarde[k], schema.properties[k], `${pad}.${k}`)).find(Boolean) || ''
}

async function ophalen(db) {
  const env = fileURLToPath(new URL('.env', import.meta.url))
  if (existsSync(env)) process.loadEnvFile(env)
  const { IMAP_HOST, IMAP_PORT = '993', IMAP_USER, IMAP_PASSWORD } = process.env
  if (!IMAP_HOST || !IMAP_USER || !IMAP_PASSWORD) throw new Error('Vul mailproef/.env in.')

  await rm(MAP, { recursive: true, force: true })
  await mkdir(MAP, { recursive: true })
  const sinds = dagenTerug(DAGEN_TERUG)
  const mailbox = { host: IMAP_HOST, port: Number(IMAP_PORT), user: IMAP_USER, pass: IMAP_PASSWORD, sinds }
  const mails = await metMailbox(mailbox, async ({ koppen, haal }) => {
    const teLezen = await bepaalTeLezen(db, koppen)
    for (const kop of teLezen) {
      const bericht = await haal(kop.uid)
      const map = join(MAP, kop.id)
      await mkdir(map)
      await writeFile(join(map, 'mail.txt'), mailAlsTekst(bericht))
      const { pdfs, totaal } = kiesPdfs(bericht)
      for (const [i, pdf] of pdfs.entries()) await writeFile(join(map, `bijlage-${i + 1}.pdf`), pdf.content)
      kop.pdfs = pdfs.length
      kop.pdfsTotaal = totaal
    }
    return teLezen
  })
  await writeFile(LIJST, JSON.stringify({ sinds, mails }, null, 2))
  await writeFile(
    join(MAP, 'instructie.md'),
    `${INSTRUCTIE}\n\nSchrijf de uitkomst als JSON die precies aan dit schema voldoet:\n\n${JSON.stringify(SCHEMA, null, 2)}\n`
  )
  console.log(`${mails.length} nieuwe mails in mailproef/scan/ (sinds ${sinds}).`)
  for (const m of mails) console.log(`${m.id}  ${m.pdfs} PDF  ${m.maildatum.slice(0, 10)}  ${m.van}  ${m.onderwerp}`)
}

async function verwerken(db) {
  if (!existsSync(LIJST)) throw new Error('Draai eerst: node mailproef/scan.mjs ophalen')
  const { sinds, mails } = JSON.parse(await readFile(LIJST, 'utf8'))

  // Eerst alles controleren, zodat een schrijffout nog te herstellen is.
  const gelezen = new Map()
  const fouten = []
  for (const mail of mails) {
    const bestand = join(MAP, mail.id, 'gelezen.json')
    if (!existsSync(bestand)) continue
    try {
      const bestelling = JSON.parse(await readFile(bestand, 'utf8'))
      const fout = controleer(bestelling, SCHEMA)
      if (fout) throw new Error(fout)
      if (mail.pdfsTotaal > mail.pdfs && bestelling.soort !== 'overig') {
        bestelling.twijfels.push(`Niet alle PDF's zijn gelezen (${mail.pdfs} van ${mail.pdfsTotaal}).`)
      }
      gelezen.set(mail.id, bestelling)
    } catch (err) {
      fouten.push(`${mail.id}: ${err.message}`)
    }
  }
  if (fouten.length) throw new Error(`Verbeter eerst gelezen.json, er is nog niets verwerkt:\n${fouten.join('\n')}`)

  for (const mail of mails) {
    const bestelling = gelezen.get(mail.id)
    await bewaarMail(db, mail, bestelling ? { bestelling } : { fout: 'De mail is niet gelezen' })
  }
  const { rapport, bestellingen } = await rondScanAf({
    db,
    door: 'Claude op de pc',
    sinds,
    nieuweMails: gelezen.size,
    rapportNaar: RAPPORT_NAAR,
  })
  // De mails van klanten niet langer bewaren dan nodig.
  await rm(MAP, { recursive: true, force: true })
  console.log(`${gelezen.size} van ${mails.length} mails gelezen, ${bestellingen} bestellingen vergeleken.`)
  console.log(`Rapport klaargezet voor ${RAPPORT_NAAR}: ${rapport.subject}\n\n${rapport.text}`)
}

const opdracht = process.argv[2]
if (!['ophalen', 'verwerken'].includes(opdracht)) {
  console.error('Gebruik: node mailproef/scan.mjs ophalen  of  node mailproef/scan.mjs verwerken')
  process.exit(1)
}
const db = verbindFirestore()
try {
  await (opdracht === 'ophalen' ? ophalen(db) : verwerken(db))
} catch (err) {
  console.error(`Mislukt: ${err.message}`)
  // Een mislukte ophaalactie mag niet onopgemerkt blijven.
  if (opdracht === 'ophalen') {
    const melding = `De scan van de verkoopmail is mislukt: ${err.message}`
    await mailRapport(db, { subject: 'Verkoopmail: scan mislukt', text: melding, html: '' }, RAPPORT_NAAR).catch(() => {})
  }
  process.exitCode = 1
} finally {
  await db.terminate()
}
