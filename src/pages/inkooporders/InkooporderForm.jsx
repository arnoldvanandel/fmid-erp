import { useMemo, useRef, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '../../lib/format'
import { useOpenInkoopVoorArtikel } from '../../hooks/useOpenInkoopVoorArtikel'
import { useOpenVerkoopVoorArtikel } from '../../hooks/useOpenVerkoopVoorArtikel'
import { STATUS_BADGE as VERKOOP_STATUS_BADGE, STATUS_LABEL as VERKOOP_STATUS_LABEL } from '../../lib/verkooporders'
import { mailInkooporder } from '../../lib/inkooporderMail'
import { haalArtikelenOp, haalArtikelOpNummer } from '../../lib/artikelZoeken'
import { inkoopprijsPerEenheid, staffelRegels } from '../../lib/staffel'
import ArtikelKiezer from '../../components/ArtikelKiezer'
import ArtikelVenster from '../../components/ArtikelVenster'
import MailVenster, { MailStatus } from '../../components/MailVenster'
import { GetalCel, gridToets } from '../../components/RegelGrid'
import OntvangstVenster from './OntvangstVenster'
import StickerVenster from './StickerVenster'
import { isBonArtikel } from '../../lib/stickers'
import { vervangendeNummers } from '../../lib/picklijst'
import { maakSjabloonVanInkooporder } from '../../lib/inkoopsjablonen'
import Modal from '../../components/Modal'
import {
  STATUS_LABEL,
  inkooporderEmailadressen,
  laadInkooporderVoorAfdruk,
  rondInkooporderAf,
  verwijderInkooporder,
  verwijderInkooporderRegel,
  voegInkooporderRegelToe,
  wijzigInkooporder,
  wijzigInkooporderRegel,
} from '../../lib/inkooporders'

const STATUSSEN = Object.keys(STATUS_LABEL)

// Bij een A-artikel met BON-tegenhanger gaat 20% op het A-artikel en 80% op het BON-artikel.
const A_DEEL = 0.2

// Het BON-artikel dat bij een A-artikel hoort (zelfde nummer, bijv. A104 15-15
// -> BON104 15-15), of null als het geen A-artikel is of er geen BON-artikel is.
async function zoekBonTegenhanger(artikel) {
  for (const nummer of vervangendeNummers(artikel.artikelnummer)) {
    const bon = await haalArtikelOpNummer(nummer)
    if (bon && !bon.geblokkeerd) return bon
  }
  return null
}

// Overzicht van wat er van één artikel openstaat: nog te leveren aan klanten
// (verkoop) en nog te ontvangen van leveranciers (inkoop). De regels van de
// order die je nu bewerkt tellen mee, maar staan gemarkeerd.
function OpenOrdersPaneel({ artikel, openVerkoop, openInkoop, huidigeOrderId }) {
  const eenheid = artikel.eenheid ? ` ${artikel.eenheid}` : ''
  const blok = (titel, data, kolomNaam, rij) => (
    <div style={{ flex: 1, minWidth: 320 }}>
      <h4 style={{ margin: '0 0 6px' }}>
        {titel}:{' '}
        <strong>{data.loading ? '…' : formatNumber(data.totaal)}</strong>
        {eenheid}
      </h4>
      {data.error && <div className="banner banner-danger">{data.error}</div>}
      {data.loading ? null : data.regels.length === 0 ? (
        <p className="hint" style={{ margin: 0 }}>
          Niets open.
        </p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Order</th>
              <th>{kolomNaam}</th>
              <th className="num">Open</th>
              <th>Leverdatum</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>{data.regels.map(rij)}</tbody>
        </table>
      )}
    </div>
  )

  return (
    <div className="card" style={{ marginTop: 14, padding: 12 }}>
      <h3 style={{ margin: '0 0 10px' }}>Openstaand voor {artikel.artikelnummer}</h3>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        {blok('Te leveren aan klanten', openVerkoop, 'Klant', (r) => (
          <tr key={r.id} style={{ cursor: 'default' }}>
            <td>{r.ordernummer}</td>
            <td>
              {r.klantcode}
              {r.klantNaam ? ` — ${r.klantNaam}` : ''}
            </td>
            <td className="num">{formatNumber(r.open)}</td>
            <td>{r.leverdatum ? formatDate(r.leverdatum) : '-'}</td>
            <td>
              <span className={'badge ' + (VERKOOP_STATUS_BADGE[r.status] || 'badge-neutral')}>
                {VERKOOP_STATUS_LABEL[r.status] || r.status}
              </span>
            </td>
          </tr>
        ))}
        {blok('Nog te ontvangen van leveranciers', openInkoop, 'Leverancier', (r) => (
          <tr key={r.id} style={{ cursor: 'default' }}>
            <td>
              {r.ordernummer}
              {r.order.id === huidigeOrderId && <span className="hint"> (deze order)</span>}
            </td>
            <td>
              {r.leverancierscode}
              {r.leverancierNaam ? ` — ${r.leverancierNaam}` : ''}
            </td>
            <td className="num">{formatNumber(r.open)}</td>
            <td>{r.leverdatum ? formatDate(r.leverdatum) : '-'}</td>
            <td>
              <span className={'badge ' + (INKOOP_STATUS_BADGE[r.status] || 'badge-neutral')}>
                {STATUS_LABEL[r.status] || r.status}
              </span>
            </td>
          </tr>
        ))}
      </div>
    </div>
  )
}

const INKOOP_STATUS_BADGE = {
  concept: 'badge-neutral',
  besteld: 'badge-warning',
  'deels ontvangen': 'badge-warning',
  ontvangen: 'badge-success',
  afgerond: 'badge-neutral',
  geannuleerd: 'badge-danger',
}

export default function InkooporderForm({ inkooporder, onDone }) {
  const { isAdmin, profile } = useAuth()
  const [status, setStatus] = useState(inkooporder.status || 'concept')
  const [verwachteLeverdatum, setVerwachteLeverdatum] = useState(inkooporder.verwachteLeverdatum || '')
  const [besteldatum, setBesteldatum] = useState(inkooporder.besteldatum || '')
  const [referentie, setReferentie] = useState(inkooporder.referentie || '')
  const [offertenummer, setOffertenummer] = useState(inkooporder.offertenummer || '')
  const [besteldDoor, setBesteldDoor] = useState(inkooporder.besteldDoor || '')
  const [levering, setLevering] = useState(inkooporder.levering || '')
  const [opmerkingen, setOpmerkingen] = useState(inkooporder.opmerkingen || '')
  const [saving, setSaving] = useState(false)
  const [mailen, setMailen] = useState(false)
  const [mailGegevens, setMailGegevens] = useState(null)
  const [ontvangstOpen, setOntvangstOpen] = useState(false)
  // Stickervenster: 'knop' (via de knop) of 'naMail' (direct na het mailen van de order).
  const [stickersOpen, setStickersOpen] = useState(null)
  const [hoofdtabelRegel, setHoofdtabelRegel] = useState(null) // dubbelklik op artikel
  const [error, setError] = useState(null)
  // "Opslaan als sjabloon": null = dicht, anders de ingevulde naam.
  const [sjabloonNaam, setSjabloonNaam] = useState(null)
  const [sjabloonMelding, setSjabloonMelding] = useState(null)
  const [afrondenOpen, setAfrondenOpen] = useState(false)

  const { data: regels, loading: loadingRegels } = useCollection('inkooporderregels')

  const regelsVoorOrder = useMemo(
    () =>
      regels
        .filter((r) => r.inkooporderId === inkooporder.id)
        .sort((a, b) => (Number(a.regelnummer) || 0) - (Number(b.regelnummer) || 0)),
    [regels, inkooporder.id]
  )

  const hoogsteRegelnummer = regelsVoorOrder.reduce(
    (max, r) => Math.max(max, Number(r.regelnummer) || 0),
    0
  )
  const heeftBonArtikelen = regelsVoorOrder.some((r) => isBonArtikel(r.artikelnummer))
  const teOntvangen = regelsVoorOrder.some((r) => (Number(r.ontvangen) || 0) < Number(r.aantal))
  const totaalbedrag = regelsVoorOrder.reduce(
    (sum, r) => sum + (Number(r.aantal) || 0) * (Number(r.prijs) || 0),
    0
  )

  const [regelSaving, setRegelSaving] = useState(false)
  // Onderste (nieuwe) regel: na Enter gaat de cursor terug naar het artikelnummer.
  const nieuweRijRef = useRef(null)
  function focusNieuwArtikel() {
    setTimeout(() => nieuweRijRef.current?.querySelector('[data-kolom="artikelnummer"]')?.focus(), 0)
  }
  const [regelError, setRegelError] = useState(null)
  const [geselecteerdeRegel, setGeselecteerdeRegel] = useState(null)

  // De lege regel onderaan de tabel, voor een nieuw artikel. De waarden staan
  // ook in een ref, zodat Enter direct na het verlaten van een cel de laatste
  // invoer meeneemt.
  const LEGE_REGEL = {
    artikelnummer: '',
    artikel: null,
    aantal: '',
    prijs: '',
    leverdatum: '',
    leverancierArtikelnummer: '',
  }
  const [nieuweRegel, setNieuweRegelState] = useState(LEGE_REGEL)
  const nieuweRegelRef = useRef(LEGE_REGEL)
  function setNieuweRegel(updates) {
    nieuweRegelRef.current = { ...nieuweRegelRef.current, ...updates }
    setNieuweRegelState(nieuweRegelRef.current)
  }
  const nieuwArtikel = nieuweRegel.artikel

  // Openstaande orders van het artikel waar je mee bezig bent: dat van de
  // nieuwe regel, of van de regel die je hebt aangeklikt.
  const gekozenRegel = regelsVoorOrder.find((r) => r.id === geselecteerdeRegel)
  const paneelArtikel =
    gekozenRegel && geselecteerdeRegel !== 'nieuw'
      ? { id: gekozenRegel.artikelId, artikelnummer: gekozenRegel.artikelnummer, eenheid: gekozenRegel.eenheid }
      : nieuwArtikel
  const openVerkoop = useOpenVerkoopVoorArtikel(paneelArtikel?.id)
  const openInkoop = useOpenInkoopVoorArtikel(paneelArtikel?.id)

  // Aangeroepen door ArtikelKiezer zodra de ingetypte tekst een bestaand
  // artikelnummer is (of juist niet meer).
  function kiesArtikel(artikel) {
    const updates = { artikel }
    // Inkoopprijzen uit Axapta gelden vaak per 100 of 1000 stuks; een
    // orderregel rekent met de prijs per stuk. Met een staffel hangt de prijs
    // ook af van de hoeveelheid.
    if (artikel) updates.prijs = inkoopprijsPerEenheid(artikel, nieuweRegelRef.current.aantal)
    setNieuweRegel(updates)
  }

  // Nieuwe hoeveelheid in de lege regel: bij een artikel met staffel de prijs
  // opnieuw bepalen.
  function wijzigNieuwAantal(aantal) {
    const updates = { aantal }
    const artikel = nieuweRegelRef.current.artikel
    if (artikel && staffelRegels(artikel.inkoopStaffel).length > 0) {
      updates.prijs = inkoopprijsPerEenheid(artikel, aantal)
    }
    setNieuweRegel(updates)
  }

  // De leverancier heeft de order afgerond: sluiten zonder voorraadmutaties.
  // Ontvangst boeken blijft daarna mogelijk.
  async function handleAfronden() {
    setError(null)
    setSaving(true)
    try {
      await rondInkooporderAf({ inkooporderId: inkooporder.id, gebruiker: profile?.naam || profile?.email })
      setStatus('afgerond')
      setAfrondenOpen(false)
    } catch (err) {
      setError(err.message)
      setAfrondenOpen(false)
    } finally {
      setSaving(false)
    }
  }

  async function handleHeaderSubmit(e) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      await wijzigInkooporder(inkooporder.id, {
        status,
        besteldatum,
        verwachteLeverdatum,
        referentie: referentie.trim(),
        offertenummer: offertenummer.trim(),
        besteldDoor: besteldDoor.trim(),
        levering: levering.trim(),
        opmerkingen: opmerkingen.trim(),
      })
      // Na het opslaan vragen of de order gemaild moet worden (MailVenster).
      // Zonder regels valt er niets te mailen.
      const gegevens = await laadInkooporderVoorAfdruk(inkooporder.id)
      if (gegevens.regels.length === 0) onDone?.()
      else setMailGegevens(gegevens)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function verstuurMail(ontvangers) {
    setMailen(true)
    try {
      await mailInkooporder({
        inkooporderId: inkooporder.id,
        gebruiker: profile?.naam || profile?.email,
        gebruikerEmail: profile?.email,
        handtekening: profile?.handtekening,
        gegevens: mailGegevens,
        ontvangers,
      })
      // Order met BON-artikelen: meteen voorstellen de stickers bij Bonfix te bestellen.
      if (heeftBonArtikelen && !inkooporder.stickersBesteldOp) {
        setMailGegevens(null)
        setStickersOpen('naMail')
      } else onDone?.()
    } finally {
      setMailen(false)
    }
  }

  async function handleSjabloonOpslaan(e) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      await maakSjabloonVanInkooporder({
        naam: sjabloonNaam,
        // Kopvelden zoals ze nu op het scherm staan (ook als nog niet opgeslagen).
        inkooporder: {
          ...inkooporder,
          referentie: referentie.trim(),
          levering: levering.trim(),
          opmerkingen: opmerkingen.trim(),
        },
        regels: regelsVoorOrder,
        gebruiker: profile?.naam || profile?.email,
      })
      setSjabloonMelding(`Sjabloon "${sjabloonNaam.trim()}" opgeslagen.`)
      setSjabloonNaam(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!confirm(`Inkooporder ${inkooporder.ordernummer} verwijderen?`)) return
    setSaving(true)
    try {
      await verwijderInkooporder(inkooporder.id)
      onDone?.()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  async function handleRegelToevoegen() {
    if (regelSaving) return
    setRegelError(null)
    const r = nieuweRegelRef.current
    const artikel = r.artikel || (await haalArtikelOpNummer(r.artikelnummer))
    if (!artikel) {
      setRegelError(
        r.artikelnummer.trim() ? `Artikel "${r.artikelnummer.trim()}" bestaat niet.` : 'Vul een artikelnummer in.'
      )
      return
    }
    setRegelSaving(true)
    try {
      const order = { ...inkooporder, verwachteLeverdatum }
      const totaal = Number(r.aantal)
      // Een A-artikel met een BON-tegenhanger (A104 15-15 -> BON104 15-15):
      // 20% op het A-artikel, 80% op het BON-artikel.
      const bon = Number.isFinite(totaal) && totaal > 0 ? await zoekBonTegenhanger(artikel) : null
      if (!bon) {
        await voegInkooporderRegelToe({
          inkooporder: order,
          artikel,
          aantal: r.aantal,
          prijs: r.prijs === '' ? 0 : r.prijs,
          leverdatum: r.leverdatum,
          leverancierArtikelnummer: r.leverancierArtikelnummer,
          hoogsteRegelnummer,
        })
      } else {
        const aantalA = Math.round(totaal * A_DEEL * 100) / 100
        const aantalBon = Math.round((totaal - aantalA) * 100) / 100
        let volgend = hoogsteRegelnummer
        if (aantalA > 0) {
          // Bij een staffel hoort bij het kleinere aantal een andere prijs.
          const prijsA =
            staffelRegels(artikel.inkoopStaffel).length > 0
              ? inkoopprijsPerEenheid(artikel, aantalA)
              : r.prijs === ''
                ? 0
                : r.prijs
          await voegInkooporderRegelToe({
            inkooporder: order,
            artikel,
            aantal: aantalA,
            prijs: prijsA,
            leverdatum: r.leverdatum,
            leverancierArtikelnummer: r.leverancierArtikelnummer,
            hoogsteRegelnummer: volgend,
          })
          volgend += 10
        }
        await voegInkooporderRegelToe({
          inkooporder: order,
          artikel: bon,
          aantal: aantalBon,
          prijs: inkoopprijsPerEenheid(bon, aantalBon) || 0,
          leverdatum: r.leverdatum,
          hoogsteRegelnummer: volgend,
        })
      }
      setNieuweRegel(LEGE_REGEL)
      focusNieuwArtikel()
    } catch (err) {
      setRegelError(err.message)
    } finally {
      setRegelSaving(false)
    }
  }

  async function handleRegelTekstChange(regel, veld, value) {
    if (value === (regel[veld] || '')) return
    try {
      await wijzigInkooporderRegel(regel.id, { [veld]: value.trim() })
    } catch (err) {
      setRegelError(err.message)
    }
  }

  async function handleRegelVeldChange(regel, veld, value) {
    if (value === '' || Number(value) === Number(regel[veld])) return
    if (veld === 'aantal' && !(Number(value) > 0)) {
      setRegelError('Hoeveelheid moet groter dan 0 zijn.')
      return
    }
    try {
      const updates = { [veld]: Number(value) || 0 }
      // Andere hoeveelheid bij een artikel met staffel: prijs volgt de staffel.
      if (veld === 'aantal' && regel.artikelId) {
        const artikel = (await haalArtikelenOp([regel.artikelId]))[regel.artikelId]
        if (artikel && staffelRegels(artikel.inkoopStaffel).length > 0) {
          updates.prijs = inkoopprijsPerEenheid(artikel, value)
        }
      }
      await wijzigInkooporderRegel(regel.id, updates)
    } catch (err) {
      setRegelError(err.message)
    }
  }

  async function handleRegelVerwijderen(regel) {
    if (!confirm(`Regel ${regel.artikelnummer} verwijderen uit deze inkooporder?`)) return
    try {
      await verwijderInkooporderRegel(regel.id)
      setGeselecteerdeRegel(null)
    } catch (err) {
      setRegelError(err.message)
    }
  }

  return (
    <div>
      {error && <div className="banner banner-danger">{error}</div>}
      {sjabloonMelding && <div className="banner banner-info">{sjabloonMelding}</div>}

      <div className="field-row">
        <div className="field">
          <label>Leverancier</label>
          <input type="text" value={`${inkooporder.leverancierscode} — ${inkooporder.leverancierNaam}`} disabled />
        </div>
        <div className="field">
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSSEN.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Verwachte leverdatum</label>
          <input
            type="date"
            value={verwachteLeverdatum}
            onChange={(e) => setVerwachteLeverdatum(e.target.value)}
          />
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label>Besteldatum</label>
          <input type="date" value={besteldatum} onChange={(e) => setBesteldatum(e.target.value)} />
        </div>
        <div className="field">
          <label>Uw referentie</label>
          <input
            type="text"
            value={referentie}
            onChange={(e) => setReferentie(e.target.value)}
            placeholder="Contactpersoon leverancier"
          />
        </div>
        <div className="field">
          <label>Uw offerte</label>
          <input
            type="text"
            value={offertenummer}
            onChange={(e) => setOffertenummer(e.target.value)}
            placeholder="Offertenummer leverancier"
          />
        </div>
        <div className="field">
          <label>Besteld door</label>
          <input type="text" value={besteldDoor} onChange={(e) => setBesteldDoor(e.target.value)} />
        </div>
        <div className="field">
          <label>Levering</label>
          <input
            type="text"
            value={levering}
            onChange={(e) => setLevering(e.target.value)}
            placeholder="bijv. DAP, EXW of franco huis"
          />
        </div>
      </div>

      <div className="field">
        <label>Opmerkingen (komen onder de regels op de inkooporder)</label>
        <textarea rows={2} value={opmerkingen} onChange={(e) => setOpmerkingen(e.target.value)} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 18 }}>
        <a
          className="btn btn-secondary btn-sm"
          href={`/inkooporders/${inkooporder.id}/afdruk`}
          target="_blank"
          rel="noreferrer"
        >
          PDF / afdrukken
        </a>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={regelsVoorOrder.length === 0}
          title={regelsVoorOrder.length === 0 ? 'Eerst regels toevoegen' : 'Deze order bewaren als vaste bestelling'}
          onClick={() => setSjabloonNaam(inkooporder.leverancierNaam || '')}
        >
          Opslaan als sjabloon
        </button>
        {heeftBonArtikelen && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStickersOpen('knop')}>
            Stickers bestellen
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setOntvangstOpen(true)}
          disabled={!teOntvangen || status === 'geannuleerd' || status === 'concept'}
          title={
            status === 'concept'
              ? 'Eerst bestellen'
              : status === 'geannuleerd'
                ? 'Order is geannuleerd'
                : !teOntvangen
                  ? 'Alles is al ontvangen'
                  : 'Ontvangen goederen op voorraad boeken'
          }
        >
          Ontvangst boeken
        </button>
        {teOntvangen && status !== 'concept' && status !== 'geannuleerd' && status !== 'afgerond' && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setAfrondenOpen(true)}
            title="De leverancier heeft de order afgerond en levert niets meer"
          >
            Afronden
          </button>
        )}
        <button type="button" className="btn btn-primary btn-sm" onClick={handleHeaderSubmit} disabled={saving}>
          {saving ? 'Opslaan…' : 'Opslaan'}
        </button>
      </div>

      {afrondenOpen && (
        <Modal title={`Inkooporder ${inkooporder.ordernummer} afronden`} onClose={() => setAfrondenOpen(false)}>
          <p>
            Gebruik dit als de leverancier de order heeft afgerond en de rest niet meer levert. De order krijgt de
            status <strong>Afgerond</strong> en telt niet meer als openstaand. Er wordt nu{' '}
            <strong>niets op voorraad geboekt</strong>; eerder geboekte ontvangsten blijven staan. Komt er toch nog
            iets binnen, dan kun je via deze inkooporder alsnog ontvangst boeken.
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setAfrondenOpen(false)} disabled={saving}>
              Annuleren
            </button>
            <button type="button" className="btn btn-primary" onClick={handleAfronden} disabled={saving}>
              {saving ? 'Afronden…' : 'Afronden'}
            </button>
          </div>
        </Modal>
      )}

      {sjabloonNaam !== null && (
        <Modal title="Opslaan als sjabloon" onClose={() => setSjabloonNaam(null)}>
          <form onSubmit={handleSjabloonOpslaan}>
            <div className="field">
              <label>Naam sjabloon</label>
              <input type="text" autoFocus value={sjabloonNaam} onChange={(e) => setSjabloonNaam(e.target.value)} />
              <div className="hint">
                Leverancier, kopvelden en de {regelsVoorOrder.length} regels worden bewaard. Een nieuwe order uit dit
                sjabloon krijgt de actuele inkoopprijzen.
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setSjabloonNaam(null)} disabled={saving}>
                Annuleren
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || !sjabloonNaam.trim()}>
                {saving ? 'Opslaan…' : 'Sjabloon opslaan'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {mailGegevens && (
        <MailVenster
          titel={`Inkooporder ${inkooporder.ordernummer} mailen`}
          standaardAdressen={inkooporderEmailadressen(mailGegevens.leverancier)}
          eerderGemaildOp={inkooporder.gemaildOp}
          adressenHint="vaste adressen stel je in bij de leverancier (tabblad Inkooporder)"
          gebruikerEmail={profile?.email}
          bezig={mailen}
          annulerenLabel="Niet mailen"
          buitenTestfase
          onVersturen={verstuurMail}
          onAnnuleren={() => {
            setMailGegevens(null)
            onDone?.()
          }}
        />
      )}

      <MailStatus document={inkooporder} />
      {inkooporder.stickersBesteldOp && (
        <MailStatus
          titel={`Stickers besteld bij Bonfix${inkooporder.stickersBesteldDoor ? ` door ${inkooporder.stickersBesteldDoor}` : ''}, gemaild`}
          document={{
            gemaildNaar: inkooporder.stickersBesteldNaar,
            gemaildCc: inkooporder.stickersBesteldCc,
            gemaildOp: inkooporder.stickersBesteldOp,
            mailId: inkooporder.stickersMailId,
          }}
        />
      )}

      {hoofdtabelRegel && (
        <ArtikelVenster
          artikelId={hoofdtabelRegel.artikelId}
          artikelnummer={hoofdtabelRegel.artikelnummer}
          onClose={() => setHoofdtabelRegel(null)}
        />
      )}

      {stickersOpen && (
        <StickerVenster
          inkooporder={inkooporder}
          regels={regelsVoorOrder}
          profile={profile}
          onKlaar={() => {
            const naMail = stickersOpen === 'naMail'
            setStickersOpen(null)
            if (naMail) onDone?.()
          }}
        />
      )}

      {ontvangstOpen && (
        <OntvangstVenster
          order={inkooporder}
          regels={regelsVoorOrder}
          gebruiker={profile?.naam || profile?.email}
          onKlaar={(resultaat) => {
            setOntvangstOpen(false)
            // De status is in de database bijgewerkt; ook hier, zodat Opslaan hem niet terugzet.
            if (resultaat) setStatus(resultaat.status)
          }}
        />
      )}

      <div className="regel-grid-kop">
        <h3>Orderregels</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          {isAdmin && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!geselecteerdeRegel || geselecteerdeRegel === 'nieuw'}
              onClick={() => {
                const regel = regelsVoorOrder.find((r) => r.id === geselecteerdeRegel)
                if (regel) handleRegelVerwijderen(regel)
              }}
            >
              Regel verwijderen
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleRegelToevoegen} disabled={regelSaving}>
            {regelSaving ? 'Toevoegen…' : '+ Regel toevoegen'}
          </button>
        </div>
      </div>

      {regelError && <div className="banner banner-danger">{regelError}</div>}


      <div className="regel-grid-wrap">
        <table className="regel-grid">
          <thead>
            <tr>
              <th className="regel-grid-selector"></th>
              <th>Artikelnummer</th>
              <th className="num">Hoeveelheid</th>
              <th>Eenheid</th>
              <th className="num">Prijs per stuk</th>
              <th className="num">Nettobedrag</th>
              <th>Artikelnaam</th>
              <th>Leveringsdatum</th>
              <th>Art.nr. leverancier</th>
              <th className="num">Ontvangen</th>
              <th className="num" title="Door de leverancier gemeld (Gereed melden)">Gereed</th>
            </tr>
          </thead>
          <tbody>
            {loadingRegels ? (
              <tr>
                <td colSpan={11} className="regel-grid-leeg">
                  Laden…
                </td>
              </tr>
            ) : (
              regelsVoorOrder.map((r, i) => (
                <tr
                  key={r.id}
                  className={geselecteerdeRegel === r.id ? 'geselecteerd' : ''}
                  onFocus={() => setGeselecteerdeRegel(r.id)}
                  onClick={() => setGeselecteerdeRegel(r.id)}
                >
                  <td className="regel-grid-selector">{geselecteerdeRegel === r.id ? '▸' : ''}</td>
                  <td
                    className="alleen-lezen naar-hoofdtabel"
                    title="Dubbelklik om het artikel te openen"
                    onDoubleClick={() => r.artikelId && setHoofdtabelRegel(r)}
                  >
                    {r.artikelnummer}
                  </td>
                  <td className="num">
                    <GetalCel
                      rij={i}
                      kolom="aantal"
                      value={r.aantal}
                      decimalen={2}
                      onCommit={(v) => handleRegelVeldChange(r, 'aantal', v)}
                    />
                  </td>
                  <td className="alleen-lezen">{r.eenheid}</td>
                  <td className="num">
                    <GetalCel
                      rij={i}
                      kolom="prijs"
                      value={r.prijs}
                      decimalen={2}
                      maxDecimalen={4}
                      onCommit={(v) => handleRegelVeldChange(r, 'prijs', v)}
                    />
                  </td>
                  <td className="num alleen-lezen">
                    {formatNumber((Number(r.aantal) || 0) * (Number(r.prijs) || 0), 2)}
                  </td>
                  <td className="alleen-lezen">{r.artikelnaam}</td>
                  <td>
                    <input
                      type="date"
                      defaultValue={r.leverdatum || ''}
                      onBlur={(e) => handleRegelTekstChange(r, 'leverdatum', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      data-rij={i}
                      data-kolom="leverancierArtikelnummer"
                      defaultValue={r.leverancierArtikelnummer || ''}
                      onKeyDown={gridToets}
                      onBlur={(e) => handleRegelTekstChange(r, 'leverancierArtikelnummer', e.target.value)}
                    />
                  </td>
                  <td className="num alleen-lezen">{formatNumber(r.ontvangen || 0, 0)}</td>
                  <td
                    className="num alleen-lezen"
                    title={r.gereedOp ? `Gemeld ${formatDateTime(r.gereedOp)}${r.gereedDoor ? ` door ${r.gereedDoor}` : ''}` : undefined}
                  >
                    {r.gereed == null ? '' : formatNumber(r.gereed, 0)}
                  </td>
                </tr>
              ))
            )}

            <tr
              ref={nieuweRijRef}
              className={'regel-grid-nieuw' + (geselecteerdeRegel === 'nieuw' ? ' geselecteerd' : '')}
              onFocus={() => setGeselecteerdeRegel('nieuw')}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.target.blur()
                  setTimeout(handleRegelToevoegen, 0)
                }
              }}
            >
              <td className="regel-grid-selector">*</td>
              <td>
                <ArtikelKiezer
                  data-rij={regelsVoorOrder.length}
                  data-kolom="artikelnummer"
                  placeholder="Nieuw artikel…"
                  value={nieuweRegel.artikelnummer}
                  onChange={(artikelnummer) => setNieuweRegel({ artikelnummer })}
                  onKies={kiesArtikel}
                  onKeyDown={gridToets}
                />
              </td>
              <td className="num">
                <GetalCel
                  rij={regelsVoorOrder.length}
                  kolom="aantal"
                  value={nieuweRegel.aantal}
                  decimalen={2}
                  onCommit={wijzigNieuwAantal}
                />
              </td>
              <td className="alleen-lezen">{nieuwArtikel?.eenheid || ''}</td>
              <td className="num">
                <GetalCel
                  rij={regelsVoorOrder.length}
                  kolom="prijs"
                  value={nieuweRegel.prijs}
                  decimalen={2}
                  maxDecimalen={4}
                  onCommit={(v) => setNieuweRegel({ prijs: v })}
                />
              </td>
              <td className="num alleen-lezen">
                {nieuweRegel.aantal !== '' && nieuweRegel.prijs !== ''
                  ? formatNumber(Number(nieuweRegel.aantal) * Number(nieuweRegel.prijs), 2)
                  : ''}
              </td>
              <td className="alleen-lezen">{nieuwArtikel?.naam || ''}</td>
              <td>
                <input
                  type="date"
                  value={nieuweRegel.leverdatum}
                  onChange={(e) => setNieuweRegel({ leverdatum: e.target.value })}
                />
              </td>
              <td>
                <input
                  type="text"
                  data-rij={regelsVoorOrder.length}
                  data-kolom="leverancierArtikelnummer"
                  value={nieuweRegel.leverancierArtikelnummer}
                  onChange={(e) => setNieuweRegel({ leverancierArtikelnummer: e.target.value })}
                  onKeyDown={gridToets}
                />
              </td>
              <td className="alleen-lezen"></td>
              <td className="alleen-lezen"></td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td className="regel-grid-selector"></td>
              <td colSpan={4}>
                {formatNumber(regelsVoorOrder.length)} {regelsVoorOrder.length === 1 ? 'regel' : 'regels'}
              </td>
              <td className="num">{formatNumber(totaalbedrag, 2)}</td>
              <td colSpan={5}>Totaal nettobedrag ({formatCurrency(totaalbedrag)})</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="hint" style={{ marginTop: 6 }}>
        Klik in een cel om te wijzigen; de wijziging wordt opgeslagen zodra je de cel verlaat. Nieuw artikel: vul de
        onderste regel in en druk op Enter. Bij een A-artikel met een BON-artikel (zelfde nummer) komt 20% op het
        A-artikel en 80% op het BON-artikel. Met ↑ en ↓ ga je naar de regel erboven of eronder.
      </p>

      {paneelArtikel?.id && (
        <OpenOrdersPaneel
          artikel={paneelArtikel}
          openVerkoop={openVerkoop}
          openInkoop={openInkoop}
          huidigeOrderId={inkooporder.id}
        />
      )}

      <div className="modal-actions" style={{ justifyContent: isAdmin ? 'space-between' : 'flex-end' }}>
        {isAdmin && (
          <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={saving}>
            Inkooporder verwijderen
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={onDone} disabled={saving}>
          Sluiten
        </button>
      </div>
    </div>
  )
}
