// Proeflabel met alleen tekst, om de juiste baudrate van de Toshiba te vinden.
// Gebruik: node scripts/toshiba-baudtest.mjs COM5 19200
import { esc, stuurJob } from './toshiba-com.mjs'

const com = process.argv[2] || 'COM5'
const baud = Number(process.argv[3]) || 19200

const job = Buffer.concat([
  esc('D1050,1000,1000'),
  esc('AY;+07,0'),
  esc('C'),
  esc(`PC000;0100,0300,2,2,J,00,B=TEST ${baud}`),
  esc(`PC001;0100,0500,2,2,J,00,B=${com} OK`),
  esc('XS;I,0001,0002C3200'),
])

try {
  const uit = await stuurJob(com, baud, job)
  console.log(`Verstuurd naar ${com} op ${baud} baud (${uit.bytes} bytes, ${uit.ms} ms).`)
} catch (e) {
  console.error(`Fout op ${com}: ${e.message || e}`)
  process.exit(1)
}
