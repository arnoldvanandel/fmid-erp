import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import AantalInput from '../../components/AantalInput'
import BarcodeCamera, { cameraBeschikbaar, CameraIcoon } from '../../components/BarcodeCamera'
import LocatieKiezer from '../../components/LocatieKiezer'
import { useAuth } from '../../contexts/AuthContext'
import { haalArtikelOpBarcode } from '../../lib/artikelZoeken'
import { formatNumber } from '../../lib/format'
import { markeerBezet } from '../../lib/legeLocaties'
import { haalLocatieOpCode } from '../../lib/locatieZoeken'
import { evalueerAantal, isVerzamellocatie } from '../../lib/magazijnInvoer'
import { boekVoorraadMutatie, haalStandenVanArtikel } from '../../lib/voorraad'

// Een aantal van 8 of meer cijfers is vrijwel zeker een barcode die per
// ongeluk in het aantalveld is gescand.
const MAX_AANTAL = 9999999

function toon(n) {
  return formatNumber(n, Number.isInteger(n) ? 0 : 2)
}

// Eenvoudig inboeken: artikel scannen, aantal, locatie, klaar. Voor verdelen
// over meerdere locaties of rekenen met dozen is er OpVoorraadMobiel.
export default function Inboeken() {
  const { profile } = useAuth()
  const [artikel, setArtikel] = useState(null)
  const [code, setCode] = useState('')
  const [aantal, setAantal] = useState('')
  const [locatie, setLocatie] = useState('')
  const [camera, setCamera] = useState(null) // null | 'artikel' | 'locatie'
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)
  const [melding, setMelding] = useState(null)
  const codeRef = useRef(null)
  // Sommige scanners sturen twee keer enter; de ref blokkeert de tweede meteen.
  const bezigRef = useRef(false)

  useEffect(() => {
    document.title = 'Inboeken'
  }, [])

  // Ligt het artikel op precies één locatie, dan staat die alvast ingevuld.
  useEffect(() => {
    if (!artikel) {
      codeRef.current?.focus()
      return undefined
    }
    let actief = true
    haalStandenVanArtikel(artikel.id)
      .then((standen) => {
        const plekken = standen.filter((s) => !isVerzamellocatie(s.locatieCode))
        if (actief && plekken.length === 1) setLocatie((huidig) => huidig || plekken[0].locatieCode)
      })
      .catch(() => {
        // Alleen een voorstel; de locatie is ook gewoon te scannen.
      })
    return () => {
      actief = false
    }
  }, [artikel])

  async function voerUit(actie) {
    if (bezigRef.current) return
    bezigRef.current = true
    setBezig(true)
    setFout(null)
    try {
      await actie()
    } catch (err) {
      setFout(err.message)
    } finally {
      bezigRef.current = false
      setBezig(false)
    }
  }

  function opnieuw() {
    setArtikel(null)
    setCode('')
    setAantal('')
    setLocatie('')
    setFout(null)
  }

  function zoekArtikel(waarde) {
    const gescand = String(waarde || '').trim()
    if (!gescand) return
    setMelding(null)
    voerUit(async () => {
      const gevonden = await haalArtikelOpBarcode(gescand)
      if (!gevonden) {
        // Leegmaken, anders plakt de volgende scan achter deze code.
        setCode('')
        codeRef.current?.focus()
        throw new Error(`Geen artikel gevonden met code "${gescand}".`)
      }
      setCode('')
      setArtikel(gevonden)
    })
  }

  function boek(e) {
    e.preventDefault()
    voerUit(async () => {
      const n = evalueerAantal(aantal)
      if (!Number.isFinite(n) || n <= 0) throw new Error('Vul een aantal in.')
      if (n > MAX_AANTAL) throw new Error('Dit aantal lijkt op een barcode. Vul het aantal opnieuw in.')
      const locatieCode = locatie.trim().toUpperCase()
      if (!locatieCode) throw new Error('Scan of typ een locatie.')
      if (isVerzamellocatie(locatieCode)) {
        throw new Error(`Locatie ${locatieCode} is de verzamellocatie en kan hier niet gekozen worden.`)
      }
      const plek = await haalLocatieOpCode(locatieCode)
      if (!plek) throw new Error(`Locatie "${locatieCode}" bestaat niet.`)
      await boekVoorraadMutatie({
        artikelId: artikel.id,
        locatieId: plek.id,
        type: 'in',
        aantal: n,
        reden: 'Op voorraad gezet',
        bron: 'opvoorraad',
        gebruiker: profile?.naam || profile?.email,
      })
      markeerBezet(plek.id)
      setMelding(`${toon(n)} × ${artikel.artikelnummer} ingeboekt op ${plek.code}.`)
      opnieuw()
    })
  }

  function cameraKnop(doel, label) {
    if (!cameraBeschikbaar()) return null
    return (
      <button type="button" className="artikel-scan-knop" onClick={() => setCamera(doel)} disabled={bezig} aria-label={label} title={label}>
        <CameraIcoon />
      </button>
    )
  }

  return (
    <div className="pick-mobiel opv">
      <header className="pick-mobiel-kop">
        <Link to="/voorraad">Stoppen</Link>
        <div className="pick-mobiel-kop-midden">
          <strong>Inboeken</strong>
        </div>
        <div className="pick-mobiel-teller" />
      </header>

      <div className="pick-mobiel-inhoud">
        {fout && <div className="banner banner-danger">{fout}</div>}
        {melding && !artikel && <div className="banner banner-info">{melding}</div>}

        {!artikel ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              zoekArtikel(code)
            }}
          >
            <div className="field">
              <label htmlFor="inboek-code">Artikel</label>
              <div className="artikel-met-scan">
                <input
                  id="inboek-code"
                  ref={codeRef}
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Scan het artikel"
                  autoComplete="off"
                  autoFocus
                  enterKeyHint="search"
                />
                {cameraKnop('artikel', 'Scan artikel met camera')}
              </div>
            </div>
          </form>
        ) : (
          <form id="inboek-form" className="opv-form" onSubmit={boek}>
            <div className="opv-artikel">
              <div className="pick-mobiel-label">Artikel</div>
              <div className="pick-mobiel-artikel">{artikel.artikelnummer}</div>
            </div>
            {artikel.geblokkeerd && <div className="banner banner-warning">Dit artikel is geblokkeerd.</div>}

            <div className="field">
              <label htmlFor="inboek-aantal">Aantal</label>
              <AantalInput
                id="inboek-aantal"
                type="text"
                value={aantal}
                onValue={setAantal}
                inputMode="decimal"
                enterKeyHint="next"
                autoFocus
                onKeyDown={(e) => {
                  // Enter gaat door naar de locatie en boekt nog niet.
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  document.getElementById('inboek-locatie')?.focus()
                }}
              />
            </div>

            <div className="field">
              <label htmlFor="inboek-locatie">Locatie</label>
              <div className="artikel-met-scan">
                <LocatieKiezer
                  id="inboek-locatie"
                  value={locatie}
                  onChange={setLocatie}
                  placeholder="Scan of typ de locatie"
                  enterKeyHint="done"
                  // Een scan vervangt zo de locatie die er al stond.
                  onFocus={(e) => e.target.select()}
                />
                {cameraKnop('locatie', 'Scan locatie met camera')}
              </div>
            </div>
          </form>
        )}
      </div>

      {artikel && (
        <footer className="pick-mobiel-voet">
          <div className="pick-mobiel-voet-acties">
            <button type="button" className="btn btn-secondary pick-mobiel-overslaan" onClick={opnieuw} disabled={bezig}>
              Annuleren
            </button>
            <button type="submit" form="inboek-form" className="btn btn-primary pick-mobiel-gepikt" disabled={bezig}>
              {bezig ? 'Bezig…' : 'Inboeken'}
            </button>
          </div>
        </footer>
      )}

      {camera && (
        <BarcodeCamera
          onCode={(gescand) => {
            setCamera(null)
            if (camera === 'artikel') zoekArtikel(gescand)
            else setLocatie(String(gescand).trim().toUpperCase())
          }}
          onSluiten={() => setCamera(null)}
        />
      )}
    </div>
  )
}
