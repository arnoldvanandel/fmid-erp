import { addDoc, collection, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase'

// Inpaksessies uit Montage: per artikel hoeveel dozen en stuks er zijn ingepakt.
//   inpaksessies/{id}  artikelnummer, artikelnaam, dozen, stuks, dozenStuks [stuks per doos],
//                      restDozen, openZakjes/openStuks (nog niet in een afgewogen doos),
//                      gestartOp, afgeslotenOp, gebruiker, platform.

function som(lijst) {
  return (lijst || []).reduce((s, n) => s + (Number(n) || 0), 0)
}

export function naarDatum(value) {
  if (!value) return null
  const d = value?.toDate ? value.toDate() : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

// ISO-week als "2026-W50" (Nederlandse weeknummering).
export function isoWeekSleutel(value) {
  const d = naarDatum(value)
  if (!d) return ''
  const tmp = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dag = tmp.getUTCDay() || 7
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dag)
  const jaarStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((tmp - jaarStart) / 86400000 + 1) / 7)
  return `${tmp.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

export function isoWeekLabel(sleutel) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(sleutel || ''))
  if (!m) return sleutel || '—'
  return `Week ${Number(m[2])} · ${m[1]}`
}

export function sorteerInpaksessies(lijst, sortering = 'nieuwste') {
  const kopie = [...(lijst || [])]
  if (sortering === 'artikel') {
    return kopie.sort((a, b) => {
      const art = String(a.artikelnummer || '').localeCompare(String(b.artikelnummer || ''), 'nl')
      if (art) return art
      return (naarDatum(b.afgeslotenOp)?.getTime() || 0) - (naarDatum(a.afgeslotenOp)?.getTime() || 0)
    })
  }
  if (sortering === 'week') {
    return kopie.sort((a, b) => {
      const week = isoWeekSleutel(b.afgeslotenOp).localeCompare(isoWeekSleutel(a.afgeslotenOp))
      if (week) return week
      return (naarDatum(b.afgeslotenOp)?.getTime() || 0) - (naarDatum(a.afgeslotenOp)?.getTime() || 0)
    })
  }
  return kopie.sort(
    (a, b) => (naarDatum(b.afgeslotenOp)?.getTime() || 0) - (naarDatum(a.afgeslotenOp)?.getTime() || 0)
  )
}

export function sessieSamenvatting({ voortgang, aantalPerDoos }) {
  const dozen = Number(voortgang?.dozen) || 0
  const dozenStuks = (voortgang?.dozenStuks || []).map((n) => Number(n) || 0)
  // Dozen van vóór de stuksregistratie tellen als volle doos.
  while (dozenStuks.length < dozen) dozenStuks.unshift(aantalPerDoos || 0)
  const inhouden = voortgang?.inhouden || []
  return {
    dozen,
    stuks: som(dozenStuks),
    dozenStuks,
    restDozen: aantalPerDoos > 0 ? dozenStuks.filter((n) => n < aantalPerDoos).length : 0,
    openZakjes: inhouden.length,
    openStuks: som(inhouden),
  }
}

export async function slaInpaksessieOp({ artikel, voortgang, aantalPerDoos, gebruiker, platform }) {
  const samenvatting = sessieSamenvatting({ voortgang, aantalPerDoos })
  const gestart = voortgang?.gestartOp ? new Date(voortgang.gestartOp) : null
  await addDoc(collection(db, 'inpaksessies'), {
    artikelId: artikel?.id || '',
    artikelnummer: artikel?.artikelnummer || '',
    artikelnaam: artikel?.naam || '',
    ...samenvatting,
    stuksPerDoos: aantalPerDoos || null,
    gestartOp: gestart && !Number.isNaN(gestart.getTime()) ? gestart : null,
    afgeslotenOp: serverTimestamp(),
    gebruiker: gebruiker || '',
    platform: platform || null,
  })
  return { ...samenvatting, afgeslotenOp: new Date() }
}
