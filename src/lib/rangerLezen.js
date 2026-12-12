// Ranger 7000 op de seriële poort. Zelfde baud als de schaal nu staat
// (en als Controlsys): 19200 8N1. Elk commando eindigt op CR+LF.
// SNS 1 / SNS 2 schakelt het platform, IP leest het gewicht meteen.
export const RANGER_INSTELLING = { baudRate: 19200, dataBits: 8, stopBits: 1, parity: 'none' }
export const RANGER_ANTWOORD_MS = 2000

// Eén antwoordregel van de schaal. `OK!` hoort bij SNS, een regel met
// getallen bij IP. De IP-regel kan tarra (T), bruto (G) en het resultaat
// achter elkaar bevatten.
export function leesRangerRegel(regel) {
  const tekst = String(regel ?? '').trim()
  if (tekst === 'OK!') return { soort: 'ok', tekst }
  if (tekst === 'ES') return { soort: 'fout', tekst }
  const metingen = []
  for (const m of tekst.matchAll(/(-?\d+(?:\.\d+)?)\s*(kg|g|lb|oz|pcs)\s*([TGN])?/gi)) {
    metingen.push({
      tekst: m[1],
      waarde: Number(m[1]),
      eenheid: m[2].toLowerCase(),
      veld: m[3] ? m[3].toUpperCase() : null,
    })
  }
  if (metingen.length === 0) return { soort: 'onbekend', tekst }
  const status = (tekst.match(/\b(Accept|Under|Over)\b/i) || [])[1] || null
  const tarra = metingen.find((x) => x.veld === 'T') || null
  const bruto = metingen.find((x) => x.veld === 'G') || null
  const netto = [...metingen].reverse().find((x) => x.veld !== 'T' && x.veld !== 'G') || metingen.at(-1)
  return { soort: 'gewicht', tekst, status, tarra, bruto, netto }
}

export function toonMeting(meting) {
  if (!meting) return '—'
  const komma = meting.tekst.includes('.') ? meting.tekst.split('.')[1].length : 0
  const getal = meting.waarde.toLocaleString('nl-NL', {
    minimumFractionDigits: komma,
    maximumFractionDigits: komma,
    useGrouping: false,
  })
  return `${getal} ${meting.eenheid}`
}

// Leest CR/LF-regels van een al geopende seriële poort.
export function maakRegelStroom(port) {
  const decoder = new TextDecoder('ascii')
  let buffer = ''
  let wachtrij = []
  let wachter = null
  let timer = null
  let stop = false
  const reader = port.readable.getReader()

  const geef = (regel) => {
    if (!wachter) {
      wachtrij.push(regel)
      return
    }
    clearTimeout(timer)
    const klaar = wachter
    wachter = null
    timer = null
    klaar.resolve(regel)
  }

  const mislukt = (fout) => {
    if (!wachter) return
    clearTimeout(timer)
    const klaar = wachter
    wachter = null
    timer = null
    klaar.reject(fout)
  }

  const pomp = (async () => {
    try {
      while (!stop) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let einde
        while ((einde = buffer.indexOf('\n')) >= 0) {
          const regel = buffer.slice(0, einde).replace(/\r$/, '').trim()
          buffer = buffer.slice(einde + 1)
          if (regel) geef(regel)
        }
      }
      if (!stop) mislukt(new Error('dicht'))
    } catch {
      // reader.cancel() onderbreekt de lus bij het sluiten.
      if (!stop) mislukt(new Error('dicht'))
    }
  })()

  return {
    leeg() {
      wachtrij = []
    },
    volgende(ms = RANGER_ANTWOORD_MS) {
      if (wachtrij.length) return Promise.resolve(wachtrij.shift())
      return new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          wachter = null
          timer = null
          reject(new Error('timeout'))
        }, ms)
        wachter = { resolve, reject }
      })
    },
    async sluit() {
      stop = true
      mislukt(new Error('dicht'))
      await reader.cancel().catch(() => {})
      await pomp
    },
  }
}

export async function stuurRanger(port, commando) {
  const writer = port.writable.getWriter()
  try {
    await writer.write(new TextEncoder().encode(`${commando}\r\n`))
  } finally {
    writer.releaseLock()
  }
}
