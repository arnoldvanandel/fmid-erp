import { useEffect, useState } from 'react'
import Modal from '../../components/Modal'
import { formatNumber } from '../../lib/format'
import {
  laadPalletbon,
  maakPalletbon,
  openPalletbonnen,
  regelVanPick,
  totaalDozen,
  zetPickOpPalletbon,
} from '../../lib/palletbonnen'

function aantal(v) {
  return formatNumber(v, Number.isInteger(Number(v)) ? 0 : 2)
}

// Actieve pallet tijdens het picken, per picklijst bewaard op dit toestel.
export function leesActievePallet(sleutel) {
  try {
    const raw = sessionStorage.getItem(sleutel)
    const data = raw ? JSON.parse(raw) : null
    return data?.id ? data : null
  } catch {
    return null
  }
}

export function schrijfActievePallet(sleutel, pallet) {
  try {
    if (pallet) sessionStorage.setItem(sleutel, JSON.stringify({ id: pallet.id, palletnummer: pallet.palletnummer }))
    else sessionStorage.removeItem(sleutel)
  } catch {
    // Opslag kan geblokkeerd zijn; de pallet geldt dan alleen zolang de pagina openstaat.
  }
}

// Balk onder de kop: op welke pallet het gepickte nu komt.
export function PalletBalk({ pallet, onKies }) {
  return (
    <div className="pick-pallet-balk">
      <span>
        {pallet ? (
          <>
            Op pallet <strong>{pallet.palletnummer}</strong>
          </>
        ) : (
          'Geen pallet gekozen'
        )}
      </span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onKies}>
        {pallet ? 'Wissel pallet' : 'Kies pallet'}
      </button>
    </div>
  )
}

// Open palletbon kiezen of een nieuwe maken (met klant en ordernummer van de picklijst).
export function PalletKiezer({ huidig, klant, ordernummer, gebruiker, onGekozen, onSluiten }) {
  const [bonnen, setBonnen] = useState(null)
  const [fout, setFout] = useState(null)
  const [bezig, setBezig] = useState(false)

  useEffect(() => {
    let actief = true
    openPalletbonnen()
      .then((lijst) => {
        if (!actief) return
        // Pallets van deze klant eerst.
        const vanKlant = (b) => (klant?.klantcode && b.klantcode === klant.klantcode ? 0 : 1)
        setBonnen([...lijst].sort((a, b) => vanKlant(a) - vanKlant(b)))
      })
      .catch((err) => actief && setFout(err.message))
    return () => {
      actief = false
    }
  }, [klant])

  async function nieuw() {
    setBezig(true)
    setFout(null)
    try {
      const { id, palletnummer } = await maakPalletbon({
        gebruiker,
        gegevens: {
          klantId: klant?.id && !String(klant.id).startsWith('code:') ? klant.id : '',
          klantcode: klant?.klantcode || '',
          klantNaam: klant?.naam || '',
          ordernummer: ordernummer || '',
        },
      })
      onGekozen({ id, palletnummer })
    } catch (err) {
      setFout(err.message)
      setBezig(false)
    }
  }

  return (
    <Modal title="Pallet kiezen" onClose={onSluiten} width={460}>
      <p className="hint" style={{ marginTop: 0 }}>
        Na elk bevestigd artikel vul je in hoeveel dozen er op deze pallet gaan.
      </p>
      <button type="button" className="btn btn-primary" style={{ width: '100%' }} onClick={nieuw} disabled={bezig}>
        {bezig ? 'Bezig…' : '+ Nieuwe pallet'}
      </button>
      {fout && (
        <div className="banner banner-danger" style={{ marginTop: 12 }}>
          {fout}
        </div>
      )}
      <div className="opv-locaties" style={{ marginTop: 12 }}>
        {bonnen === null ? (
          <span className="hint">Open palletbonnen laden…</span>
        ) : bonnen.length === 0 ? (
          <span className="hint">Geen open palletbonnen.</span>
        ) : (
          bonnen.map((b) => (
            <button
              key={b.id}
              type="button"
              className={'opv-locatie kolom' + (huidig?.id === b.id ? ' actief' : '')}
              onClick={() => onGekozen({ id: b.id, palletnummer: b.palletnummer })}
            >
              <strong>{b.palletnummer}</strong>
              <span>
                {[b.klantcode, b.klantNaam].filter(Boolean).join(' — ') || 'Geen klant'}
                {b.ordernummer ? ` · order ${b.ordernummer}` : ''}
              </span>
              <span>
                {(b.regels || []).length} {(b.regels || []).length === 1 ? 'regel' : 'regels'} · {totaalDozen(b.regels)}{' '}
                dozen
              </span>
            </button>
          ))
        )}
      </div>
      {huidig && (
        <button
          type="button"
          className="btn btn-ghost"
          style={{ width: '100%', marginTop: 12 }}
          onClick={() => onGekozen(null)}
        >
          Zonder pallet verder picken
        </button>
      )}
    </Modal>
  )
}

function leesGetal(v) {
  const n = Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? n : 0
}

// Na "Bevestig": hoeveel volle dozen en hoeveel stuks in de rest-doos gaan op de pallet.
export function PalletVraag({ pallet, stap, gepakt, onKlaar, onWissel }) {
  const [bon, setBon] = useState(null)
  const [volle, setVolle] = useState('')
  const [rest, setRest] = useState('')
  const [perDoos, setPerDoos] = useState(Number(stap.stuksPerDoos) > 0 ? String(stap.stuksPerDoos) : '')
  const [fout, setFout] = useState(null)
  const [bezig, setBezig] = useState(false)

  useEffect(() => {
    let actief = true
    laadPalletbon(pallet.id)
      .then((b) => {
        if (!actief) return
        setBon(b)
        const bestaand = regelVanPick(b, stap.sleutel)
        if (bestaand) {
          setVolle(String(bestaand.volleDozen ?? ''))
          setRest(bestaand.rest ? String(bestaand.rest) : '')
          if (Number(bestaand.perDoos) > 0) setPerDoos(String(bestaand.perDoos))
        }
        if (b.status === 'afgerond') setFout(`Palletbon ${b.palletnummer} is al afgerond. Kies een andere pallet.`)
      })
      .catch((err) => actief && setFout(err.message))
    return () => {
      actief = false
    }
  }, [pallet.id, stap.sleutel])

  const per = leesGetal(perDoos)
  const stuks = Math.floor(leesGetal(volle)) * per + leesGetal(rest)
  const voorstelVol = per > 0 ? Math.floor(gepakt / per) : 0
  const voorstelRest = per > 0 ? Math.round((gepakt - voorstelVol * per) * 1000) / 1000 : 0
  const bestaand = bon ? regelVanPick(bon, stap.sleutel) : null

  async function opslaan(leeg = false) {
    setBezig(true)
    setFout(null)
    try {
      await zetPickOpPalletbon(pallet.id, {
        stapSleutel: stap.sleutel,
        artikelId: stap.artikelId,
        artikelnummer: stap.artikelnummer,
        artikelnaam: stap.artikelnaam,
        perDoos: per,
        volleDozen: leeg ? 0 : leesGetal(volle),
        rest: leeg ? 0 : leesGetal(rest),
      })
      onKlaar(leeg ? null : `${stap.artikelnummer} staat op pallet ${pallet.palletnummer}.`)
    } catch (err) {
      setFout(err.message)
      setBezig(false)
    }
  }

  const eenheid = stap.eenheid || 'stuks'
  return (
    <Modal title={`Op pallet ${pallet.palletnummer}`} onClose={() => onKlaar(null)} width={460}>
      <div style={{ marginBottom: 12 }}>
        <strong style={{ fontSize: 18 }}>{stap.artikelnummer}</strong>
        {stap.artikelnaam ? <div className="hint">{stap.artikelnaam}</div> : null}
        <div className="hint">
          Gepickt: {aantal(gepakt)} {eenheid}
          {per > 0
            ? ` · voorstel ${voorstelVol} ${voorstelVol === 1 ? 'volle doos' : 'volle dozen'}${voorstelRest > 0 ? ` + rest-doos van ${aantal(voorstelRest)}` : ''}`
            : ''}
        </div>
      </div>
      <div className="field-row" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <div className="field">
          <label htmlFor="pv-volle">Volle dozen</label>
          <input
            id="pv-volle"
            type="number"
            inputMode="numeric"
            min="0"
            value={volle}
            onChange={(e) => setVolle(e.target.value)}
            placeholder={per > 0 ? String(voorstelVol) : '0'}
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="pv-per">Per volle doos</label>
          <input
            id="pv-per"
            type="number"
            inputMode="numeric"
            min="0"
            value={perDoos}
            onChange={(e) => setPerDoos(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="pv-rest">Rest doos (stuks)</label>
          <input
            id="pv-rest"
            type="number"
            inputMode="numeric"
            min="0"
            value={rest}
            onChange={(e) => setRest(e.target.value)}
            placeholder={per > 0 && voorstelRest > 0 ? String(voorstelRest) : '0'}
          />
        </div>
      </div>
      {per > 0 && voorstelVol + voorstelRest > 0 && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setVolle(String(voorstelVol))
            setRest(voorstelRest > 0 ? String(voorstelRest) : '')
          }}
        >
          Voorstel invullen
        </button>
      )}
      {per > 0 && (volle !== '' || rest !== '') && Math.abs(stuks - gepakt) > 1e-6 && (
        <div className="banner banner-warning" style={{ marginTop: 8 }}>
          Dat is {aantal(stuks)} {eenheid}, gepickt is {aantal(gepakt)}. Klopt dat?
        </div>
      )}
      {bestaand && (
        <p className="hint">Dit artikel stond al op deze pallet; de regel wordt aangepast.</p>
      )}
      {fout && (
        <div className="banner banner-danger" style={{ marginTop: 8 }}>
          {fout}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-secondary" onClick={onWissel} disabled={bezig}>
          Andere pallet
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => (bestaand ? opslaan(true) : onKlaar(null))}
          disabled={bezig}
        >
          {bestaand ? 'Van pallet halen' : 'Niet op pallet'}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          style={{ flex: 1 }}
          onClick={() => opslaan(false)}
          disabled={bezig || !bon || bon.status === 'afgerond' || (leesGetal(volle) === 0 && leesGetal(rest) === 0)}
        >
          {bezig ? 'Bezig…' : 'Op pallet'}
        </button>
      </div>
    </Modal>
  )
}
