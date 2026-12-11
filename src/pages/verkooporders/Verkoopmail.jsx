import { useEffect, useMemo, useState } from 'react'
import { doc, onSnapshot } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { formatDate, formatDateTime } from '../../lib/format'
import { SCAN_IN_CLOUD, scanVerkoopmail, zetAfgehandeld, zetAutomatischScannen } from '../../lib/verkoopmailScan'

const VASTGELOPEN_MS = 10 * 60 * 1000

// Bestellingen uit de verkoopmail die afwijken van de verkooporder in Axapta.
export default function Verkoopmail() {
  const { profile, isAdmin } = useAuth()
  const gebruiker = profile?.naam || profile?.email || ''
  const [status, setStatus] = useState(null)
  const [laden, setLaden] = useState(true)
  const [actief, setActief] = useState(true)
  const [gestart, setGestart] = useState(false)
  const [toonAfgehandeld, setToonAfgehandeld] = useState(false)
  const [melding, setMelding] = useState('')
  const [fout, setFout] = useState('')
  const { data: mails, error: mailsFout } = useCollection('verkoopmails')

  useEffect(() => {
    const stop1 = onSnapshot(
      doc(db, 'verkoopmailScan', 'status'),
      (snap) => {
        setStatus(snap.data() || null)
        setLaden(false)
      },
      (err) => {
        setFout(err.message)
        setLaden(false)
      }
    )
    const stop2 = onSnapshot(
      doc(db, 'instellingen', 'verkoopmail'),
      (snap) => setActief(snap.data()?.actief !== false),
      () => {}
    )
    return () => {
      stop1()
      stop2()
    }
  }, [])

  const bezig =
    gestart || (status?.bezig && Date.now() - (status.gestartOp?.toMillis?.() || Date.now()) < VASTGELOPEN_MS)

  const rijen = useMemo(() => {
    const afgehandeld = new Set(mails.filter((m) => m.afgehandeld).map((m) => m.id))
    const bestellingen = (status?.uitkomsten || []).map((u) => ({ ...u, sleutel: u.mailIds[0] }))
    const mislukt = (status?.mislukt || []).map((m) => ({
      sleutel: m.id,
      mailIds: [m.id],
      klantNaam: m.van,
      bestelnummer: m.onderwerp,
      mislukt: true,
      verschillen: [`De mail kon niet gelezen worden: ${m.fout}`],
    }))
    return [...bestellingen, ...mislukt]
      .map((r) => ({ ...r, afgehandeld: r.mailIds.every((id) => afgehandeld.has(id)) }))
      .sort(
        (a, b) =>
          Number(Boolean(a.ingevoerd)) - Number(Boolean(b.ingevoerd)) ||
          String(b.maildatum || '').localeCompare(String(a.maildatum || ''))
      )
  }, [status, mails])

  const open = rijen.filter((r) => !r.afgehandeld)
  const zichtbaar = toonAfgehandeld ? rijen : open

  async function voerUit(actie) {
    setFout('')
    setMelding('')
    try {
      await actie()
    } catch (err) {
      setFout(err.message)
    }
  }

  async function scan() {
    setGestart(true)
    await voerUit(async () => {
      const uitkomst = await scanVerkoopmail()
      setMelding(`Scan klaar: ${uitkomst.nieuweMails} nieuwe mails gelezen. Het rapport is gemaild.`)
    })
    setGestart(false)
  }

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Verkoopmail</h1>
          <div className="page-header-sub">
            Bestellingen uit de verkoopmail, vergeleken met de orders in Axapta
            {status?.laatsteScan ? ` · laatste scan ${formatDateTime(status.laatsteScan)}` : ''}
          </div>
        </div>
        {SCAN_IN_CLOUD && (
          <button type="button" className="btn btn-primary" onClick={scan} disabled={bezig}>
            {bezig ? 'Scannen…' : 'Nu scannen'}
          </button>
        )}
      </div>

      {(fout || mailsFout) && <div className="banner banner-danger">{fout || mailsFout}</div>}
      {status?.fout && !bezig && !fout && (
        <div className="banner banner-danger">
          De laatste scan ({formatDateTime(status.foutOp)}) is mislukt: {status.fout}
        </div>
      )}
      {melding && <div className="banner banner-info">{melding}</div>}
      {SCAN_IN_CLOUD && !actief && <div className="banner banner-warning">Automatisch scannen staat uit.</div>}

      <div className="card">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, padding: '16px 16px 8px' }}>
          {SCAN_IN_CLOUD ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={actief}
                disabled={!isAdmin}
                onChange={(e) => voerUit(() => zetAutomatischScannen(e.target.checked, gebruiker))}
              />
              Automatisch scannen op werkdagen om 8:00 en 14:00 uur
            </label>
          ) : (
            <span>Scan op werkdagen om 8:00 en 14:00 uur, via Claude op de pc</span>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={toonAfgehandeld} onChange={(e) => setToonAfgehandeld(e.target.checked)} />
            Toon afgehandeld ({rijen.length - open.length})
          </label>
        </div>

        {laden ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : zichtbaar.length === 0 ? (
          <div className="empty-state">
            {status?.laatsteScan ? 'Geen openstaande verschillen.' : 'Er is nog niet gescand.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Mail</th>
                  <th>Klant</th>
                  <th>Bestelling</th>
                  <th>Order</th>
                  <th>Verschillen</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {zichtbaar.map((r) => (
                  <tr key={r.sleutel}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDate(r.maildatum)}</td>
                    <td>{r.klantNaam || '-'}</td>
                    <td>{r.bestelnummer || '-'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {r.mislukt ? (
                        <span className="badge badge-warning">Niet gelezen</span>
                      ) : r.ingevoerd ? (
                        r.ordernummer || '-'
                      ) : (
                        <span className="badge badge-danger">Niet ingevoerd</span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'normal', minWidth: 280 }}>
                      {r.verschillen.map((v, i) => (
                        <div key={i}>{v}</div>
                      ))}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => voerUit(() => zetAfgehandeld(r.mailIds, !r.afgehandeld, gebruiker))}
                      >
                        {r.afgehandeld ? 'Heropenen' : 'Afgehandeld'}
                      </button>
                    </td>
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
