// Lokale hulp op de pc met de labelprinter. De browser mag zelf geen printer
// kiezen, dus dit programmaatje stuurt het label naar de printer die in FMID
// is ingesteld (niet de standaardprinter van Windows).
//
// Start: npm run labelprinter  (of labelprinter-starten.cmd)
// Autostart na inloggen: labelprinter-autostart-installeren.cmd (eenmalig)
// Luistert alleen op deze pc: http://127.0.0.1:8791
//
// Toshiba B-472: "Toshiba B-472 (COM…)" gaat over RS-232 in Node (geen Python).
// ANBO (klassiek) → toshiba-label.mjs; andere Toshiba-PNG's → toshiba-png.mjs.
// Media 100×100, gap 5 mm, lint+sensor.

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SerialPort } from 'serialport'
import { drukKlassiek } from './toshiba-label.mjs'
import { drukPng } from './toshiba-png.mjs'

const POORT = 8791
const HOST = '127.0.0.1'
const TOSHIBA_PREFIX = 'Toshiba B-472 (COM'
const SCRIPT_MAP = dirname(fileURLToPath(import.meta.url))
// Labelfamilies die rechtstreeks uit labelgegevens naar de Toshiba gaan.
const SNELLE_FAMILIES = new Set(['klassiek'])

function instellingPad() {
  const basis = process.env.LOCALAPPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Local')
  return join(basis, 'FMID', 'labelprinter.json')
}

async function leesConfig() {
  try {
    return JSON.parse(await readFile(instellingPad(), 'utf8'))
  } catch {
    return {}
  }
}

async function leesInstelling() {
  const data = await leesConfig()
  return String(data.printer || '').trim()
}

async function schrijfInstelling(printer, extra = {}) {
  const pad = instellingPad()
  const huidig = await leesConfig()
  await mkdir(join(pad, '..'), { recursive: true })
  await writeFile(
    pad,
    JSON.stringify({ ...huidig, ...extra, printer }, null, 2),
    'utf8'
  )
}

async function schrijfConfig(extra) {
  const pad = instellingPad()
  const huidig = await leesConfig()
  await mkdir(join(pad, '..'), { recursive: true })
  await writeFile(pad, JSON.stringify({ ...huidig, ...extra }, null, 2), 'utf8')
}

function isToshiba(naam) {
  return /Toshiba B-472/i.test(String(naam || ''))
}

function isToshibaCom(naam) {
  return String(naam || '').startsWith(TOSHIBA_PREFIX)
}

function comUitNaam(naam) {
  const m = String(naam || '').match(/\(COM(\d+)\)/i)
  return m ? `COM${m[1]}` : ''
}

function toshibaNaam(com) {
  return `${TOSHIBA_PREFIX}${String(com).replace(/^COM/i, '')})`
}

// Windows PowerShell 5.1 (STA). Niet pwsh: System.Drawing print daar vaak niet.
function powershellPad() {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function korteFout(tekst, code) {
  const regel = String(tekst || '')
    .split(/\r?\n/)
    .map((r) => r.trim())
    .find((r) => r && !r.startsWith('+') && !r.startsWith('At line') && !r.startsWith('CategoryInfo') && !r.startsWith('FullyQualified'))
  return regel || `PowerShell stopte met code ${code}`
}

function powershell(script, env) {
  return new Promise((resolve, reject) => {
    const kind = spawn(
      powershellPad(),
      ['-NoProfile', '-STA', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, ...env }, windowsHide: true }
    )
    let uit = ''
    let fout = ''
    kind.stdout.on('data', (b) => {
      uit += b
    })
    kind.stderr.on('data', (b) => {
      fout += b
    })
    kind.on('error', reject)
    kind.on('close', (code) => {
      if (code === 0) resolve(uit.trim())
      else reject(new Error(korteFout(fout || uit, code)))
    })
  })
}

async function windowsPrinters() {
  const uit = await powershell(
    "Get-Printer | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress"
  )
  if (!uit) return []
  const data = JSON.parse(uit)
  return (Array.isArray(data) ? data : [data]).filter(Boolean)
}

async function serielePoorten() {
  try {
    const lijst = await SerialPort.list()
    return lijst.map((p) => p.path).filter((p) => /^COM\d+$/i.test(p))
  } catch {
    try {
      const uit = await powershell(
        `[System.IO.Ports.SerialPort]::GetPortNames() | ConvertTo-Json -Compress`
      )
      if (!uit) return []
      const data = JSON.parse(uit)
      return (Array.isArray(data) ? data : [data]).filter(Boolean)
    } catch {
      return []
    }
  }
}

/** USB-serieel komt soms pas seconden na inloggen. Wacht op de ingestelde COM. */
async function wachtOpCom(gewenst, maxMs = 45000) {
  const doel = String(gewenst || '').toUpperCase()
  const t0 = Date.now()
  let laatste = []
  while (Date.now() - t0 < maxMs) {
    laatste = await serielePoorten()
    if (!doel) return laatste
    if (laatste.some((c) => c.toUpperCase() === doel)) return laatste
    await new Promise((r) => setTimeout(r, 1000))
  }
  return laatste
}

async function printers() {
  const [win, config] = await Promise.all([windowsPrinters(), leesConfig()])
  const voorkeur = String(
    config.comPort || (config.anboPrinter && comUitNaam(config.anboPrinter)) || ''
  ).toUpperCase()
  const coms = await serielePoorten()
  const toshiba = []
  // Alleen USB-serialachtige poorten (COM1–COM19). Bluetooth is vaak COM20+.
  const kandidaten = coms.filter((c) => {
    const n = Number(String(c).replace(/COM/i, ''))
    return n > 0 && n < 20
  })
  for (const com of kandidaten) {
    toshiba.push(toshibaNaam(com))
  }
  // Ingestelde ANBO-COM tonen ook als de adapter nog niet is gezien (na herstart).
  if (voorkeur && !toshiba.some((n) => comUitNaam(n).toUpperCase() === voorkeur)) {
    toshiba.unshift(toshibaNaam(voorkeur))
  }
  return [...toshiba, ...win]
}

function mmNaarHi(mm) {
  return Math.round((Number(mm) || 0) / 25.4 * 100)
}

async function drukAfWindows({ printer, copies, pngPad, widthMm, heightMm }) {
  const n = Math.min(500, Math.max(1, Number(copies) || 1))
  const cfg = await leesConfig()
  const isToshiba = /Toshiba B-472 TEC/i.test(printer)
  // Toshiba: Seagull negeert vaak PaperSize/DrawImage-rect — transform in de bitmap bakken.
  const papierW = Number(cfg.papierBreedteMm) || (isToshiba ? 100 : widthMm) || 96
  const papierH = Number(cfg.papierHoogteMm) || (isToshiba ? 100 : heightMm) || 98
  const inhoudW = Number(cfg.inhoudBreedteMm) || (isToshiba ? 100 : widthMm) || 96
  const inhoudH = Number(cfg.inhoudHoogteMm) || (isToshiba ? 98 : heightMm) || 98
  // Positief offsetYMm = inhoud omhoog (witruimte onderaan in de bitmap).
  const shiftUpMm = Number(cfg.offsetYMm != null ? -cfg.offsetYMm : isToshiba ? 20 : 0)
  const shiftRightMm = Number(cfg.offsetXMm ?? 0)
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile($env:FMID_LABEL)
$dpi = 8.0
$cw = [int][Math]::Round([double]$env:FMID_PW_MM * $dpi)
$ch = [int][Math]::Round([double]$env:FMID_PH_MM * $dpi)
$iw = [int][Math]::Round([double]$env:FMID_IW_MM * $dpi)
$ih = [int][Math]::Round([double]$env:FMID_IH_MM * $dpi)
$ox = [int][Math]::Round([double]$env:FMID_OX_MM * $dpi)
$oy = [int][Math]::Round([double]$env:FMID_OY_MM * $dpi)
$canvas = New-Object System.Drawing.Bitmap $cw, $ch
$canvas.SetResolution(203, 203)
$g = [System.Drawing.Graphics]::FromImage($canvas)
$g.Clear([System.Drawing.Color]::White)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($src, $ox, $oy, $iw, $ih)
$g.Dispose()
$src.Dispose()
$tmp = [System.IO.Path]::ChangeExtension($env:FMID_LABEL, '.print.png')
$canvas.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose()
$global:FMID_IMG = [System.Drawing.Image]::FromFile($tmp)
$pd = New-Object System.Drawing.Printing.PrintDocument
$pd.PrinterSettings.PrinterName = $env:FMID_PRINTER
if (-not $pd.PrinterSettings.IsValid) { throw "Printer niet gevonden: $($env:FMID_PRINTER)" }
$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0,0,0,0)
$pd.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('FMID 100x100', [int]$env:FMID_W, [int]$env:FMID_H)
foreach ($ps in $pd.PrinterSettings.PaperSizes) {
  if ($ps.PaperName -match '100|4.?x.?4|100.?x.?100') {
    $pd.DefaultPageSettings.PaperSize = $ps
    break
  }
}
$pd.add_PrintPage({
  param($sender, $e)
  $e.Graphics.DrawImage($global:FMID_IMG, $e.PageBounds)
  $e.HasMorePages = $false
})
for ($i = 0; $i -lt [int]$env:FMID_KOPIEEN; $i++) { $pd.Print() }
$global:FMID_IMG.Dispose()
$pd.Dispose()
Remove-Item -Force $tmp -ErrorAction SilentlyContinue
`
  // oy: kleinere Y = hoger op het etiket. shiftUpMm>0 → oy negatief t.o.v. 0.
  const oyMm = -Math.max(0, shiftUpMm)
  await powershell(script, {
    FMID_LABEL: pngPad,
    FMID_PRINTER: printer,
    FMID_KOPIEEN: String(n),
    FMID_W: String(mmNaarHi(papierW)),
    FMID_H: String(mmNaarHi(papierH)),
    FMID_PW_MM: String(papierW),
    FMID_PH_MM: String(papierH),
    FMID_IW_MM: String(inhoudW),
    FMID_IH_MM: String(inhoudH),
    FMID_OX_MM: String(shiftRightMm),
    FMID_OY_MM: String(oyMm),
  })
}

function comFout(e) {
  const tekst = String(e?.message || e || '')
  if (/Access denied|Toegang|cannot open|busy|ENOENT|File not found|Unknown error code 31|calling "Open"|does not exist|bestaat niet/i.test(tekst)) {
    return new Error(
      'COM-poort niet bereikbaar (stekker, COM-nummer, of bezet door Windows-printer "Toshiba B-472 TEC"). Kies Toshiba B-472 (COMx) in Labels.'
    )
  }
  return e instanceof Error ? e : new Error(tekst || 'Afdrukken mislukt')
}

// PNG → LC-lijnen over RS-232 (SG faalt met SG ERROR op deze B-472).
async function drukAfToshibaCom({ printer, copies, pngPad, widthMm, heightMm }) {
  const cfg = await leesConfig()
  const com = comUitNaam(printer) || cfg.comPort || 'COM5'
  const baud = Number(cfg.baud || 19200)
  const stap = Number(cfg.stap || 2)
  try {
    const uit = await drukPng({
      pngPad,
      com,
      baud,
      copies,
      widthMm,
      heightMm,
      stap,
    })
    console.log(`ok job=${uit.job}B copies=${uit.copies} baud=${baud} send=${(uit.ms / 1000).toFixed(1)}s`)
  } catch (e) {
    throw comFout(e)
  }
  await schrijfInstelling(printer, { comPort: com, baud, stap })
}

// Label als gegevens → printerletters + lijnen over RS-232 (enkele seconden per label).
async function drukAfToshibaSnel({ printer, copies, label }) {
  const cfg = await leesConfig()
  const com = comUitNaam(printer) || cfg.comPort || 'COM5'
  const baud = Number(cfg.baud || 19200)
  try {
    const uit = await drukKlassiek({ label, com, baud, copies })
    console.log(`ok job=${uit.job}B copies=${uit.copies} baud=${uit.baud} send=${(uit.ms / 1000).toFixed(1)}s`)
  } catch (e) {
    throw comFout(e)
  }
  await schrijfConfig({ comPort: com, baud, anboPrinter: isToshibaCom(printer) ? printer : cfg.anboPrinter || '' })
}

async function drukAf({ printer, copies, pngBase64, widthMm, heightMm, label, familie }) {
  const gekozen = String(printer || '').trim() || (await leesInstelling())
  if (!gekozen) throw new Error('Geen printer vastgezet op deze pc')
  printer = gekozen
  if (label && SNELLE_FAMILIES.has(familie) && isToshiba(printer)) {
    await drukAfToshibaSnel({ printer, copies, label })
    return
  }
  const map = await mkdtemp(join(tmpdir(), 'fmid-label-'))
  const bestand = join(map, 'label.png')
  try {
    await writeFile(bestand, Buffer.from(pngBase64, 'base64'))
    if (isToshibaCom(printer)) {
      await drukAfToshibaCom({ printer, copies, pngPad: bestand, widthMm, heightMm })
    } else {
      await drukAfWindows({ printer, copies, pngPad: bestand, widthMm, heightMm })
    }
  } finally {
    await rm(map, { recursive: true, force: true })
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Private-Network': 'true',
}

function stuur(res, status, body) {
  const json = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(json),
    ...CORS,
  })
  res.end(json)
}

async function leesBody(req) {
  const stukken = []
  let totaal = 0
  for await (const stuk of req) {
    totaal += stuk.length
    if (totaal > 25 * 1024 * 1024) throw new Error('Label is te groot om te versturen')
    stukken.push(stuk)
  }
  return Buffer.concat(stukken).toString('utf8')
}

const server = createServer(async (req, res) => {
  req.on('error', (e) => {
    console.error('Verzoek afgebroken:', e.message)
  })
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }
  try {
    if (req.method === 'GET' && req.url.startsWith('/printers')) {
      const cfg = await leesConfig()
      stuur(res, 200, {
        printers: await printers(),
        printer: String(cfg.printer || '').trim(),
        anboPrinter: String(cfg.anboPrinter || '').trim(),
      })
      return
    }
    if (req.method === 'POST' && req.url.startsWith('/anbo-printer')) {
      const body = JSON.parse((await leesBody(req)) || '{}')
      const naam = String(body.printer || '').trim()
      if (naam) {
        if (!isToshiba(naam)) throw new Error('Kies voor ANBO-labels een Toshiba B-472')
        // COM-poort mag nog even ontbreken na herstart; naam Toshiba B-472 (COMx) is genoeg.
        if (!isToshibaCom(naam) && !(await printers()).includes(naam)) {
          throw new Error(`Printer niet gevonden op deze pc: ${naam}`)
        }
      }
      await schrijfConfig({
        anboPrinter: naam,
        baud: Number((await leesConfig()).baud) || 19200,
        ...(isToshibaCom(naam) ? { comPort: comUitNaam(naam) } : {}),
      })
      stuur(res, 200, { anboPrinter: naam })
      return
    }
    if (req.method === 'POST' && req.url.startsWith('/instelling')) {
      const body = JSON.parse((await leesBody(req)) || '{}')
      const naam = String(body.printer || '').trim()
      if (!naam) throw new Error('Kies een printer')
      const lijst = await printers()
      if (!lijst.includes(naam)) throw new Error(`Printer niet gevonden op deze pc: ${naam}`)
      const extra = isToshibaCom(naam) ? { comPort: comUitNaam(naam) } : {}
      await schrijfInstelling(naam, extra)
      stuur(res, 200, { printer: naam })
      return
    }
    if (req.method === 'POST' && req.url.startsWith('/print')) {
      const body = JSON.parse((await leesBody(req)) || '{}')
      console.log(`Afdrukken naar ${body.printer || '(vastgezet)'}…`)
      await drukAf(body)
      console.log('Afdrukken gelukt')
      stuur(res, 200, { ok: true })
      return
    }
    stuur(res, 404, { fout: 'Niet gevonden' })
  } catch (e) {
    console.error(e.message || e)
    if (!res.headersSent) stuur(res, 500, { fout: e.message || 'Afdrukken mislukt' })
  }
})

server.requestTimeout = 0
server.headersTimeout = 0
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`Poort ${POORT} is al in gebruik — de labelprinter draait waarschijnlijk al.`)
    process.exit(0)
  }
  console.error(e)
  process.exit(1)
})
async function start() {
  // Eerst luisteren: Zebra e.d. moeten meteen zichtbaar zijn. COM-wacht
  // gebeurde eerder vóór listen() → tot 45 s "geen printers" na herstart.
  await new Promise((resolve, reject) => {
    server.listen(POORT, HOST, (err) => (err ? reject(err) : resolve()))
  })
  console.log(`Labelprinter luistert op http://${HOST}:${POORT}`)
  console.log('Start automatisch na inloggen: scripts\\labelprinter-autostart-installeren.cmd')

  const cfg = await leesConfig()
  const voorkeur = String(cfg.comPort || (cfg.anboPrinter && comUitNaam(cfg.anboPrinter)) || '').toUpperCase()
  if (!voorkeur) return
  const maxMs = process.env.FMID_AUTOSTART === '1' ? 45000 : 3000
  console.log(`Controleren op ${voorkeur}…`)
  wachtOpCom(voorkeur, maxMs)
    .then((coms) => {
      if (coms.some((c) => c.toUpperCase() === voorkeur)) {
        console.log(`${voorkeur} gevonden.`)
      } else {
        console.log(
          `${voorkeur} nog niet gezien. Beschikbaar: ${coms.filter((c) => Number(c.replace(/\D/g, '')) < 20).join(', ') || '(geen)'}. Doorgaan.`
        )
      }
    })
    .catch((e) => console.error(e.message || e))
}

start().catch((e) => {
  console.error(e)
  process.exit(1)
})

process.on('uncaughtException', (e) => {
  console.error('Onverwachte fout:', e)
})
process.on('unhandledRejection', (e) => {
  console.error('Onverwachte fout:', e)
})
