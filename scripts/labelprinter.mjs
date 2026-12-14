// Lokale hulp op de pc met de labelprinter. De browser mag zelf geen printer
// kiezen, dus dit programmaatje stuurt het label naar de printer die in FMID
// is ingesteld (niet de standaardprinter van Windows).
//
// Start: npm run labelprinter  (of labelprinter-starten.cmd)
// Autostart na inloggen: labelprinter-autostart-installeren.cmd (eenmalig)
// Luistert alleen op deze pc: http://127.0.0.1:8791
//
// Toshiba B-472: als er geen Windows-TPCL-driver is, verschijnt
// "Toshiba B-472 (COM…)". PNG gaat via toshiba-com-print.py als LC-lijnen
// (SG geeft SG ERROR op deze printer). Media 100×100, gap 5 mm, lint+sensor.

import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const POORT = 8791
const HOST = '127.0.0.1'
const TOSHIBA_PREFIX = 'Toshiba B-472 (COM'
const SCRIPT_MAP = dirname(fileURLToPath(import.meta.url))
const TOSHIBA_PRINT = join(SCRIPT_MAP, 'toshiba-com-print.py')
const TOSHIBA_LABEL = join(SCRIPT_MAP, 'toshiba-label.py')
// Labelfamilies die toshiba-label.py met printerletters kan afdrukken.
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
  const uit = await powershell(
    `[System.IO.Ports.SerialPort]::GetPortNames() | ConvertTo-Json -Compress`
  )
  if (!uit) return []
  const data = JSON.parse(uit)
  return (Array.isArray(data) ? data : [data]).filter(Boolean)
}

async function printers() {
  const [win, coms, config] = await Promise.all([
    windowsPrinters(),
    serielePoorten(),
    leesConfig(),
  ])
  const voorkeur = String(config.comPort || 'COM5').toUpperCase()
  const toshiba = []
  const gekozen = coms.find((c) => c.toUpperCase() === voorkeur) || coms.find((c) => /^COM\d+$/i.test(c))
  // Alleen USB-serialachtige poorten tonen (geen Bluetooth COM20+ als enige optie).
  const kandidaten = coms.filter((c) => {
    const n = Number(String(c).replace(/COM/i, ''))
    return n > 0 && n < 20
  })
  for (const com of kandidaten.length ? kandidaten : gekozen ? [gekozen] : []) {
    toshiba.push(toshibaNaam(com))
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

function pythonPad() {
  return process.env.FMID_PYTHON || 'python'
}

function runPython(args) {
  return new Promise((resolve, reject) => {
    const kind = spawn(pythonPad(), args, { windowsHide: true })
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
      if (code === 0) resolve((uit || fout).trim())
      else {
        const tekst = (fout || uit).trim()
        console.error(tekst || `Python stopte met code ${code}`)
        if (/Access is denied|PermissionError|could not open port/i.test(tekst)) {
          reject(
            new Error(
              'COM-poort bezet (vaak door Windows-printer "Toshiba B-472 TEC"). Kies in Labels die Windows-printer i.p.v. "Toshiba B-472 (COM5)".'
            )
          )
        } else {
          reject(new Error(korteFout(tekst, code)))
        }
      }
    })
  })
}

// PNG → LC-lijnen over RS-232 (SG faalt met SG ERROR op deze B-472).
async function drukAfToshibaCom({ printer, copies, pngPad, widthMm, heightMm }) {
  const com = comUitNaam(printer) || (await leesConfig()).comPort || 'COM5'
  const n = Math.min(500, Math.max(1, Number(copies) || 1))
  const wMm = Number(widthMm) || 96
  const hMm = Number(heightMm) || 98
  const cfg = await leesConfig()
  const baud = String(cfg.baud || 9600)
  const stap = String(cfg.stap || 2) // 1=scherp, 2=normaal, 3=snel
  const uit = await runPython([
    TOSHIBA_PRINT,
    '--com',
    com,
    '--png',
    pngPad,
    '--copies',
    String(n),
    '--width-mm',
    String(wMm),
    '--height-mm',
    String(hMm),
    '--baud',
    baud,
    '--stap',
    stap,
  ])
  if (uit) console.log(uit)
  await schrijfInstelling(printer, { comPort: com, baud: Number(baud), stap: Number(stap) })
}

// Label als gegevens → printerletters + lijnen over RS-232 (enkele seconden per label).
async function drukAfToshibaSnel({ printer, copies, label }) {
  const cfg = await leesConfig()
  const com = comUitNaam(printer) || cfg.comPort || 'COM5'
  const n = Math.min(500, Math.max(1, Number(copies) || 1))
  const baud = String(cfg.baud || 19200)
  const map = await mkdtemp(join(tmpdir(), 'fmid-label-'))
  const bestand = join(map, 'label.json')
  try {
    await writeFile(bestand, JSON.stringify(label), 'utf8')
    const uit = await runPython([TOSHIBA_LABEL, '--json', bestand, '--com', com, '--baud', baud, '--copies', String(n)])
    if (uit) console.log(uit)
  } finally {
    await rm(map, { recursive: true, force: true })
  }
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
        if (!(await printers()).includes(naam)) throw new Error(`Printer niet gevonden op deze pc: ${naam}`)
      }
      await schrijfConfig({ anboPrinter: naam, ...(isToshibaCom(naam) ? { comPort: comUitNaam(naam) } : {}) })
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
server.listen(POORT, HOST, () => {
  console.log(`Labelprinter luistert op http://${HOST}:${POORT}`)
  console.log('Laat dit venster open zolang je labels afdrukt.')
})

process.on('uncaughtException', (e) => {
  console.error('Onverwachte fout:', e)
})
process.on('unhandledRejection', (e) => {
  console.error('Onverwachte fout:', e)
})
