import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions'
import { app } from '../firebase'

// Rol "leverancier": de toeleverancier (bijv. Avres) leest en meldt alles via
// de Cloud Functions in functions/leverancier.js; Firestore zelf is dicht.
const functions = getFunctions(app, 'europe-west1')
if (import.meta.env.VITE_EMULATOR === '1') connectFunctionsEmulator(functions, '127.0.0.1', 5001)

const ordersOphalen = httpsCallable(functions, 'leverancierOrders')
const gereedMelden = httpsCallable(functions, 'meldGereed')

// { orders: [{ id, ordernummer, besteldatum, regels: [...] }], artikelen: [{ artikelnummer, naam, labels }] }
export async function haalLeverancierOrdersOp() {
  const { data } = await ordersOphalen()
  return data
}

export async function meldRegelGereed(regelId, gereed) {
  const { data } = await gereedMelden({ regelId, gereed })
  return data
}
