// Volledig ANBO-proeflabel (met foto en streepjescode) naar de Toshiba.
// Gebruik: node scripts/toshiba-anbotest.mjs COM5 19200
import { drukKlassiek } from './toshiba-label.mjs'

const com = process.argv[2] || 'COM5'
const baud = Number(process.argv[3]) || 19200

const label = {
  type: 'PROEF',
  artNr: 'A108',
  aantal: '25',
  foto: 'A108.jpg',
  barcode: '8718104170902',
  nl1: 'Proeflabel',
  nl2: 'FMID labelprinter',
  en1: 'Test label',
  en2: '',
  de1: 'Testetikett',
  de2: '',
}

try {
  const uit = await drukKlassiek({ label, com, baud, copies: 1 })
  console.log(`ANBO-proef verstuurd: ${uit.job} bytes in ${(uit.ms / 1000).toFixed(1)} s op ${com} ${baud}.`)
} catch (e) {
  console.error(`Fout: ${e.message || e}`)
  process.exit(1)
}
