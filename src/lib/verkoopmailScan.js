import { doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import { app, db } from '../firebase'

// Scan van de verkoopmail (functions/verkoopmail.js). De app start de scan,
// toont de uitkomst en zet bestellingen op Afgehandeld; lezen en vergelijken
// gebeurt op de server. Een scan met veel nieuwe mail duurt enkele minuten.
//
// Zolang de scan via Claude op een pc loopt (mailproef/scan.mjs), werken de knop
// Nu scannen en de schakelaar niet en zijn ze verborgen. Zet dit op true zodra
// de Cloud Functions live staan.
export const SCAN_IN_CLOUD = false

const scanNu = httpsCallable(getFunctions(app, 'europe-west1'), 'scanVerkoopmailNu', { timeout: 9 * 60 * 1000 })

export async function scanVerkoopmail() {
  return (await scanNu()).data
}

export async function zetAfgehandeld(mailIds, afgehandeld, gebruiker) {
  const batch = writeBatch(db)
  for (const id of mailIds) {
    batch.update(doc(db, 'verkoopmails', id), {
      afgehandeld,
      afgehandeldDoor: afgehandeld ? gebruiker || '' : '',
      afgehandeldOp: afgehandeld ? serverTimestamp() : null,
    })
  }
  await batch.commit()
}

export async function zetAutomatischScannen(actief, gebruiker) {
  await setDoc(
    doc(db, 'instellingen', 'verkoopmail'),
    { actief, gewijzigdDoor: gebruiker || '', gewijzigdOp: serverTimestamp() },
    { merge: true }
  )
}
