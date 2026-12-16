import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { defineString } from 'firebase-functions/params'
import { logger } from 'firebase-functions'

// Wekelijkse herinnering (donderdag 8:00) om de stickers bij Bonfix aan te
// vragen, met de inkooporders die nog op een aanvraag wachten. Bonfix neemt één
// aanvraag per week aan. De aanvraag zelf doe je in de app: Stickers aanvragen.
//
// Ontvangers: STICKERS_HERINNERING_NAAR in functions/.env (komma ertussen).
const STICKERS_HERINNERING_NAAR = defineString('STICKERS_HERINNERING_NAAR')

const APP_URL = 'https://fmid-erp-fc354.web.app/inkooporders/stickers'
const TIJDZONE = 'Europe/Amsterdam'
// Gelijk aan MAIL_FONT in src/lib/inkooporderMail.js.
const MAIL_FONT = "font-family:Aptos,'Aptos (Body)',Calibri,Arial,sans-serif;font-size:12pt"

function escapeHtml(tekst) {
  return String(tekst).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Zelfde keuze als de pagina: zie wachtOpStickers en isBonArtikel in src/lib/stickers.js.
export async function ordersZonderStickers(db) {
  const snap = await db.collection('inkooporders').where('status', 'in', ['besteld', 'deels ontvangen']).get()
  const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((o) => !o.stickersBesteldOp)

  const artikelen = {}
  for (let i = 0; i < orders.length; i += 30) {
    const ids = orders.slice(i, i + 30).map((o) => o.id)
    const regels = await db.collection('inkooporderregels').where('inkooporderId', 'in', ids).get()
    for (const r of regels.docs) {
      const { inkooporderId, artikelnummer } = r.data()
      const nummer = String(artikelnummer || '').trim()
      if (/^BON/i.test(nummer)) (artikelen[inkooporderId] ||= new Set()).add(nummer)
    }
  }
  return orders
    .filter((o) => artikelen[o.id])
    .map((o) => ({
      ordernummer: o.ordernummer || '',
      leverancier: o.leverancierNaam || o.leverancierscode || '',
      artikelen: [...artikelen[o.id]].sort(),
    }))
    .sort((a, b) => a.ordernummer.localeCompare(b.ordernummer, 'nl', { numeric: true }))
}

export function maakHerinnering(orders) {
  const n = orders.length
  const wachten = n === 1 ? 'wacht 1 inkooporder' : `wachten ${n} inkooporders`
  const vraag = n
    ? `Vraag vandaag de stickers aan bij Bonfix. Er ${wachten} nog op een aanvraag:`
    : 'Het is tijd voor de wekelijkse stickeraanvraag bij Bonfix. Er wachten nu geen inkooporders op stickers, dus je hoeft niets te doen.'

  const cel = 'border:1px solid #999;padding:3px 10px;text-align:left;vertical-align:top'
  const rij = (soort, cellen) => `<tr>${cellen.map((c) => `<${soort} style="${cel}">${escapeHtml(c)}</${soort}>`).join('')}</tr>`
  const rijen = orders.map((o) => [o.ordernummer, o.leverancier, o.artikelen.join(', ')])
  const tabel = n
    ? `<table style="border-collapse:collapse;${MAIL_FONT}">` +
      rij('th', ['Inkooporder', 'Leverancier', 'Artikelen']) +
      rijen.map((r) => rij('td', r)).join('') +
      '</table><br>'
    : ''

  return {
    subject: n ? `Stickers aanvragen bij Bonfix (${n} ${n === 1 ? 'inkooporder' : 'inkooporders'})` : 'Stickers Bonfix: niets aan te vragen',
    text: [vraag, rijen.map((r) => `- ${r.join(' | ')}`).join('\n'), `Stickers aanvragen: ${APP_URL}`].filter(Boolean).join('\n\n'),
    html:
      `<div style="${MAIL_FONT};color:#000">${escapeHtml(vraag)}<br><br>${tabel}` +
      `<a href="${APP_URL}" style="color:#3a4899">Open Stickers aanvragen</a></div>`,
  }
}

// De datum zit in het document-id: ook als de planner twee keer start, gaat er
// maar één mail per dag uit.
export async function zetHerinneringKlaar(db, naar, nu = new Date()) {
  const aan = String(naar || '')
    .split(/[,;\s]+/)
    .filter(Boolean)
  if (!aan.length) throw new Error('STICKERS_HERINNERING_NAAR is leeg.')
  const orders = await ordersZonderStickers(db)
  const datum = nu.toLocaleDateString('sv-SE', { timeZone: TIJDZONE })
  try {
    await db.doc(`mail/stickerherinnering-${datum}`).create({
      to: aan,
      message: maakHerinnering(orders),
      soort: 'stickerherinnering',
      verzondenDoor: 'Automatisch',
      datum: FieldValue.serverTimestamp(),
    })
  } catch (err) {
    if (err.code !== 6) throw err // 6 = ALREADY_EXISTS
    logger.info('Stickerherinnering stond al klaar', { datum })
    return false
  }
  logger.info('Stickerherinnering klaargezet', { datum, orders: orders.length })
  return true
}

export const stickerHerinnering = onSchedule(
  { region: 'europe-west1', schedule: '0 8 * * 4', timeZone: TIJDZONE, retryCount: 2, memory: '256MiB' },
  () => zetHerinneringKlaar(getFirestore(), STICKERS_HERINNERING_NAAR.value())
)
