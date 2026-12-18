import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useCollection } from '../../hooks/useCollection'
import { formatDateTime } from '../../lib/format'

function ordersVan(rapport) {
  const set = new Set()
  for (const r of rapport.regels || []) {
    for (const n of r.ordernummers || [r.ordernummer]) {
      if (n) set.add(n)
    }
  }
  return [...set].sort((a, b) => String(a).localeCompare(String(b), 'nl', { numeric: true }))
}

export default function InpakrapportenList() {
  const { data, loading, error } = useCollection('inpakrapporten')
  const rapporten = useMemo(
    () =>
      [...data]
        .filter((r) => (r.regels || []).length > 0)
        .sort((a, b) => String(b.ingepaktOp || '').localeCompare(String(a.ingepaktOp || ''))),
    [data]
  )

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Inpakrapporten</h1>
          <div className="page-header-sub">Eén rapport per ingepakte pickronde: wat in welke doos zit</div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Link className="btn btn-secondary" to="/picklijsten/rapporten">
            Pickrapporten
          </Link>
          <Link className="btn btn-secondary" to="/picklijsten">
            Picklijsten
          </Link>
        </div>
      </div>

      <div className="card">
        {error && <div className="banner banner-danger">{error}</div>}
        {loading ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : rapporten.length === 0 ? (
          <div className="empty-state">Er is nog geen inpakrapport. Pak eerst in op de telefoon.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ingepakt</th>
                  <th>Klant</th>
                  <th>Orders</th>
                  <th className="num">Dozen</th>
                  <th className="num">Regels</th>
                  <th>Manier</th>
                  <th>Door</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rapporten.map((r) => {
                  const dozen = new Set((r.regels || []).map((x) => String(x.doos))).size
                  const tekort = (r.tekorten || []).length > 0
                  return (
                    <tr key={r.id}>
                      <td>
                        {formatDateTime(r.ingepaktOp)}
                        {r.pickGepicktOp ? <div className="hint">gepickt {formatDateTime(r.pickGepicktOp)}</div> : null}
                      </td>
                      <td>
                        {r.klantcode || '—'}
                        {r.klantNaam ? ` — ${r.klantNaam}` : ''}
                      </td>
                      <td>{ordersVan(r).join(', ') || '—'}</td>
                      <td className="num">{dozen}</td>
                      <td className="num">{(r.regels || []).length}</td>
                      <td>
                        {r.methode === 'scan' ? 'Scan + weegschaal' : 'Telefoon'}
                        {tekort ? (
                          <>
                            {' '}
                            <span className="badge badge-warning">met tekort</span>
                          </>
                        ) : null}
                      </td>
                      <td>{r.gebruiker || '—'}</td>
                      <td>
                        <Link to={`/picklijsten/inpakrapport/${encodeURIComponent(r.id)}`}>Openen</Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
