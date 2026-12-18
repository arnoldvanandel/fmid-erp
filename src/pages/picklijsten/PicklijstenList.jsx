import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { PicklijstQr } from '../../components/PicklijstQrVenster'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { periodeQuery, periodeTekst } from '../../lib/picklijst'
import { gepicktStuks, zetLaatstePickrapportOpNul } from '../../lib/pickrapport'

// Startscherm: vul een klant in → genereer de gecombineerde picklijst.
function padVan(klantId, rest = '') {
  return `/picklijsten/${encodeURIComponent(klantId)}${rest}`
}

function openPicklijst(klantId, periode) {
  window.open(padVan(klantId, periodeQuery(periode)), '_blank', 'noopener,noreferrer')
}

function vandaag() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function openRapport(klantId) {
  window.open(padVan(klantId, '/rapport'), '_blank', 'noopener,noreferrer')
}

function openInpaklijst(klantId) {
  window.open(padVan(klantId, '/inpaklijst'), '_blank', 'noopener,noreferrer')
}

function openInpakrapport(klantId) {
  window.open(padVan(klantId, '/inpakrapport'), '_blank', 'noopener,noreferrer')
}

function qrVoor(klant, soort, periode) {
  const naam = [klant.klantcode, klant.naam].filter(Boolean).join(' — ')
  if (soort === 'inpakken') {
    return {
      klant,
      soort,
      pad: padVan(klant.id, '/inpakken'),
      inleiding: `Scan de code met de telefoon. Het inpakken van ${naam} opent dan.`,
    }
  }
  return {
    klant,
    soort: 'picken',
    pad: padVan(klant.id, '/mobiel' + periodeQuery(periode)),
    inleiding: `Scan de code met de telefoon. De picklijst van ${naam}${
      periode.ordernummers ? `, alleen ${periode.ordernummers},` : ''
    }${periodeTekst(periode) ? ` (leverdatum ${periodeTekst(periode)})` : ''} opent dan.`,
  }
}

function orderDeel(gekozen) {
  const nummers = gekozen.map((o) => o.ordernummer).filter(Boolean)
  return {
    order: gekozen.map((o) => o.id).join(','),
    ordernummers: `${nummers.length === 1 ? 'order' : 'orders'} ${nummers.join(', ')}`,
  }
}

function orderVan(periode) {
  return { order: periode.order, ordernummers: periode.ordernummers }
}

export default function PicklijstenList() {
  const { profile, isMagazijn } = useAuth()
  const navigate = useNavigate()
  const { data: klanten, loading: loadingKlanten, error: errorKlanten } = useCollection('klanten', {
    orderByField: 'klantcode',
  })
  const { data: orders, loading: loadingOrders, error: errorOrders } = useCollection('verkooporders', {
    orderByField: 'ordernummer',
    orderDirection: 'desc',
  })
  const { data: rapporten, error: foutRapporten } = useCollection('pickrapporten')
  const { data: inpakrapporten } = useCollection('inpakrapporten')
  const [zoek, setZoek] = useState('')
  const [gekozenId, setGekozenId] = useState('')
  const [fout, setFout] = useState(null)
  const [melding, setMelding] = useState(null)
  const [resetBezig, setResetBezig] = useState('')
  const [qr, setQr] = useState(null)
  // Datumreeks op leverdatum (zoals in Axapta); leeg = alle open regels.
  const [van, setVan] = useState('')
  const [tot, setTot] = useState('')
  // Eén of meer ordernummers: dan alleen die orders picken (de klant volgt uit de orders).
  const [orderInvoer, setOrderInvoer] = useState('')
  const periode = { van, tot }
  const qrRef = useRef(null)

  // Per verkooporder bij welke klant(regel) hij hoort, zoals in openPerKlant.
  const { openPerKlant, klantVanOrder } = useMemo(() => {
    const opId = new Map(klanten.map((k) => [k.id, k]))
    const opCode = new Map()
    for (const k of klanten) {
      const code = String(k.klantcode ?? '').trim().toLowerCase()
      if (code && !opCode.has(code)) opCode.set(code, k)
    }
    const map = {}
    const perOrder = {}
    for (const o of orders) {
      if (o.status === 'geannuleerd' || o.status === 'geleverd') continue
      const code = String(o.klantcode ?? '').trim()
      const gekoppeld = (o.klantId && opId.get(o.klantId)) || opCode.get(code.toLowerCase())
      const id = gekoppeld?.id || (code ? `code:${code}` : '')
      if (!id) continue
      if (!map[id]) {
        map[id] = {
          id,
          klantcode: gekoppeld?.klantcode || code,
          naam: gekoppeld?.naam || o.klantNaam || '',
          plaats: gekoppeld?.plaats || '',
          aantalOrders: 0,
          ordernummers: [],
        }
      }
      map[id].aantalOrders += 1
      if (o.ordernummer) map[id].ordernummers.push(o.ordernummer)
      perOrder[o.id] = id
    }
    return { openPerKlant: map, klantVanOrder: perOrder }
  }, [orders, klanten])

  // De keuzelijst wordt bij elke toetsaanslag opnieuw gefilterd.
  // "581 cema" zoekt op nummer én naam, niet op die tekst als één stuk.
  const zoekbron = useMemo(() => {
    const extra = Object.values(openPerKlant).filter((k) => !klanten.some((b) => b.id === k.id))
    return extra.length ? [...klanten, ...extra] : klanten
  }, [klanten, openPerKlant])

  const gefilterd = useMemo(() => {
    const delen = zoek.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const basis =
      delen.length === 0
        ? zoekbron
        : zoekbron.filter((k) => {
            const hay = [k.klantcode, k.naam, k.zoeknaam, isMagazijn ? '' : k.plaats]
              .map((v) => String(v ?? '').toLowerCase())
              .join(' ')
            return delen.every((deel) => hay.includes(deel))
          })
    // Klanten met open orders staan bovenin, daarna op klantnummer.
    return [...basis].sort((a, b) => {
      const openA = openPerKlant[a.id] ? 1 : 0
      const openB = openPerKlant[b.id] ? 1 : 0
      if (openA !== openB) return openB - openA
      return String(a.klantcode || '').localeCompare(String(b.klantcode || ''), 'nl', {
        numeric: true,
        sensitivity: 'base',
      })
    })
  }, [zoekbron, zoek, openPerKlant, isMagazijn])

  const gekozen = useMemo(
    () => klanten.find((k) => k.id === gekozenId) || openPerKlant[gekozenId] || null,
    [klanten, gekozenId, openPerKlant]
  )

  function kiesKlant(k) {
    setGekozenId(k.id)
    setFout(null)
  }

  function vindKlantUitZoek() {
    // Een aangeklikte klant telt zolang die nog in de gefilterde lijst staat.
    if (gekozen && gefilterd.some((k) => k.id === gekozen.id)) return gekozen
    const q = zoek.trim().toLowerCase()
    if (!q) return null
    // Exact klantnummer intypen (bijv. 5013) of een unieke treffer werkt ook.
    const exact = zoekbron.find((k) => String(k.klantcode || '').trim().toLowerCase() === q)
    if (exact) return exact
    return gefilterd.length === 1 ? gefilterd[0] : null
  }

  // Leest het veld Ordernummer(s): { orders, klant } of { fout }. Leeg = null.
  function ordersUitInvoer() {
    const nummers = [...new Set(orderInvoer.split(/[\s,;]+/).map((n) => n.trim()).filter(Boolean))]
    if (nummers.length === 0) return null
    const gevonden = []
    for (const nummer of nummers) {
      const o = orders.find((x) => String(x.ordernummer ?? '').trim().toLowerCase() === nummer.toLowerCase())
      if (!o) return { fout: `Ordernummer ${nummer} bestaat niet.` }
      if (o.status === 'geannuleerd') return { fout: `Order ${nummer} is geannuleerd.` }
      if (o.status === 'geleverd') return { fout: `Order ${nummer} is al geleverd.` }
      if (!klantVanOrder[o.id]) return { fout: `Order ${nummer} heeft geen klant.` }
      gevonden.push(o)
    }
    const klantIds = [...new Set(gevonden.map((o) => klantVanOrder[o.id]))]
    if (klantIds.length > 1) {
      return { fout: 'Deze orders horen bij verschillende klanten. Maak per klant een picklijst.' }
    }
    const klant = klanten.find((k) => k.id === klantIds[0]) || openPerKlant[klantIds[0]]
    if (!klant) return { fout: 'Klant van de order niet gevonden.' }
    return { orders: gevonden, klant }
  }

  // Klant + periode voor de knoppen. Met ordernummers volgt de klant uit de orders.
  function keuze() {
    const uitOrders = ordersUitInvoer()
    if (!uitOrders) {
      const k = gekozenKlant()
      return k ? { klant: k, periode } : null
    }
    if (uitOrders.fout) {
      setFout(uitOrders.fout)
      return null
    }
    const inVeld = zoek.trim() || gekozenId ? vindKlantUitZoek() : null
    if (inVeld && inVeld.id !== uitOrders.klant.id) {
      setFout(
        `De order${uitOrders.orders.length === 1 ? '' : 's'} ${uitOrders.orders.length === 1 ? 'hoort' : 'horen'} bij ${uitOrders.klant.klantcode} — ${uitOrders.klant.naam || ''}, niet bij de gekozen klant. Maak het klantveld leeg of kies de juiste klant.`
      )
      return null
    }
    setFout(null)
    return { klant: uitOrders.klant, periode: { ...periode, ...orderDeel(uitOrders.orders) } }
  }

  function gekozenKlant() {
    const k = vindKlantUitZoek()
    if (!k) {
      setFout('Kies een klant: typ het klantnummer (bijv. 5013) of kies uit de lijst.')
      return null
    }
    setFout(null)
    return k
  }

  // `order` = { order: 'id1,id2', ordernummers } om alleen die orders te picken.
  function toonQr(klant, soort, order = null) {
    setFout(null)
    setQr({ klant, soort, order })
  }

  useEffect(() => {
    if (qr) qrRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [qr])

  function handleMobiel(e) {
    e.preventDefault()
    const g = keuze()
    if (g) toonQr(g.klant, 'picken', g.periode.order ? orderVan(g.periode) : null)
  }

  const rapportVan = useMemo(() => {
    const set = new Set()
    for (const r of rapporten) {
      if ((r.regels || []).length > 0) set.add(r.klantId || r.id)
    }
    return set
  }, [rapporten])

  // Klanten waarvan het laatste pickrapport nog gepickte stuks heeft (voor inpak / correctie).
  const pickOpenVan = useMemo(() => {
    const perKlant = new Map()
    for (const r of rapporten) {
      const id = r.klantId || r.id
      if (!id || gepicktStuks(r) <= 0) continue
      const bestaand = perKlant.get(id)
      if (!bestaand || String(r.gepicktOp || '') > String(bestaand.gepicktOp || '')) {
        perKlant.set(id, r)
      }
    }
    return perKlant
  }, [rapporten])

  const inpakrapportVan = useMemo(() => {
    const set = new Set()
    for (const r of inpakrapporten) {
      if ((r.regels || []).length > 0) set.add(r.klantId || r.id)
    }
    return set
  }, [inpakrapporten])

  function handleAfdrukken() {
    const g = keuze()
    if (g) openPicklijst(g.klant.id, g.periode)
  }

  function handleInpakken() {
    const g = keuze()
    if (g) toonQr(g.klant, 'inpakken')
  }

  function handleInpakkenScan() {
    const g = keuze()
    if (g) navigate(padVan(g.klant.id, '/inpakken-scan'))
  }

  function handleInpaklijst() {
    const g = keuze()
    if (g) openInpaklijst(g.klant.id)
  }

  async function corrigeerPickOpNul(klant) {
    if (!klant?.id || resetBezig) return
    const rapport = pickOpenVan.get(klant.id)
    const stuks = gepicktStuks(rapport)
    const ok = window.confirm(
      `Pickrapport van ${klant.klantcode || 'deze klant'} op 0 zetten?\n\n` +
        `Nu staat er ${stuks} gepickt. Daarna is er niets meer om in te pakken tot er opnieuw gepickt wordt. ` +
        `De voorraad wordt niet gewijzigd.`
    )
    if (!ok) return
    setResetBezig(klant.id)
    setFout(null)
    setMelding(null)
    try {
      await zetLaatstePickrapportOpNul(klant.id, {
        klantcode: klant.klantcode,
        gebruiker: profile?.naam || profile?.email || '',
      })
      setMelding(`Pickrapport van ${klant.klantcode || klant.naam || 'de klant'} staat weer op 0.`)
    } catch (err) {
      setFout(err.message || 'Corrigeren mislukt.')
    } finally {
      setResetBezig('')
    }
  }

  const openRijen = useMemo(() => {
    const rijen = Object.values(openPerKlant).map((k) => ({
      ...k,
      ordernummers: k.ordernummers.slice(0, 5),
    }))
    const gezien = new Set(rijen.map((k) => k.id))
    for (const [id, rapport] of pickOpenVan) {
      if (gezien.has(id)) continue
      rijen.push({
        id,
        klantcode: rapport.klantcode || '',
        naam: rapport.klantNaam || '',
        plaats: '',
        aantalOrders: 0,
        ordernummers: (rapport.ordernummers || []).slice(0, 5),
        alleenPick: true,
      })
    }
    return rijen.sort((a, b) =>
      String(a.klantcode).localeCompare(String(b.klantcode), 'nl', { numeric: true, sensitivity: 'base' })
    )
  }, [openPerKlant, pickOpenVan])

  const loading = loadingKlanten || loadingOrders
  const error = errorKlanten || errorOrders
  const klantInVeld = vindKlantUitZoek()
  const orderUitslag = ordersUitInvoer()

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Picklijsten</h1>
          <div className="page-header-sub">
            Picken en daarna inpakken in dozen. Op telefoon via een QR-code, of als PDF.
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Link className="btn btn-secondary" to="/picklijsten/rapporten">
            Pickrapporten
          </Link>
          <Link className="btn btn-secondary" to="/picklijsten/inpakrapporten">
            Inpakrapporten
          </Link>
          <Link className="btn btn-secondary" to="/looproute">
            Looproute / afstanden
          </Link>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-pad">
            <form onSubmit={handleMobiel}>
            <div className="field">
              <label>Zoek klant</label>
              <input
                type="text"
                value={zoek}
                onChange={(e) => {
                  setZoek(e.target.value)
                  setFout(null)
                }}
                placeholder={`Klantnummer${isMagazijn ? ' of naam' : ', naam of plaats'}, bijv. 5013 of Bonfix…`}
                autoComplete="off"
              />
            </div>
            <div className="field">
              <label>Klant</label>
              <div className="klant-keuze" role="listbox" aria-label="Klant">
                {loadingKlanten ? (
                  <div className="hint" style={{ padding: '8px 10px' }}>
                    Klanten laden…
                  </div>
                ) : gefilterd.length === 0 ? (
                  <div className="hint" style={{ padding: '8px 10px' }}>
                    Geen klanten gevonden.
                  </div>
                ) : (
                  gefilterd.map((k) => (
                    <button
                      type="button"
                      key={k.id}
                      role="option"
                      aria-selected={gekozenId === k.id}
                      className={gekozenId === k.id ? 'geselecteerd' : ''}
                      onClick={() => kiesKlant(k)}
                    >
                      {k.klantcode} — {k.naam}
                      {k.plaats && !isMagazijn ? ` (${k.plaats})` : ''}
                      {openPerKlant[k.id] ? ` · ${openPerKlant[k.id].aantalOrders} open` : ''}
                    </button>
                  ))
                )}
              </div>
              <p className="hint">
                {klantInVeld
                  ? `Gekozen: ${klantInVeld.klantcode} — ${klantInVeld.naam || ''}. `
                  : ''}
                Eerst picken, daarna inpakken: per regel de doos, aan het eind het rapport.
              </p>
            </div>

            <div className="field">
              <label>Ordernummer(s)</label>
              <input
                type="text"
                value={orderInvoer}
                onChange={(e) => {
                  setOrderInvoer(e.target.value)
                  setFout(null)
                }}
                placeholder="Bijv. 24301 of 24301, 24305 — leeg = alle open orders van de klant"
                autoComplete="off"
              />
              <p className="hint">
                {orderUitslag?.orders
                  ? `Alleen ${orderUitslag.orders.length === 1 ? 'order' : 'orders'} ${orderUitslag.orders
                      .map((o) => o.ordernummer)
                      .join(', ')} van ${orderUitslag.klant.klantcode} — ${orderUitslag.klant.naam || ''}. `
                  : orderUitslag?.fout
                    ? `${orderUitslag.fout} `
                    : ''}
                Meerdere ordernummers scheiden met een komma of spatie; ze moeten bij dezelfde klant horen. De klant
                hoeft dan niet gekozen te worden.
              </p>
            </div>

            <div className="field-row">
              <div className="field">
                <label>Leverdatum van</label>
                <input type="date" value={van} max={tot || undefined} onChange={(e) => setVan(e.target.value)} />
              </div>
              <div className="field">
                <label>Leverdatum t/m</label>
                <input type="date" value={tot} min={van || undefined} onChange={(e) => setTot(e.target.value)} />
              </div>
              <div className="field" style={{ alignSelf: 'end' }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setVan('')
                      setTot(vandaag())
                    }}
                  >
                    T/m vandaag
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!van && !tot}
                    onClick={() => {
                      setVan('')
                      setTot('')
                    }}
                  >
                    Alle datums
                  </button>
                </div>
              </div>
            </div>
            <p className="hint" style={{ marginTop: -4 }}>
              {van || tot
                ? `Alleen regels met leverdatum ${periodeTekst(periode)} worden gepickt. `
                : 'Geen datumreeks: alle open regels worden gepickt. '}
              Leverdatum van de orderregel, anders de gewenste leverdatum van de order; regels zonder datum gaan altijd
              mee.
            </p>

            {(fout || error) && (
              <div className="banner banner-danger" style={{ marginBottom: 12 }}>
                {fout || error}
              </div>
            )}
            {melding && (
              <div className="banner banner-info" style={{ marginBottom: 12 }}>
                {melding}
              </div>
            )}
            {foutRapporten && (
              <div className="banner banner-warning" style={{ marginBottom: 12 }}>
                Rapporten laden lukt niet. Vernieuw de pagina. {foutRapporten}
              </div>
            )}

            <div className="picklijst-acties">
              <button type="submit" className="btn btn-primary" disabled={loading}>
                Op telefoon
              </button>
              <button type="button" className="btn btn-secondary" disabled={loading} onClick={handleAfdrukken}>
                PDF picklijst
              </button>
              {klantInVeld && rapportVan.has(klantInVeld.id) && (
                <button type="button" className="btn btn-secondary" onClick={() => openRapport(klantInVeld.id)}>
                  PDF rapport
                </button>
              )}
              {klantInVeld && pickOpenVan.has(klantInVeld.id) && (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={resetBezig === klantInVeld.id}
                  onClick={() => corrigeerPickOpNul(klantInVeld)}
                >
                  {resetBezig === klantInVeld.id ? 'Bezig…' : 'Pick op 0'}
                </button>
              )}
            </div>
            <div className="picklijst-acties" style={{ marginTop: 8 }}>
              <button type="button" className="btn btn-secondary" disabled={loading} onClick={handleInpakken}>
                Inpakken
              </button>
              <button type="button" className="btn btn-secondary" disabled={loading} onClick={handleInpakkenScan}>
                Inpakken met scan + weegschaal
              </button>
              <button type="button" className="btn btn-secondary" disabled={loading} onClick={handleInpaklijst}>
                PDF inpaklijst
              </button>
              {klantInVeld && inpakrapportVan.has(klantInVeld.id) && (
                <button type="button" className="btn btn-secondary" onClick={() => openInpakrapport(klantInVeld.id)}>
                  PDF inpakrapport
                </button>
              )}
            </div>
          </form>
        </div>
      </div>

      {qr && (
        <div className="card pick-qr-kaart" ref={qrRef}>
          <div className="card-pad">
            <h2 style={{ marginBottom: 8 }}>{qr.soort === 'inpakken' ? 'Inpakken' : 'Op telefoon'}</h2>
            {(() => {
              const q = qrVoor(qr.klant, qr.soort, { ...periode, ...(qr.order || {}) })
              return <PicklijstQr klant={q.klant} pad={q.pad} inleiding={q.inleiding} onClose={() => setQr(null)} />
            })()}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-pad" style={{ paddingBottom: 8 }}>
          <strong>Klanten met open orders</strong>
          <p className="hint" style={{ marginTop: 4 }}>
            Snelkoppeling — of vul hierboven zelf een klantnummer in. Staat er ten onrechte iets gepickt, gebruik
            dan <strong>Pick op 0</strong>.
          </p>
        </div>
        {loading ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : openRijen.length === 0 ? (
          <div className="empty-state">Geen open verkooporders om te picken.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Klant</th>
                  <th>Naam</th>
                  <th className="num">Open orders</th>
                  <th>Orders</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {openRijen.map((k) => (
                  <tr key={k.id}>
                    <td>{k.klantcode}</td>
                    <td>{k.naam}</td>
                    <td className="num">{k.aantalOrders}</td>
                    <td>
                      {k.ordernummers.join(', ')}
                      {k.aantalOrders > k.ordernummers.length ? '…' : ''}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="picklijst-acties">
                        <button type="button" className="btn btn-primary btn-sm" onMouseDown={() => toonQr(k, 'picken')}>
                          Op telefoon
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openPicklijst(k.id, periode)}>
                          PDF picklijst
                        </button>
                        {rapportVan.has(k.id) && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openRapport(k.id)}>
                            PDF rapport
                          </button>
                        )}
                        {pickOpenVan.has(k.id) && (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={resetBezig === k.id}
                            onClick={() => corrigeerPickOpNul(k)}
                          >
                            {resetBezig === k.id ? 'Bezig…' : 'Pick op 0'}
                          </button>
                        )}
                        <button type="button" className="btn btn-secondary btn-sm" onMouseDown={() => toonQr(k, 'inpakken')}>
                          Inpakken
                        </button>
                        <Link className="btn btn-secondary btn-sm" to={padVan(k.id, '/inpakken-scan')}>
                          Inpakken met scan
                        </Link>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openInpaklijst(k.id)}>
                          PDF inpaklijst
                        </button>
                        {inpakrapportVan.has(k.id) && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openInpakrapport(k.id)}>
                            PDF inpakrapport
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
    </div>
  )
}
