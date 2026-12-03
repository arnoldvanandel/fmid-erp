import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Modal from '../../components/Modal'
import { TelefoonQr } from '../../components/PicklijstQrVenster'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { maakPalletbon, STATUS_BADGE, STATUS_LABEL, totaalDozen, verwijderPalletbon } from '../../lib/palletbonnen'

function datumNl(iso) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(iso || ''))) return ''
  const [j, m, d] = String(iso).slice(0, 10).split('-')
  return `${Number(d)}-${Number(m)}-${j}`
}

// Alle palletbonnen, nieuwste eerst. Zoeken op palletnummer, klant, ordernummer
// of artikelnummer, zodat je later terugvindt wat er op een pallet stond.
export default function PalletbonnenList() {
  const navigate = useNavigate()
  const { profile, isAdmin } = useAuth()
  const { data: bonnen, loading, error } = useCollection('palletbonnen', {
    orderByField: 'palletnummer',
    orderDirection: 'desc',
  })
  const [zoek, setZoek] = useState('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)
  const [qr, setQr] = useState(null)

  const gefilterd = useMemo(() => {
    const delen = zoek.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (delen.length === 0) return bonnen
    return bonnen.filter((b) => {
      const hay = [
        b.palletnummer,
        b.klantcode,
        b.klantNaam,
        b.ordernummer,
        ...(b.regels || []).flatMap((r) => [r.artikelnummer, r.artikelnaam]),
      ]
        .map((v) => String(v ?? '').toLowerCase())
        .join(' ')
      return delen.every((d) => hay.includes(d))
    })
  }, [bonnen, zoek])

  async function nieuw() {
    setBezig(true)
    setFout(null)
    try {
      const { id } = await maakPalletbon({ gebruiker: profile?.naam || profile?.email || '' })
      navigate(`/palletbonnen/${id}`)
    } catch (err) {
      setFout(err.message)
      setBezig(false)
    }
  }

  async function verwijder(b) {
    if (!confirm(`Palletbon ${b.palletnummer} verwijderen? Dit kan niet ongedaan worden gemaakt.`)) return
    setFout(null)
    try {
      await verwijderPalletbon(b.id)
    } catch (err) {
      setFout(err.message)
    }
  }

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Palletbonnen</h1>
          <div className="page-header-sub">
            Per pallet scannen wat erop staat, de dozen tellen ter controle en de palletbon afdrukken.
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={nieuw} disabled={bezig}>
          {bezig ? 'Bezig…' : '+ Nieuwe palletbon'}
        </button>
      </div>

      {(fout || error) && (
        <div className="banner banner-danger" style={{ marginBottom: 12 }}>
          {fout || error}
        </div>
      )}

      <div className="card">
        <div className="card-pad" style={{ paddingBottom: 8 }}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="pallet-zoek">Zoeken</label>
            <input
              id="pallet-zoek"
              type="text"
              value={zoek}
              onChange={(e) => setZoek(e.target.value)}
              placeholder="Palletnummer, klant, ordernummer of artikelnummer"
              autoComplete="off"
            />
          </div>
        </div>
        {loading ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : gefilterd.length === 0 ? (
          <div className="empty-state">{zoek.trim() ? 'Geen palletbonnen gevonden.' : 'Nog geen palletbonnen.'}</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Pallet</th>
                  <th>Datum</th>
                  <th>Klant</th>
                  <th>Order</th>
                  <th className="num">Regels</th>
                  <th className="num">Dozen</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {gefilterd.map((b) => (
                  <tr key={b.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/palletbonnen/${b.id}`)}>
                    <td>
                      <strong>{b.palletnummer}</strong>
                    </td>
                    <td>{datumNl(b.datum)}</td>
                    <td>{[b.klantcode, b.klantNaam].filter(Boolean).join(' — ')}</td>
                    <td>{b.ordernummer}</td>
                    <td className="num">{(b.regels || []).length}</td>
                    <td className="num">{totaalDozen(b.regels)}</td>
                    <td>
                      <span className={`badge ${STATUS_BADGE[b.status] || 'badge-neutral'}`}>
                        {STATUS_LABEL[b.status] || b.status}
                      </span>
                      {b.pakbonGemaakt ? <span className="badge badge-neutral" style={{ marginLeft: 4 }}>Pakbon</span> : null}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        {b.status !== 'afgerond' && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQr(b)}>
                            Op telefoon
                          </button>
                        )}
                        <Link className="btn btn-secondary btn-sm" to={`/palletbonnen/${b.id}/afdruk`}>
                          PDF
                        </Link>
                        {isAdmin && (
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => verwijder(b)}>
                            Verwijderen
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {qr && (
        <Modal title={`Palletbon ${qr.palletnummer} op telefoon`} onClose={() => setQr(null)} width={440}>
          <TelefoonQr
            pad={`/palletbonnen/${qr.id}`}
            tekst={`Scan de code met de telefoon. Palletbon ${qr.palletnummer} opent dan om dozen te scannen.`}
            alt={`QR-code voor palletbon ${qr.palletnummer}`}
          />
        </Modal>
      )}
    </div>
  )
}
