import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import BarcodeCamera, { CameraIcoon } from '../../components/BarcodeCamera'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { haalArtikelOpBarcode } from '../../lib/artikelZoeken'
import { formatNumber } from '../../lib/format'
import {
  aantalPerDoos,
  controleDozen,
  dozenVanRegel,
  heropenPalletbon,
  klantVanOrder,
  laadPalletbon,
  rondPalletbonAf,
  slaPalletbonOp,
  stuksVanRegel,
  totaalDozen,
} from '../../lib/palletbonnen'

function aantal(v) {
  return formatNumber(v, Number.isInteger(Number(v)) ? 0 : 2)
}

function klantLabel(k) {
  return [k.klantcode, k.naam || k.klantNaam].filter(Boolean).join(' — ')
}

// Getal uit een invoerveld; leeg blijft leeg.
function leesVeld(waarde) {
  if (waarde === '' || waarde === null || waarde === undefined) return ''
  const n = Number(String(waarde).replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : ''
}

// Eén palletbon invullen, op telefoon of pc: scan per doos de barcode (of typ
// het artikelnummer); elke scan telt één volle doos. Een niet-volle doos vul je
// bij "Rest" in (stuks). Aan het eind tel je de dozen op de pallet ter controle.
export default function PalletbonInvoer() {
  const { id } = useParams()
  const { profile } = useAuth()
  const gebruiker = profile?.naam || profile?.email || ''
  const { data: klanten } = useCollection('klanten', { orderByField: 'klantcode' })
  const [bon, setBon] = useState(null)
  const [laadFout, setLaadFout] = useState(null)
  const [fout, setFout] = useState(null)
  const [melding, setMelding] = useState(null)
  const [opslaanFout, setOpslaanFout] = useState(null)
  const [opslaan, setOpslaan] = useState('')
  const [scanTekst, setScanTekst] = useState('')
  const [scanBezig, setScanBezig] = useState(false)
  const [camera, setCamera] = useState(false)
  const [klantTekst, setKlantTekst] = useState('')
  const [laatste, setLaatste] = useState('')
  const [bezig, setBezig] = useState(false)
  const timer = useRef(null)
  const teBewaren = useRef(null)
  const scanRef = useRef(null)
  // Laatste stand, voor een scan die klaar is terwijl er al iets anders gewijzigd is.
  const bonRef = useRef(null)
  bonRef.current = bon

  useEffect(() => {
    let actief = true
    laadPalletbon(id)
      .then((b) => {
        if (!actief) return
        setBon(b)
        setKlantTekst(b.klantcode ? klantLabel(b) : '')
      })
      .catch((err) => actief && setLaadFout(err.message))
    return () => {
      actief = false
    }
  }, [id])

  useEffect(() => {
    if (bon) document.title = `Palletbon ${bon.palletnummer}`
  }, [bon])

  const schrijf = useCallback(async () => {
    const wijziging = teBewaren.current
    teBewaren.current = null
    if (!wijziging) return
    setOpslaan('bezig')
    try {
      await slaPalletbonOp(id, wijziging)
      setOpslaanFout(null)
      setOpslaan(teBewaren.current ? 'bezig' : 'klaar')
    } catch (err) {
      setOpslaanFout(`Opslaan is niet gelukt: ${err.message}`)
      setOpslaan('')
    }
  }, [id])

  // Elke wijziging gaat na een korte pauze naar Firestore.
  function wijzig(velden) {
    setBon((b) => ({ ...b, ...velden }))
    teBewaren.current = { ...(teBewaren.current || {}), ...velden }
    setOpslaan('bezig')
    clearTimeout(timer.current)
    timer.current = setTimeout(schrijf, 500)
  }

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      schrijf()
    },
    [schrijf]
  )

  const afgerond = bon?.status === 'afgerond'
  const regels = useMemo(() => bon?.regels || [], [bon])
  const dozen = totaalDozen(regels)
  const controle = bon ? controleDozen(bon) : null

  function wijzigRegel(sleutel, velden) {
    wijzig({ regels: regels.map((r) => (r.sleutel === sleutel ? { ...r, ...velden } : r)) })
  }

  function verwijderRegel(r) {
    if (!confirm(`${r.artikelnummer} van de pallet halen?`)) return
    wijzig({ regels: regels.filter((x) => x.sleutel !== r.sleutel) })
  }

  async function voegDoosToe(code) {
    const waarde = String(code || '').trim()
    if (!waarde || afgerond) return
    setScanBezig(true)
    setFout(null)
    setMelding(null)
    try {
      const artikel = await haalArtikelOpBarcode(waarde)
      if (!artikel) {
        setFout(`Geen artikel met barcode of artikelnummer "${waarde}".`)
        return
      }
      const sleutel = artikel.id
      const regels = bonRef.current?.regels || []
      const bestaand = regels.find((r) => r.sleutel === sleutel)
      let nieuweRegels
      let nu
      if (bestaand) {
        nu = Math.floor(Number(bestaand.volleDozen) || 0) + 1
        nieuweRegels = regels.map((r) => (r.sleutel === sleutel ? { ...r, volleDozen: nu } : r))
      } else {
        nu = 1
        nieuweRegels = [
          ...regels,
          {
            sleutel,
            artikelId: artikel.id,
            artikelnummer: artikel.artikelnummer || '',
            artikelnaam: artikel.naam || '',
            perDoos: await aantalPerDoos(artikel),
            volleDozen: 1,
            rest: '',
          },
        ]
      }
      wijzig({ regels: nieuweRegels })
      setLaatste(sleutel)
      setScanTekst('')
      setMelding(`+1 doos ${artikel.artikelnummer} (nu ${nu} ${nu === 1 ? 'volle doos' : 'volle dozen'})`)
    } catch (err) {
      setFout(err.message)
    } finally {
      setScanBezig(false)
      scanRef.current?.focus()
    }
  }

  async function orderGewijzigd(waarde) {
    const nummer = String(waarde || '').trim()
    if (!nummer || bon.klantcode) return
    try {
      const klant = await klantVanOrder(nummer)
      if (klant) {
        wijzig(klant)
        setKlantTekst(klantLabel(klant))
      }
    } catch {
      // De klant kan ook met de hand gekozen worden.
    }
  }

  function klantGewijzigd(tekst) {
    setKlantTekst(tekst)
    const t = tekst.trim().toLowerCase()
    if (!t) {
      wijzig({ klantId: '', klantcode: '', klantNaam: '' })
      return
    }
    const k =
      klanten.find((x) => klantLabel(x).toLowerCase() === t) ||
      klanten.find((x) => String(x.klantcode ?? '').trim().toLowerCase() === t)
    if (k) wijzig({ klantId: k.id, klantcode: k.klantcode || '', klantNaam: k.naam || '' })
  }

  async function afronden() {
    clearTimeout(timer.current)
    await schrijf()
    setBezig(true)
    setFout(null)
    try {
      await rondPalletbonAf(id, { gebruiker })
      setBon((b) => ({ ...b, status: 'afgerond' }))
      setMelding('De palletbon is afgerond.')
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
    }
  }

  async function heropenen() {
    setBezig(true)
    setFout(null)
    try {
      await heropenPalletbon(id)
      setBon((b) => ({ ...b, status: 'open' }))
      setMelding(null)
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
    }
  }

  if (laadFout) {
    return (
      <div className="center-screen">
        <div className="banner banner-danger">{laadFout}</div>
      </div>
    )
  }

  if (!bon) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    )
  }

  const klantGekozen = Boolean(bon.klantcode)

  return (
    <div className="pick-mobiel">
      <header className="pick-mobiel-kop">
        <Link to="/palletbonnen">Terug</Link>
        <div className="pick-mobiel-kop-midden">
          <strong>Palletbon {bon.palletnummer}</strong>
          <span>{klantGekozen ? klantLabel(bon) : 'Nog geen klant'}</span>
        </div>
        <Link to={`/palletbonnen/${id}/afdruk`}>PDF</Link>
      </header>

      <div className="pick-mobiel-inhoud">
        <div className="pallet-inhoud">
          <div className="pick-mobiel-kaart">
            <div className="field-row">
              <div className="field">
                <label htmlFor="pallet-order">FMI order nr.</label>
                <input
                  id="pallet-order"
                  type="text"
                  value={bon.ordernummer || ''}
                  onChange={(e) => wijzig({ ordernummer: e.target.value })}
                  onBlur={(e) => orderGewijzigd(e.target.value)}
                  disabled={afgerond}
                  autoComplete="off"
                  placeholder="Bijv. 7083"
                />
              </div>
              <div className="field">
                <label htmlFor="pallet-datum">Datum</label>
                <input
                  id="pallet-datum"
                  type="date"
                  value={bon.datum || ''}
                  onChange={(e) => wijzig({ datum: e.target.value })}
                  disabled={afgerond}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="pallet-klant">Klant</label>
              <input
                id="pallet-klant"
                type="text"
                list="pallet-klanten"
                value={klantTekst}
                onChange={(e) => klantGewijzigd(e.target.value)}
                disabled={afgerond}
                autoComplete="off"
                placeholder="Klantnummer of naam"
              />
              <datalist id="pallet-klanten">
                {klanten.map((k) => (
                  <option key={k.id} value={klantLabel(k)} />
                ))}
              </datalist>
              <p className="hint">
                {klantGekozen
                  ? `Gekozen: ${klantLabel(bon)}.`
                  : 'Vul het ordernummer in, dan komt de klant uit de verkooporder. Of kies de klant zelf.'}
              </p>
            </div>
          </div>

          {!afgerond && (
            <div className="pick-mobiel-kaart" style={{ marginTop: 12 }}>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="pallet-scan">Scan een doos</label>
                <div className="artikel-met-scan">
                  <input
                    id="pallet-scan"
                    ref={scanRef}
                    type="text"
                    value={scanTekst}
                    onChange={(e) => setScanTekst(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return
                      e.preventDefault()
                      voegDoosToe(scanTekst)
                    }}
                    placeholder="Barcode of artikelnummer + Enter"
                    autoComplete="off"
                    autoFocus
                    disabled={scanBezig}
                  />
                  <button
                    type="button"
                    className="artikel-scan-knop"
                    onClick={() => setCamera(true)}
                    disabled={scanBezig}
                    aria-label="Barcode scannen met de camera"
                    title="Barcode scannen met de camera"
                  >
                    <CameraIcoon />
                  </button>
                </div>
                <p className="hint">
                  {scanBezig
                    ? 'Barcode zoeken…'
                    : 'Elke scan telt één volle doos. Een niet-volle doos vul je hieronder bij "Rest" in.'}
                </p>
              </div>
              {melding && <div className="banner banner-info">{melding}</div>}
              {fout && <div className="banner banner-danger">{fout}</div>}
            </div>
          )}

          {afgerond && (
            <div className="banner banner-info" style={{ marginTop: 12 }}>
              Deze palletbon is afgerond. Heropen hem om nog iets te wijzigen.
            </div>
          )}
          {afgerond && fout && (
            <div className="banner banner-danger" style={{ marginTop: 12 }}>
              {fout}
            </div>
          )}
          {opslaanFout && (
            <div className="banner banner-danger" style={{ marginTop: 12 }}>
              {opslaanFout}
            </div>
          )}

          <div className="pick-mobiel-kaart" style={{ marginTop: 12, gap: 0 }}>
            <div className="pick-mobiel-label" style={{ marginBottom: 8 }}>
              Op de pallet
            </div>
            {regels.length === 0 ? (
              <p className="hint">Nog niets gescand.</p>
            ) : (
              regels.map((r, i) => (
                <div key={r.sleutel} className={'pallet-regel' + (r.sleutel === laatste ? ' actief' : '')}>
                  <div className="pallet-regel-kop">
                    <span className="pallet-regel-nr">{i + 1}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong>{r.artikelnummer}</strong>
                      {r.artikelnaam ? <div className="hint">{r.artikelnaam}</div> : null}
                    </div>
                    {!afgerond && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => verwijderRegel(r)}
                        aria-label={`${r.artikelnummer} verwijderen`}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <div className="pallet-regel-velden">
                    <div className="field">
                      <label>Volle dozen</label>
                      <div className="pallet-stapper">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={afgerond || !(Number(r.volleDozen) > 0)}
                          onClick={() => wijzigRegel(r.sleutel, { volleDozen: Math.max(0, (Number(r.volleDozen) || 0) - 1) })}
                          aria-label="Eén volle doos minder"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          value={r.volleDozen}
                          onChange={(e) => wijzigRegel(r.sleutel, { volleDozen: leesVeld(e.target.value) })}
                          disabled={afgerond}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={afgerond}
                          onClick={() => wijzigRegel(r.sleutel, { volleDozen: (Number(r.volleDozen) || 0) + 1 })}
                          aria-label="Eén volle doos meer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label>Per volle doos</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={r.perDoos}
                        onChange={(e) => wijzigRegel(r.sleutel, { perDoos: leesVeld(e.target.value) })}
                        disabled={afgerond}
                      />
                    </div>
                    <div className="field">
                      <label>Rest doos (stuks)</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={r.rest}
                        onChange={(e) => wijzigRegel(r.sleutel, { rest: leesVeld(e.target.value) })}
                        disabled={afgerond}
                        placeholder="0"
                      />
                    </div>
                  </div>
                  <div className="hint">
                    {dozenVanRegel(r)} {dozenVanRegel(r) === 1 ? 'doos' : 'dozen'} op deze regel
                    {Number(r.perDoos) > 0 ? ` · ${aantal(stuksVanRegel(r))} stuks` : ''}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <footer className="pick-mobiel-voet">
        <div className="pallet-inhoud">
          <div className="field-row" style={{ alignItems: 'end', gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>Totaal aantal dozen</label>
              <div className="pallet-totaal">{dozen}</div>
            </div>
            <div className="field">
              <label htmlFor="pallet-geteld">Geteld op de pallet</label>
              <input
                id="pallet-geteld"
                type="number"
                inputMode="numeric"
                min="0"
                value={bon.getelDozen ?? ''}
                onChange={(e) => {
                  const v = leesVeld(e.target.value)
                  wijzig({ getelDozen: v === '' ? null : Math.floor(v) })
                }}
                disabled={afgerond}
                placeholder="Tel de dozen"
              />
            </div>
          </div>
          {controle === false && (
            <div className="banner banner-warning" style={{ fontSize: 15, padding: 10, border: 0 }}>
              Geteld {bon.getelDozen}, gescand {dozen}. Tel opnieuw of pas de regels aan.
            </div>
          )}
          {controle === true && !afgerond && <p className="hint">Het aantal dozen klopt.</p>}
          <label className="pallet-vinkje">
            <input
              type="checkbox"
              checked={Boolean(bon.pakbonGemaakt)}
              onChange={(e) => wijzig({ pakbonGemaakt: e.target.checked })}
              disabled={afgerond}
            />
            Pakbon gemaakt
          </label>
          <div className="pick-mobiel-voet-acties" style={{ marginTop: 4 }}>
            {afgerond ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={heropenen} disabled={bezig}>
                  Heropenen
                </button>
                <Link className="btn btn-primary" style={{ flex: 1 }} to={`/palletbonnen/${id}/afdruk`}>
                  PDF palletbon
                </Link>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1, minHeight: 52 }}
                onClick={afronden}
                disabled={bezig || controle !== true || regels.length === 0}
                title={controle !== true ? 'Vul eerst het getelde aantal dozen in; dat moet kloppen.' : undefined}
              >
                {bezig ? 'Bezig…' : 'Afronden'}
              </button>
            )}
          </div>
          <p className="hint">{opslaan === 'bezig' ? 'Opslaan…' : opslaan === 'klaar' ? 'Opgeslagen.' : ''}</p>
        </div>
      </footer>

      {camera && (
        <BarcodeCamera
          onCode={(code) => {
            setCamera(false)
            voegDoosToe(code)
          }}
          onSluiten={() => setCamera(false)}
        />
      )}
    </div>
  )
}
