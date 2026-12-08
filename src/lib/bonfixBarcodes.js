// Bonfix-EAN → FMID-artikelnummer (BON…). Zelfde bron als
// scripts/importeer-bonfix-barcodes.mjs, zodat scannen ook werkt als de
// EAN nog niet op het artikel in Firestore staat.

import regels from '../../scripts/bonfix-barcodes.json'

const opEan = new Map()
for (const regel of regels) {
  const ean = String(regel.barcode || '').trim()
  const nummer = String(regel.artikelnummer || '').trim()
  if (ean && nummer) opEan.set(ean, nummer)
}

export function bonfixArtikelnummerVanBarcode(code) {
  return opEan.get(String(code || '').trim()) || null
}
