// Leesproef voor de mailbox waar de verkooporders binnenkomen.
// Opent de mailbox alleen-lezen: er wordt niets verwijderd, verplaatst of als
// gelezen gemarkeerd. Schrijft niets naar de ERP.
//
// Gebruik (in deze map, na `npm install` en het invullen van .env):
//   node lees.mjs lijst          -> de laatste 20 mails: nummer, datum, afzender, onderwerp, bijlagen
//   node lees.mjs lijst 50       -> de laatste 50 mails
//   node lees.mjs opslaan 12 15  -> bewaart mail 12 en 15 in bestellingen/ en
//                                   meldt of de PDF's leesbare tekst bevatten
//
// .env: IMAP_HOST, IMAP_PORT, IMAP_USER en IMAP_PASSWORD (niet in git).

import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'

const ENV_BESTAND = fileURLToPath(new URL('.env', import.meta.url))
const UITVOER = fileURLToPath(new URL('bestellingen/', import.meta.url))
const BEWAAR_TYPES = ['.pdf', '.xml', '.csv', '.xls', '.xlsx', '.docx']
// Minder tekens dan dit per PDF: waarschijnlijk een scan zonder tekstlaag.
const MINIMUM_TEKENS = 50

function stop(melding) {
  console.error(melding)
  process.exit(1)
}

// Tekst uit een mail op één regel en zonder stuurtekens, veilig voor de terminal.
function regel(waarde) {
  return String(waarde || '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()
}

function veiligeNaam(naam) {
  return regel(naam).replace(/[<>:"/\\|?*]/g, '_').replace(/^\.+|[. ]+$/g, '').slice(-120) || 'bijlage'
}

// Namen van de bijlagen uit de mailstructuur, zonder de mail zelf op te halen.
function bijlagenamen(deel) {
  if (!deel) return []
  const naam = deel.dispositionParameters?.filename || deel.parameters?.name
  return [...(naam ? [regel(naam)] : []), ...(deel.childNodes || []).flatMap(bijlagenamen)]
}

async function pdfTekst(inhoud) {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const taak = getDocument({ data: new Uint8Array(inhoud), verbosity: VerbosityLevel.ERRORS })
  try {
    const pdf = await taak.promise
    const paginas = []
    for (let nr = 1; nr <= pdf.numPages; nr++) {
      const { items } = await (await pdf.getPage(nr)).getTextContent()
      paginas.push(items.map((i) => (i.str || '') + (i.hasEOL ? '\n' : ' ')).join(''))
    }
    return { paginas: pdf.numPages, tekst: paginas.join('\n\n') }
  } finally {
    await taak.destroy()
  }
}

async function toonLijst(client, aantal) {
  const totaal = client.mailbox.exists
  console.log(`${totaal} mails in het Postvak IN.\n`)
  if (!totaal) return
  const mails = await client.fetchAll(`${Math.max(1, totaal - aantal + 1)}:*`, {
    uid: true,
    envelope: true,
    bodyStructure: true,
  })
  for (const mail of mails.reverse()) {
    const van = mail.envelope.from?.[0]
    const datum = mail.envelope.date
      ? new Date(mail.envelope.date).toLocaleString('nl-NL', { dateStyle: 'short', timeStyle: 'short' })
      : '?'
    console.log(`[${mail.uid}] ${datum}  ${regel(van?.name)} <${regel(van?.address)}>`)
    console.log(`    ${regel(mail.envelope.subject) || '(geen onderwerp)'}`)
    const bijlagen = bijlagenamen(mail.bodyStructure)
    if (bijlagen.length) console.log(`    Bijlagen: ${bijlagen.join(', ')}`)
  }
}

async function bewaarMail(client, uid) {
  const mail = await client.fetchOne(String(uid), { source: true }, { uid: true })
  if (!mail) {
    console.log(`[${uid}] niet gevonden`)
    return
  }
  const bericht = await simpleParser(mail.source)
  const map = join(UITVOER, String(uid))
  await mkdir(map, { recursive: true })
  await writeFile(
    join(map, 'mail.txt'),
    `Van: ${bericht.from?.text || ''}\nDatum: ${bericht.date?.toISOString() || ''}\n` +
      `Onderwerp: ${bericht.subject || ''}\n\n${bericht.text || ''}`
  )
  console.log(`[${uid}] ${regel(bericht.subject) || '(geen onderwerp)'}`)

  let nr = 0
  for (const bijlage of bericht.attachments) {
    const naam = veiligeNaam(bijlage.filename)
    const type = extname(naam).toLowerCase()
    const isPdf = type === '.pdf' || bijlage.contentType === 'application/pdf'
    if (!isPdf && !BEWAAR_TYPES.includes(type)) {
      if (!bijlage.related) console.log(`    ${naam}: overgeslagen`)
      continue
    }
    nr += 1
    const bestand = `${nr}-${naam}${isPdf && type !== '.pdf' ? '.pdf' : ''}`
    await writeFile(join(map, bestand), bijlage.content)
    if (!isPdf) {
      console.log(`    ${bestand}: bewaard`)
      continue
    }
    try {
      const { paginas, tekst } = await pdfTekst(bijlage.content)
      const tekens = tekst.replace(/\s/g, '').length
      await writeFile(join(map, `${bestand}.txt`), tekst)
      console.log(
        `    ${bestand}: ${paginas} pag., ` +
          (tekens >= MINIMUM_TEKENS ? `leesbare tekst (${tekens} tekens)` : 'geen leesbare tekst, waarschijnlijk een scan')
      )
    } catch (err) {
      console.log(`    ${bestand}: bewaard, maar PDF lezen mislukt (${regel(err.message)})`)
    }
  }
}

const [opdracht = 'lijst', ...waarden] = process.argv.slice(2)
const getallen = waarden.map(Number)
if (
  !['lijst', 'opslaan'].includes(opdracht) ||
  getallen.some((n) => !Number.isInteger(n) || n < 1) ||
  (opdracht === 'opslaan' && !getallen.length)
) {
  stop('Gebruik: node lees.mjs lijst [aantal]  of  node lees.mjs opslaan <nummer> [nummer ...]')
}

if (existsSync(ENV_BESTAND)) process.loadEnvFile(ENV_BESTAND)
const { IMAP_HOST, IMAP_PORT = '993', IMAP_USER, IMAP_PASSWORD } = process.env
if (!IMAP_HOST || !IMAP_USER) stop('Vul IMAP_HOST en IMAP_USER in mailproef/.env in.')
if (!IMAP_PASSWORD) stop(`Vul eerst het wachtwoord van ${IMAP_USER} in mailproef/.env in (IMAP_PASSWORD).`)

const client = new ImapFlow({
  host: IMAP_HOST,
  port: Number(IMAP_PORT),
  secure: true,
  auth: { user: IMAP_USER, pass: IMAP_PASSWORD },
  logger: false,
})
// Fouten op de verbinding komen ook terug in de lopende opdracht.
client.on('error', () => {})

try {
  await client.connect()
  await client.mailboxOpen('INBOX', { readOnly: true })
  if (opdracht === 'lijst') await toonLijst(client, getallen[0] || 20)
  else for (const uid of getallen) await bewaarMail(client, uid)
  await client.logout()
} catch (err) {
  client.close()
  stop(
    err.authenticationFailed
      ? `Inloggen als ${IMAP_USER} is geweigerd. Controleer het wachtwoord in mailproef/.env.`
      : `Mailbox lezen mislukt: ${regel(err.responseText || err.message)}`
  )
}
