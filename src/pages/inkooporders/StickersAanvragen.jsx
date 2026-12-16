import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { formatDate, formatDateTime, formatNumber } from '../../lib/format'
import { isBonArtikel, wachtOpStickers } from '../../lib/stickers'
import StickerVenster from './StickerVenster'

// Wekelijkse stickeraanvraag bij Bonfix: alle bestelde inkooporders met
// BON-artikelen waarvoor nog geen stickers zijn aangevraagd. De aangevinkte
// orders gaan samen in één mail (StickerVenster).
export default function StickersAanvragen() {
  const { profile } = useAuth()
  const { data: orders, loading: ladenOrders, error: foutOrders } = useCollection('inkooporders')
  const { data: regels, loading: ladenRegels, error: foutRegels } = useCollection('inkooporderregels')
  const [gekozen, setGekozen] = useState(() => new Set())
  // Vaste lijst ids zolang het venster open is; de live lijst verandert na het versturen.
  const [aanvraag, setAanvraag] = useState(null)
  const [verstuurd, setVerstuurd] = useState(0)

  const open = useMemo(() => {
    const bonRegels = {}
    for (const r of regels) {
      if (isBonArtikel(r.artikelnummer)) (bonRegels[r.inkooporderId] ||= []).push(r)
    }
    return orders
      .filter((o) => bonRegels[o.id] && wachtOpStickers(o))
      .map((o) => ({
        ...o,
        bonRegels: bonRegels[o.id].sort((a, b) => (Number(a.regelnummer) || 0) - (Number(b.regelnummer) || 0)),
      }))
      .sort((a, b) => String(a.ordernummer || '').localeCompare(String(b.ordernummer || ''), 'nl', { numeric: true }))
  }, [orders, regels])

  const laatste = useMemo(
    () =>
      orders
        .filter((o) => o.stickersBesteldOp?.toMillis)
        .sort((a, b) => b.stickersBesteldOp.toMillis() - a.stickersBesteldOp.toMillis())[0],
    [orders]
  )

  const gekozenIds = open.filter((o) => gekozen.has(o.id)).map((o) => o.id)
  const allesGekozen = open.length > 0 && gekozenIds.length === open.length
  const laden = ladenOrders || ladenRegels
  const fout = foutOrders || foutRegels

  function wissel(id) {
    setGekozen((huidig) => {
      const nieuw = new Set(huidig)
      if (!nieuw.delete(id)) nieuw.add(id)
      return nieuw
    })
  }

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Stickers aanvragen</h1>
          <div className="page-header-sub">
            {laden
              ? 'Laden…'
              : `${open.length} ${open.length === 1 ? 'inkooporder' : 'inkooporders'} zonder stickeraanvraag`}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className="btn btn-secondary" to="/inkooporders">
            Inkooporders
          </Link>
          <button
            type="button"
            className="btn btn-primary"
            disabled={gekozenIds.length === 0}
            onClick={() => {
              setVerstuurd(0)
              setAanvraag(gekozenIds)
            }}
          >
            Stickers aanvragen{gekozenIds.length ? ` (${gekozenIds.length})` : ''}
          </button>
        </div>
      </div>

      {fout && <div className="banner banner-danger">{fout}</div>}
      {verstuurd > 0 && (
        <div className="banner banner-info">
          De aanvraag voor {verstuurd} {verstuurd === 1 ? 'inkooporder' : 'inkooporders'} staat klaar voor verzending. Of
          de mail verzonden is, zie je bij de inkooporder.
        </div>
      )}
      {!laden && (
        <div className="banner banner-info">
          Bonfix neemt één aanvraag per week aan.{' '}
          {laatste
            ? `Laatste aanvraag: ${formatDateTime(laatste.stickersBesteldOp)}${laatste.stickersBesteldDoor ? ` door ${laatste.stickersBesteldDoor}` : ''}.`
            : 'Er is nog geen aanvraag gedaan.'}
        </div>
      )}

      <div className="card">
        {laden ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : open.length === 0 ? (
          <div className="empty-state">Er zijn geen inkooporders waarvoor nog stickers aangevraagd moeten worden.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Alles selecteren"
                      checked={allesGekozen}
                      onChange={() => setGekozen(allesGekozen ? new Set() : new Set(open.map((o) => o.id)))}
                    />
                  </th>
                  <th>Ordernummer</th>
                  <th>Besteldatum</th>
                  <th>Leverancier</th>
                  <th>Artikelen met stickers</th>
                  <th>Verwachte leverdatum</th>
                </tr>
              </thead>
              <tbody>
                {open.map((o) => (
                  <tr key={o.id} onClick={() => wissel(o.id)}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Inkooporder ${o.ordernummer}`}
                        checked={gekozen.has(o.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => wissel(o.id)}
                      />
                    </td>
                    <td>{o.ordernummer}</td>
                    <td>{formatDate(o.besteldatum)}</td>
                    <td>
                      {o.leverancierscode} — {o.leverancierNaam}
                    </td>
                    <td>
                      {o.bonRegels.map((r) => (
                        <div key={r.id}>
                          {r.artikelnummer} ({formatNumber(r.aantal)})
                        </div>
                      ))}
                    </td>
                    <td>{formatDate(o.verwachteLeverdatum)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {aanvraag && (
        <StickerVenster
          inkooporderIds={aanvraag}
          profile={profile}
          onVerstuurd={() => {
            setVerstuurd(aanvraag.length)
            setGekozen(new Set())
          }}
          onKlaar={() => setAanvraag(null)}
        />
      )}
    </div>
  )
}
