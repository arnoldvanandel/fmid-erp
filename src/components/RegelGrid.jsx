import { useState } from 'react'

// Hulpmiddelen voor de bewerkbare regeltabellen (inkooporder, verkooporder),
// zodat ze zich hetzelfde gedragen als in Axapta.

// ↑/↓ in de regeltabel: naar dezelfde kolom op de regel erboven/eronder.
// Enter verlaat de cel, waardoor de wijziging wordt opgeslagen.
export function gridToets(e) {
  const { rij, kolom } = e.currentTarget.dataset
  if (e.key === 'Enter') {
    e.currentTarget.blur()
    return
  }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  // In de artikellijst van de nieuwe regel kiezen de pijltjes een suggestie.
  if (e.currentTarget.list) return
  const doel = Number(rij) + (e.key === 'ArrowUp' ? -1 : 1)
  const cel = e.currentTarget
    .closest('table')
    ?.querySelector(`[data-rij="${doel}"][data-kolom="${kolom}"]`)
  if (cel) {
    e.preventDefault()
    cel.focus()
    cel.select?.()
  }
}

// "1.900,50" -> 1900.5. Zonder komma geldt een punt als duizendtal-scheiding
// als het er zo uitziet ("1.900"), anders als decimaalteken ("0.05").
export function parseGetal(tekst) {
  const t = String(tekst).trim().replace(/\s/g, '')
  if (t === '') return ''
  let n
  if (t.includes(',')) n = Number(t.replace(/\./g, '').replace(',', '.'))
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) n = Number(t.replace(/\./g, ''))
  else n = Number(t)
  return Number.isFinite(n) ? n : null
}

// Rekensom zoals "12,50 * 1,15 + 3" of "=(100+20)/4" -> getal. Getallen in
// dezelfde notatie als parseGetal; bewerkingen + - * / (ook x en ×) en haakjes.
// Geen eval: een kleine parser, zodat er alleen gerekend kan worden.
// Geeft '' bij lege invoer en null als het geen geldige som is.
export function berekenSom(tekst) {
  const t = String(tekst).trim().replace(/^=/, '').replace(/\s/g, '')
  if (t === '') return ''
  const tokens = t.match(/[\d.,]+|[-+*/x×:()]/gi)
  if (!tokens || tokens.join('') !== t) return null
  let pos = 0
  const kijk = () => tokens[pos]

  function getal() {
    const tok = tokens[pos++]
    if (tok === '(') {
      const n = som()
      if (tokens[pos++] !== ')') throw new Error()
      return n
    }
    if (tok === '-') return -getal()
    if (tok === '+') return getal()
    const n = tok == null ? null : parseGetal(tok)
    if (n === null || n === '') throw new Error()
    return n
  }
  function product() {
    let n = getal()
    while (['*', '/', 'x', 'X', '×', ':'].includes(kijk())) {
      const op = tokens[pos++]
      const rechts = getal()
      n = op === '/' || op === ':' ? n / rechts : n * rechts
    }
    return n
  }
  function som() {
    let n = product()
    while (kijk() === '+' || kijk() === '-') {
      const op = tokens[pos++]
      const rechts = product()
      n = op === '+' ? n + rechts : n - rechts
    }
    return n
  }

  try {
    const n = som()
    if (pos !== tokens.length || !Number.isFinite(n)) return null
    // Afronden op 6 decimalen tegen 0,1+0,2 = 0,30000000000000004.
    return Math.round(n * 1e6) / 1e6
  } catch {
    return null
  }
}

// Getalcel zoals in Axapta: toont "1.900,00", bij het bewerken het kale getal.
// Met `rekenen` mag je ook een rekensom invullen; de uitkomst wordt het getal.
export function GetalCel({ value, decimalen = 2, maxDecimalen = decimalen, onCommit, rij, kolom, rekenen = false }) {
  const [bewerken, setBewerken] = useState(null)
  const leeg = value === '' || value == null
  const weergave = leeg
    ? ''
    : Number(value).toLocaleString('nl-NL', { minimumFractionDigits: decimalen, maximumFractionDigits: maxDecimalen })

  return (
    <input
      type="text"
      inputMode={rekenen ? 'text' : 'decimal'}
      title={rekenen ? 'Vul een getal of een rekensom in, bijv. 12,50 * 1,15 + 3' : undefined}
      data-rij={rij}
      data-kolom={kolom}
      value={bewerken ?? weergave}
      onFocus={(e) => {
        setBewerken(leeg ? '' : String(value).replace('.', ','))
        const el = e.currentTarget
        // select() zet de focus terug; niet doen als de cel al verlaten is (snel Enter).
        setTimeout(() => document.activeElement === el && el.select(), 0)
      }}
      onChange={(e) => setBewerken(e.target.value)}
      onBlur={() => {
        const n = (rekenen ? berekenSom : parseGetal)(bewerken ?? '')
        setBewerken(null)
        if (n !== null) onCommit(n)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setBewerken(leeg ? '' : String(value).replace('.', ','))
          return
        }
        gridToets(e)
      }}
    />
  )
}
