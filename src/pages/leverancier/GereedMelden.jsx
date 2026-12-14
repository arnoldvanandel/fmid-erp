import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatDate, formatDateTime, formatNumber } from '../../lib/format'
import { haalLeverancierOrdersOp, meldRegelGereed } from '../../lib/leverancier'

// Scherm voor de rol "leverancier" (bijv. Avres): per regel van de eigen open
// inkooporders invullen hoeveel er gereed is. FMID ziet dat bij de inkooporder
// en in Openstaande inkoop.
function RegelRij({ regel, onOpgeslagen }) {
  const [waarde, setWaarde] = useState(regel.gereed == null ? '' : String(regel.gereed))
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)
  const gewijzigd = waarde.trim() !== (regel.gereed == null ? '' : String(regel.gereed))

  async function opslaan(aantal) {
    const n = Number(String(aantal).replace(',', '.'))
    if (String(aantal).trim() === '' || !Number.isFinite(n) || n < 0) {
      setFout('Vul een aantal van 0 of meer in.')
      return
    }
    if (n > regel.aantal) {
      setFout(`Er zijn maar ${formatNumber(regel.aantal)} besteld.`)
      return
    }
    setBezig(true)
    setFout(null)
    try {
      await meldRegelGereed(regel.id, n)
      setWaarde(String(n))
      onOpgeslagen()
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
    }
  }

  return (
    <tr style={{ cursor: 'default' }}>
      <td>
        {regel.artikelnummer}
        {regel.leverancierArtikelnummer && <div className="hint">Uw nr. {regel.leverancierArtikelnummer}</div>}
      </td>
      <td>{regel.artikelnaam}</td>
      <td className="num">
        {formatNumber(regel.aantal)}
        {regel.eenheid ? ` ${regel.eenheid}` : ''}
      </td>
      <td className="num">{formatNumber(regel.ontvangen)}</td>
      <td>{regel.leverdatum ? formatDate(regel.leverdatum) : '-'}</td>
      <td>
        <form
          style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault()
            opslaan(waarde)
          }}
        >
          <input
            type="number"
            min="0"
            max={regel.aantal}
            step="any"
            value={waarde}
            onChange={(e) => setWaarde(e.target.value)}
            aria-label={`Gereed van ${regel.artikelnummer}`}
            style={{ width: 100, textAlign: 'right' }}
          />
          <button type="button" className="btn btn-ghost btn-sm" disabled={bezig} onClick={() => opslaan(regel.aantal)}>
            Alles
          </button>
          <button type="submit" className="btn btn-secondary btn-sm" disabled={bezig || !gewijzigd}>
            {bezig ? 'Bezig…' : 'Opslaan'}
          </button>
        </form>
        {fout && <div className="hint" style={{ color: 'var(--color-danger)', textAlign: 'right' }}>{fout}</div>}
        {regel.gereedOp && !fout && (
          <div className="hint" style={{ textAlign: 'right' }}>
            Gemeld {formatDateTime(regel.gereedOp)}
            {regel.gereedDoor ? ` door ${regel.gereedDoor}` : ''}
          </div>
        )}
      </td>
    </tr>
  )
}

export default function GereedMelden() {
  const [gegevens, setGegevens] = useState(null)
  const [fout, setFout] = useState(null)
  const [melding, setMelding] = useState(null)

  async function laden() {
    try {
      setGegevens(await haalLeverancierOrdersOp())
      setFout(null)
    } catch (err) {
      setFout(err.message)
    }
  }

  useEffect(() => {
    laden()
  }, [])

  const orders = gegevens?.orders || []

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Gereed melden</h1>
          <div className="page-header-sub">
            Vul per orderregel in hoeveel er gereed is. FMID ziet dat direct bij de inkooporder.
          </div>
        </div>
        <Link className="btn btn-primary" to="/labels">
          Stickers afdrukken
        </Link>
      </div>

      {fout && <div className="banner banner-danger">{fout}</div>}
      {melding && <div className="banner banner-info">{melding}</div>}

      {!gegevens && !fout ? (
        <div className="card">
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        </div>
      ) : orders.length === 0 && !fout ? (
        <div className="card">
          <div className="empty-state">Er staan geen inkooporders open.</div>
        </div>
      ) : (
        orders.map((order) => (
          <div className="card" key={order.id} style={{ marginBottom: 16 }}>
            <div className="card-pad" style={{ paddingBottom: 0 }}>
              <h2 style={{ margin: 0 }}>{order.ordernummer}</h2>
              <div className="hint">
                Besteld {order.besteldatum ? formatDate(order.besteldatum) : '-'}
                {order.referentie ? ` · t.a.v. ${order.referentie}` : ''}
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Artikel</th>
                    <th>Omschrijving</th>
                    <th className="num">Besteld</th>
                    <th className="num">Ontvangen</th>
                    <th>Leverdatum</th>
                    <th className="num">Gereed</th>
                  </tr>
                </thead>
                <tbody>
                  {order.regels.map((regel) => (
                    <RegelRij
                      key={regel.id}
                      regel={regel}
                      onOpgeslagen={() => {
                        setMelding(`Gereed opgeslagen voor ${regel.artikelnummer} (${order.ordernummer}).`)
                        laden()
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
