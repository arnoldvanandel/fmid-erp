import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCollection } from '../../hooks/useCollection'
import { formatDateTime } from '../../lib/format'
import {
  isoWeekLabel,
  isoWeekSleutel,
  sorteerInpaksessies,
} from '../../lib/inpaksessies'

export default function Inpaksessies() {
  const { data, loading, error } = useCollection('inpaksessies', {
    orderByField: 'afgeslotenOp',
    orderDirection: 'desc',
  })
  const [week, setWeek] = useState('')
  const [artikel, setArtikel] = useState('')
  const [sortering, setSortering] = useState('nieuwste')

  const weken = useMemo(() => {
    const set = new Set()
    for (const s of data) {
      const w = isoWeekSleutel(s.afgeslotenOp)
      if (w) set.add(w)
    }
    return [...set].sort((a, b) => b.localeCompare(a))
  }, [data])

  const gefilterd = useMemo(() => {
    const zoek = artikel.trim().toLowerCase()
    const lijst = data.filter((s) => {
      if (week && isoWeekSleutel(s.afgeslotenOp) !== week) return false
      if (!zoek) return true
      const hay = `${s.artikelnummer || ''} ${s.artikelnaam || ''}`.toLowerCase()
      return hay.includes(zoek)
    })
    return sorteerInpaksessies(lijst, sortering)
  }, [data, week, artikel, sortering])

  const totalen = useMemo(
    () =>
      gefilterd.reduce(
        (t, s) => ({
          dozen: t.dozen + (Number(s.dozen) || 0),
          stuks: t.stuks + (Number(s.stuks) || 0),
          sessies: t.sessies + 1,
        }),
        { dozen: 0, stuks: 0, sessies: 0 }
      ),
    [gefilterd]
  )

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Montage sessies</h1>
          <div className="page-header-sub">Afgesloten montagesessies per artikel, met datum en tijd</div>
        </div>
        <Link to="/montage" className="btn btn-secondary">
          Naar montage
        </Link>
      </div>

      {error && <div className="banner banner-danger">{error}</div>}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="field-row" style={{ alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
          <div className="field" style={{ marginBottom: 0, minWidth: 180 }}>
            <label htmlFor="inpaksessie-week">Week</label>
            <select id="inpaksessie-week" value={week} onChange={(e) => setWeek(e.target.value)}>
              <option value="">Alle weken</option>
              {weken.map((w) => (
                <option key={w} value={w}>
                  {isoWeekLabel(w)}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ marginBottom: 0, flex: '1 1 220px' }}>
            <label htmlFor="inpaksessie-artikel">Artikel</label>
            <input
              id="inpaksessie-artikel"
              type="text"
              value={artikel}
              onChange={(e) => setArtikel(e.target.value)}
              placeholder="Artikelnummer of naam"
              autoComplete="off"
            />
          </div>
          <div className="field" style={{ marginBottom: 0, minWidth: 180 }}>
            <label htmlFor="inpaksessie-sorteer">Sorteren</label>
            <select id="inpaksessie-sorteer" value={sortering} onChange={(e) => setSortering(e.target.value)}>
              <option value="nieuwste">Nieuwste eerst</option>
              <option value="artikel">Artikel</option>
              <option value="week">Week</option>
            </select>
          </div>
        </div>
        {!loading && data.length > 0 && (
          <p className="hint" style={{ margin: '12px 0 0' }}>
            Getoond: {totalen.sessies} sessie{totalen.sessies === 1 ? '' : 's'} · {totalen.dozen} dozen ·{' '}
            {totalen.stuks.toLocaleString('nl-NL')} stuks
          </p>
        )}
      </div>

      <div className="card">
        {loading ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : gefilterd.length === 0 ? (
          <div className="empty-state">
            {data.length === 0
              ? 'Er is nog geen montagesessie afgesloten. Sluit er een af op Montage.'
              : 'Geen sessies voor deze week of dit artikel.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Afgesloten</th>
                  <th>Week</th>
                  <th>Artikel</th>
                  <th className="num">Dozen</th>
                  <th className="num">Stuks</th>
                  <th>Door</th>
                </tr>
              </thead>
              <tbody>
                {gefilterd.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {formatDateTime(s.afgeslotenOp)}
                      {s.gestartOp ? <div className="hint">gestart {formatDateTime(s.gestartOp)}</div> : null}
                    </td>
                    <td>{isoWeekLabel(isoWeekSleutel(s.afgeslotenOp))}</td>
                    <td>
                      <strong>{s.artikelnummer || '—'}</strong>
                      {s.artikelnaam ? <div className="hint">{s.artikelnaam}</div> : null}
                    </td>
                    <td className="num">
                      {Number(s.dozen) || 0}
                      {s.restDozen > 0 ? <div className="hint">{s.restDozen} restdoos</div> : null}
                    </td>
                    <td className="num">{(Number(s.stuks) || 0).toLocaleString('nl-NL')}</td>
                    <td>{s.gebruiker || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
