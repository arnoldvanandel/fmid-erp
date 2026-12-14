// Seriële I/O naar Toshiba B-472 (RS-232), zonder Python.
// Verzenden gaat via toshiba-com.ps1 (.NET SerialPort van Windows): de native
// Node-module bleef op de magazijn-pc halverwege grote jobs hangen, waarna de
// printer "LC;….?" toonde. Kleine jobs gingen wel goed.
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PS1 = join(dirname(fileURLToPath(import.meta.url)), 'toshiba-com.ps1')

export function esc(cmd) {
  return Buffer.concat([Buffer.from([0x1b]), Buffer.from(String(cmd), 'latin1'), Buffer.from([0x0a, 0x00])])
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function comNaam(com) {
  const s = String(com || 'COM5').toUpperCase()
  return /^COM\d+$/.test(s) ? s : `COM${s.replace(/\D/g, '') || '5'}`
}

// Eén job tegelijk per pc: een tweede klik mag de poort niet bezet vinden.
let rij = Promise.resolve()

function draaiPowershell(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS1, ...args], {
      windowsHide: true,
    })
    let uit = ''
    let fout = ''
    p.stdout.on('data', (d) => (uit += d))
    p.stderr.on('data', (d) => (fout += d))
    p.on('error', reject)
    p.on('close', (code) => {
      if (code === 0) resolve(uit.trim())
      else reject(new Error((fout || uit).trim() || `COM-verzending mislukt (code ${code})`))
    })
  })
}

async function verstuur(com, baud, job) {
  const map = await mkdtemp(join(tmpdir(), 'fmid-tpcl-'))
  const bestand = join(map, 'job.bin')
  try {
    await writeFile(bestand, job)
    const t0 = Date.now()
    await draaiPowershell(['-Com', comNaam(com), '-Bestand', bestand, '-Baud', String(Number(baud) || 19200)])
    return { bytes: job.length, ms: Date.now() - t0 }
  } finally {
    await rm(map, { recursive: true, force: true })
  }
}

export function stuurJob(com, baud, job) {
  const klaar = rij.then(() => verstuur(com, baud, job))
  rij = klaar.catch(() => {})
  return klaar
}
