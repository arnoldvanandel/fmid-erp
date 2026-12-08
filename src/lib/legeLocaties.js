import { useEffect, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import { isVerzamellocatie } from './magazijnInvoer'

// Suggesties voor een lege locatie, als een artikel op voorraad gaat dat nog
// nergens ligt. Een locatie is leeg als er geen voorraadstand met een aantal
// op staat. Daarvoor halen we alle locaties en standen op; dat is veel, dus
// we bewaren het een paar minuten en werken het na een boeking lokaal bij.

const BEWAARTIJD = 5 * 60 * 1000
let cache = null // { tijd, locaties: [{ id, code }], bezet: Set<locatieId>, standen: [{ artikelnummer, locatieId }] }
let laden = null

function vergelijkCode(a, b) {
  return String(a).localeCompare(String(b), 'nl', { numeric: true })
}

async function laad() {
  if (cache && Date.now() - cache.tijd < BEWAARTIJD) return cache
  if (!laden) {
    laden = Promise.all([getDocs(collection(db, 'locaties')), getDocs(collection(db, 'voorraadstanden'))])
      .then(([locSnap, standSnap]) => {
        const standen = standSnap.docs
          .map((d) => d.data())
          .filter((s) => s.locatieId && Number(s.aantal) !== 0)
          .map((s) => ({ artikelnummer: String(s.artikelnummer || '').toUpperCase(), locatieId: s.locatieId }))
        const locaties = locSnap.docs
          .map((d) => ({ id: d.id, code: String(d.data().code || '').trim().toUpperCase() }))
          .filter((l) => l.code && !isVerzamellocatie(l.code))
          .sort((a, b) => vergelijkCode(a.code, b.code))
        cache = { tijd: Date.now(), locaties, standen, bezet: new Set(standen.map((s) => s.locatieId)) }
        return cache
      })
      .finally(() => {
        laden = null
      })
  }
  return laden
}

function gemeenschappelijkBegin(a, b) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1
  return i
}

// Geeft de eerste `max` lege locaties. Ligt er een verwant artikel (zelfde
// begin van het artikelnummer, minstens 3 tekens) al ergens, dan komen de lege
// locaties die in de codevolgorde het dichtst daarbij liggen eerst.
export async function zoekLegeLocaties(artikelnummer, { max = 3 } = {}) {
  const { locaties, standen, bezet } = await laad()
  const nummer = String(artikelnummer || '').trim().toUpperCase()

  let anker = -1
  let beste = 2
  if (nummer) {
    const indexVan = new Map(locaties.map((l, i) => [l.id, i]))
    for (const s of standen) {
      if (s.artikelnummer === nummer || !indexVan.has(s.locatieId)) continue
      const lengte = gemeenschappelijkBegin(nummer, s.artikelnummer)
      if (lengte > beste) {
        beste = lengte
        anker = indexVan.get(s.locatieId)
      }
    }
  }

  const leeg = locaties.map((l, i) => ({ ...l, i })).filter((l) => !bezet.has(l.id))
  if (anker >= 0) leeg.sort((a, b) => Math.abs(a.i - anker) - Math.abs(b.i - anker) || a.i - b.i)
  return leeg.slice(0, max).map(({ id, code }) => ({ id, code }))
}

// React-hook: lege locaties voor dit artikel, alleen als `actief` (het
// artikel ligt nog nergens).
export function useLegeLocaties(artikelnummer, actief) {
  const [suggesties, setSuggesties] = useState([])
  useEffect(() => {
    if (!actief || !artikelnummer) {
      setSuggesties([])
      return undefined
    }
    let bezig = true
    zoekLegeLocaties(artikelnummer)
      .then((lijst) => bezig && setSuggesties(lijst))
      .catch(() => bezig && setSuggesties([]))
    return () => {
      bezig = false
    }
  }, [artikelnummer, actief])
  return suggesties
}

// Na een boeking: deze locatie is niet meer leeg.
export function markeerBezet(locatieId) {
  cache?.bezet.add(locatieId)
}
