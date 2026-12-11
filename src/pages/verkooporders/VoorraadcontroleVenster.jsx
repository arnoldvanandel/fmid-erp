import { Fragment, useEffect, useState } from 'react'
import Modal from '../../components/Modal'
import { formatNumber } from '../../lib/format'
import { controleerVoorraad } from '../../lib/voorraadcontrole'
import { splitsVerkooporderRegel, wijzigVerkooporderRegel } from '../../lib/verkooporders'

function aantal(n) {
  return formatNumber(n, Number.isInteger(Number(n)) ? 0 : 2)
}

function plusDagen(iso, dagen) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? new Date(`${iso}T12:00:00`) : new Date()
  d.setDate(d.getDate() + dagen)
  return d.toISOString().slice(0, 10)
}

function Bron({ bron }) {
  if (!bron) return <span className="hint">geen</span>
  return (
    <>
      <div style={{ whiteSpace: 'nowrap' }}>{bron.artikelnummer}</div>
      <div className="hint">
        {aantal(bron.voorraad)} op voorraad{bron.gebruikt ? ` · ${aantal(bron.gebruikt)} nodig` : ''}
      </div>
    </>
  )
}

function Advies({ regel, bonEerst }) {
  if (regel.status === 'ok') return <span className="badge badge-success">Levertijd haalbaar</span>
  if (regel.status === 'alternatief') {
    return (
      <>
        <span className="badge badge-warning">Alternatief nodig</span>
        <div className="hint">
          {aantal(regel.alternatief.gebruikt)} uit {regel.alternatief.artikelnummer}
          {bonEerst ? ' (ANBO-voorraad), of levertijd aanpassen' : ''}
        </div>
      </>
    )
  }
  if (regel.status === 'later') {
    return (
      <>
        <span className="badge badge-neutral">Levertijd aangepast</span>
        <div className="hint">{aantal(regel.tekort)} nog niet op voorraad</div>
      </>
    )
  }
  return (
    <>
      <span className="badge badge-danger">Levertijd aanpassen</span>
      <div className="hint">{aantal(regel.tekort)} tekort</div>
    </>
  )
}

// Splitsen: eerste levering (aantal) op de huidige datum, restant op een nieuwe datum.
function SplitsForm({ regel, uitkomst, bezig, onOpslaan, onAnnuleren }) {
  const totaal = Number(regel.aantal) || 0
  const geleverd = Number(regel.geleverd) || 0
  const voorstel = geleverd + (uitkomst.eerste?.gebruikt || 0)
  const [eerste, setEerste] = useState(voorstel > 0 && voorstel < totaal ? String(voorstel) : '')
  const [datumRest, setDatumRest] = useState(plusDagen(uitkomst.leverdatum, 14))
  const n = Number(eerste)
  const rest = Number.isFinite(n) && n > 0 && n < totaal ? totaal - n : null

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
      <div className="field" style={{ marginBottom: 0 }}>
        <label>Eerste levering ({uitkomst.leverdatum || 'zonder datum'})</label>
        <input
          type="number"
          min="0"
          step="any"
          value={eerste}
          onChange={(e) => setEerste(e.target.value)}
          style={{ width: 110 }}
          autoFocus
        />
      </div>
      <div className="field" style={{ marginBottom: 0 }}>
        <label>Restant</label>
        <div style={{ padding: '8px 0' }}>{rest !== null ? `${aantal(rest)} ${regel.eenheid || ''}` : '-'}</div>
      </div>
      <div className="field" style={{ marginBottom: 0 }}>
        <label>Leverdatum restant</label>
        <input type="date" value={datumRest} onChange={(e) => setDatumRest(e.target.value)} />
      </div>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={bezig || rest === null || !datumRest}
        onClick={() => onOpslaan({ eersteAantal: n, leverdatumRest: datumRest })}
      >
        {bezig ? 'Splitsen…' : 'Splitsen'}
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onAnnuleren} disabled={bezig}>
        Annuleren
      </button>
    </div>
  )
}

// Overzicht vóór de orderbevestiging: per regel de voorraad van de eerste keus
// en van het alternatief (BON- of A-artikel), en of de levertijd te halen is.
// Levertijd aanpassen of een regel splitsen kan hier direct; het overzicht
// rekent daarna opnieuw.
export default function VoorraadcontroleVenster({ order, klant, regels, onPdf, onMailen, onAnnuleren }) {
  const [controle, setControle] = useState(null)
  const [fout, setFout] = useState(null)
  const [splitsen, setSplitsen] = useState(null) // regelId
  const [bezig, setBezig] = useState(null) // regelId

  useEffect(() => {
    let actief = true
    controleerVoorraad({ order, klant, regels })
      .then((c) => actief && setControle(c))
      .catch((err) => actief && setFout(err.message))
    return () => {
      actief = false
    }
  }, [order, klant, regels])

  const regelOpId = (id) => regels.find((r) => r.id === id)

  async function voerUit(regelId, actie) {
    setFout(null)
    setBezig(regelId)
    try {
      await actie()
      return true
    } catch (err) {
      setFout(err.message)
      return false
    } finally {
      setBezig(null)
    }
  }

  function wijzigLevertijd(regelId, datum) {
    if (!datum) return
    voerUit(regelId, () => wijzigVerkooporderRegel(regelId, { leverdatum: datum, levertijdAangepast: true }))
  }

  async function splits(regelId, waarden) {
    const regel = regelOpId(regelId)
    if (!regel) return
    if (await voerUit(regelId, () => splitsVerkooporderRegel(regel, waarden, regels))) setSplitsen(null)
  }

  return (
    <Modal title={`Voorraadcontrole order ${order.ordernummer}`} onClose={onAnnuleren} width={1040}>
      {fout && <div className="banner banner-danger">{fout}</div>}
      {order.bron === 'axapta' && (
        <div className="banner banner-warning">
          Deze order komt uit Axapta. Pas een levertijd of splitsing ook in Axapta aan: de nachtelijke sync zet aantal
          en levertijd van de Axapta-regels terug, en een gesplitste regel komt er dan dubbel op.
        </div>
      )}
      {!controle && !fout && (
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto' }} />
        </div>
      )}
      {controle && (
        <>
          <p className="hint" style={{ marginTop: 0 }}>
            {controle.bonEerst
              ? 'Bonfix: eerst de BON-artikelen, daarna de A-artikelen (ANBO) als alternatief.'
              : 'Eerst de A-artikelen, daarna de BON-artikelen als alternatief.'}{' '}
            Gekeken is naar de voorraad op alle locaties, niet naar reserveringen voor andere orders.
          </p>
          {controle.regels.length === 0 ? (
            <div className="banner banner-info">Er staan geen regels meer open om te leveren.</div>
          ) : controle.allesOk ? (
            <div className="banner banner-info">
              {controle.aantalLater
                ? `De levertijden zijn te halen; ${controle.aantalLater} ${controle.aantalLater === 1 ? 'regel wordt' : 'regels worden'} op een aangepaste datum geleverd.`
                : 'Alles is op voorraad: de levertijden zijn te halen.'}
            </div>
          ) : (
            <div className={'banner ' + (controle.aantalTekort ? 'banner-danger' : 'banner-warning')}>
              {controle.aantalTekort > 0 &&
                `${controle.aantalTekort} ${controle.aantalTekort === 1 ? 'regel heeft' : 'regels hebben'} te weinig voorraad: pas de levertijd aan of splits de regel. `}
              {controle.aantalAlternatief > 0 &&
                `${controle.aantalAlternatief} ${controle.aantalAlternatief === 1 ? 'regel kan' : 'regels kunnen'} alleen met het alternatief geleverd worden${controle.bonEerst ? ' (ANBO-voorraad), of de levertijd moet aangepast worden' : ''}.`}
            </div>
          )}
          {controle.regels.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Artikel op order</th>
                    <th className="num">Nodig</th>
                    <th>Levertijd</th>
                    <th>Eerste keus</th>
                    <th>Alternatief</th>
                    <th>Advies</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {controle.regels.map((r) => {
                    const regel = regelOpId(r.regelId)
                    return (
                      <Fragment key={r.regelId}>
                        <tr>
                          <td>
                            <div style={{ whiteSpace: 'nowrap' }}>
                              <strong>{r.artikelnummer}</strong>
                            </div>
                            <div className="hint">{r.artikelnaam}</div>
                          </td>
                          <td className="num">{aantal(r.nodig)}</td>
                          <td>
                            <input
                              type="date"
                              key={r.leverdatum}
                              defaultValue={r.leverdatum}
                              disabled={bezig === r.regelId}
                              onBlur={(e) => e.target.value !== r.leverdatum && wijzigLevertijd(r.regelId, e.target.value)}
                              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                              aria-label={`Levertijd ${r.artikelnummer}`}
                            />
                          </td>
                          <td>
                            <Bron bron={r.eerste} />
                          </td>
                          <td>
                            <Bron bron={r.alternatief} />
                          </td>
                          <td>
                            <Advies regel={r} bonEerst={controle.bonEerst} />
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={!regel || Number(regel.aantal) <= 1 || bezig === r.regelId}
                              onClick={() => setSplitsen(splitsen === r.regelId ? null : r.regelId)}
                            >
                              Splitsen
                            </button>
                          </td>
                        </tr>
                        {splitsen === r.regelId && regel && (
                          <tr>
                            <td colSpan={7} style={{ background: 'var(--color-primary-tint)' }}>
                              <SplitsForm
                                regel={regel}
                                uitkomst={r}
                                bezig={bezig === r.regelId}
                                onOpslaan={(waarden) => splits(r.regelId, waarden)}
                                onAnnuleren={() => setSplitsen(null)}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onAnnuleren}>
          Annuleren
        </button>
        <button type="button" className="btn btn-secondary" onClick={onPdf} disabled={!controle}>
          Bevestiging openen (PDF)
        </button>
        <button type="button" className="btn btn-primary" onClick={onMailen} disabled={!controle}>
          {controle && !controle.allesOk ? 'Toch bevestiging mailen' : 'Bevestiging mailen'}
        </button>
      </div>
    </Modal>
  )
}
