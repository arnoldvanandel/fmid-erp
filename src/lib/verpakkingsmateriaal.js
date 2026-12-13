// Vaste gewichten van zakjes, de standaard doos (montage) en de omdoos (inpakken).
// Eén document: instellingen/verpakkingsmateriaal.
import { useEffect, useState } from 'react'
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore'
import { db } from '../firebase'

export const VERPAKKINGSMATERIAAL_ID = 'verpakkingsmateriaal'

export const VERPAKKINGSMATERIALEN = [
  { id: 'kleinZakje', label: 'Klein zakje', veld: 'kleinZakjeKg' },
  { id: 'grootZakje', label: 'Groot zakje', veld: 'grootZakjeKg' },
  { id: 'bruineDoos', label: 'Standaard bruine doos', veld: 'bruineDoosKg' },
  { id: 'omdoos', label: 'Omdoos (inpakstation)', veld: 'omdoosKg' },
]

function kilo(waarde) {
  const n = Number(waarde)
  return Number.isFinite(n) && n > 0 ? n : null
}

export function leesMateriaalKg(materiaal, veld) {
  return kilo(materiaal?.[veld])
}

// Tarra van het zakje bij soort 'klein' of 'groot'.
export function tarraZakVanMateriaal(materiaal, soortZak) {
  if (soortZak === 'klein') return leesMateriaalKg(materiaal, 'kleinZakjeKg')
  if (soortZak === 'groot') return leesMateriaalKg(materiaal, 'grootZakjeKg')
  return null
}

export function tarraDoosVanMateriaal(materiaal) {
  return leesMateriaalKg(materiaal, 'bruineDoosKg')
}

// Lege omdoos bij het inpakken met scan + weegschaal.
export function omdoosVanMateriaal(materiaal) {
  return leesMateriaalKg(materiaal, 'omdoosKg')
}

export function useVerpakkingsmateriaal() {
  const [materiaal, setMateriaal] = useState({})
  const [loading, setLoading] = useState(true)

  useEffect(
    () =>
      onSnapshot(
        doc(db, 'instellingen', VERPAKKINGSMATERIAAL_ID),
        (snap) => {
          setMateriaal(snap.data() || {})
          setLoading(false)
        },
        () => setLoading(false)
      ),
    []
  )

  return { materiaal, loading }
}

export async function slaVerpakkingsmateriaalOp(updates, gebruiker) {
  const data = { gewijzigdDoor: gebruiker || '', gewijzigdOp: serverTimestamp() }
  for (const item of VERPAKKINGSMATERIALEN) {
    if (!(item.veld in updates)) continue
    const kg = kilo(updates[item.veld])
    data[item.veld] = kg
  }
  await setDoc(doc(db, 'instellingen', VERPAKKINGSMATERIAAL_ID), data, { merge: true })
}
