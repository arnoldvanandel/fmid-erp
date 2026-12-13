import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { rangerOndersteund, useRanger } from '../../lib/useRanger'
import { toonMeting } from '../../lib/rangerLezen'
import {
  VERPAKKINGSMATERIALEN,
  leesMateriaalKg,
  slaVerpakkingsmateriaalOp,
  useVerpakkingsmateriaal,
} from '../../lib/verpakkingsmateriaal'
import './montage.css'

function gewichtTekst(kg) {
  if (kg == null) return 'Nog niet gewogen'
  if (kg < 1) {
    return `${(kg * 1000).toLocaleString('nl-NL', { maximumFractionDigits: 2, useGrouping: false })} g`
  }
  return `${kg.toLocaleString('nl-NL', { minimumFractionDigits: 3, maximumFractionDigits: 3, useGrouping: false })} kg`
}

export default function Verpakkingsmateriaal() {
  const { profile } = useAuth()
  const gebruiker = profile?.naam || profile?.email || ''
  const { materiaal, loading } = useVerpakkingsmateriaal()
  const [platform, setPlatform] = useState(2)
  const ranger = useRanger(platform)
  const [bezig, setBezig] = useState(null)
  const [fout, setFout] = useState(null)
  const [melding, setMelding] = useState(null)

  async function bewaar(veld) {
    const kg = ranger.meting?.kg
    if (!(kg > 0)) {
      setFout('Leg het lege materiaal op de weegschaal.')
      return
    }
    setBezig(veld)
    setFout(null)
    setMelding(null)
    try {
      await slaVerpakkingsmateriaalOp({ [veld]: kg }, gebruiker)
      setMelding(`${VERPAKKINGSMATERIALEN.find((m) => m.veld === veld)?.label || 'Materiaal'} opgeslagen: ${gewichtTekst(kg)}.`)
    } catch (e) {
      setFout(e.message || 'Opslaan mislukt.')
    } finally {
      setBezig(null)
    }
  }

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Verpakkingsmateriaal</h1>
          <div className="page-header-sub">
            Vaste gewichten van zakjes, de standaard bruine doos en de omdoos voor het inpakken
          </div>
        </div>
        <div className="montage-schaal">
          <Link to="/montage" className="btn btn-secondary">
            Naar montage
          </Link>
          <label className="montage-platform">
            Platform
            <select value={platform} onChange={(e) => setPlatform(Number(e.target.value))}>
              <option value={1}>1 (klein)</option>
              <option value={2}>2 (groot)</option>
            </select>
          </label>
          {!rangerOndersteund ? null : ranger.verbonden ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={ranger.verbreek}>
              Weegschaal loskoppelen
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" onClick={ranger.verbind}>
              Weegschaal verbinden
            </button>
          )}
        </div>
      </div>

      {!rangerOndersteund && (
        <div className="banner banner-warning">Deze browser kan geen weegschaal lezen. Gebruik Chrome of Edge.</div>
      )}
      {ranger.fout && <div className="banner banner-warning">{ranger.fout}</div>}
      {fout && <div className="banner banner-danger">{fout}</div>}
      {melding && <div className="banner banner-info">{melding}</div>}

      <div className="card card-pad montage-gewicht" style={{ marginBottom: 16 }}>
        <span>Op de schaal</span>
        <strong>{ranger.meting ? toonMeting(ranger.meting.weergave) : '—'}</strong>
        {ranger.meting && !ranger.meting.stabiel && <span className="badge badge-warning">beweegt</span>}
      </div>

      <div className="card card-pad">
        <p className="hint" style={{ marginBottom: 16 }}>
          Leg één leeg zakje of één lege doos op de schaal en klik op Opslaan. Montage en het inpakken met scan
          gebruiken deze gewichten automatisch. Weeg de omdoos op het platform van het inpakstation.
        </p>
        {loading ? (
          <p className="hint">Laden…</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Materiaal</th>
                <th>Gewicht</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {VERPAKKINGSMATERIALEN.map((item) => {
                const kg = leesMateriaalKg(materiaal, item.veld)
                return (
                  <tr key={item.id}>
                    <td>{item.label}</td>
                    <td>{gewichtTekst(kg)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={bezig != null || !(ranger.meting?.kg > 0)}
                        onClick={() => bewaar(item.veld)}
                      >
                        {bezig === item.veld ? 'Opslaan…' : 'Opslaan vanaf schaal'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
