import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BRON_LABEL, bronVan, useMutaties } from '../../hooks/useMutaties'
import { useAuth } from '../../contexts/AuthContext'
import { useVoorraadArtikelen } from '../../hooks/useVoorraadArtikelen'
import { telArtikelen, useArtikelZoeken } from '../../lib/artikelZoeken'
import { formatDateTime, formatNumber } from '../../lib/format'
import Modal from '../../components/Modal'
import AxaptaSyncKnop from '../../components/AxaptaSyncKnop'
import { TelefoonQr } from '../../components/PicklijstQrVenster'
import MutatieForm from './MutatieForm'

const TYPE_LABEL = { in: 'In', uit: 'Uit', correctie: 'Correctie' }
const TYPE_BADGE = { in: 'badge-success', uit: 'badge-danger', correctie: 'badge-neutral' }

export default function VoorraadOverzicht() {
  const { isMagazijn } = useAuth()
  // Zonder zoekterm: alleen artikelen met voorraad of een minimumvoorraad.
  // Met zoekterm: zoeken in alle artikelen (bijv. om een eerste mutatie te boeken).
  const {
    artikelen: voorraadArtikelen,
    laag,
    totalenPerArtikel,
    standenPerArtikel,
    loading: loadingVoorraad,
  } = useVoorraadArtikelen()
  const { mutaties, loading: loadingMutaties } = useMutaties({ max: 20 })

  const [search, setSearch] = useState('')
  const [alleenLaag, setAlleenLaag] = useState(false)
  // Bij zoeken standaard alleen artikelen met voorraad; aanvinken om een
  // artikel zonder voorraad te vinden (bijv. voor een eerste mutatie).
  const [ookZonder, setOokZonder] = useState(false)
  const [mutatieVoor, setMutatieVoor] = useState(null)
  const [qrOpen, setQrOpen] = useState(false)
  const [aantalArtikelen, setAantalArtikelen] = useState(null)
  const zoeken = search.trim() !== ''
  const { artikelen: zoekResultaten, loading: loadingZoeken } = useArtikelZoeken(zoeken ? search : '', {
    max: 100,
  })

  useEffect(() => {
    telArtikelen()
      .then(setAantalArtikelen)
      .catch(() => setAantalArtikelen(null))
  }, [])

  const loadingArtikelen = zoeken ? loadingZoeken : loadingVoorraad

  const filtered = useMemo(() => {
    const bron = alleenLaag
      ? laag
      : zoeken
        ? zoekResultaten.filter((a) => ookZonder || (totalenPerArtikel[a.id] || 0) !== 0)
        : voorraadArtikelen
    if (!alleenLaag || !zoeken) return bron
    const ids = new Set(zoekResultaten.map((a) => a.id))
    return bron.filter((a) => ids.has(a.id))
  }, [alleenLaag, laag, zoeken, zoekResultaten, voorraadArtikelen, ookZonder, totalenPerArtikel])

  const laagAantal = laag.length
  // Inkoopprijs geldt per inkoopprijsHoeveelheid (bijv. per 100 stuks).
  const voorraadWaarde = voorraadArtikelen.reduce(
    (sum, a) =>
      sum +
      (totalenPerArtikel[a.id] || 0) *
        ((Number(a.inkoopprijs) || 0) / (Number(a.inkoopprijsHoeveelheid) || 1)),
    0
  )

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Voorraad</h1>
          <div className="page-header-sub">Actuele voorraadstand per locatie en mutaties</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          {!isMagazijn && <AxaptaSyncKnop />}
          <Link className="btn btn-secondary" to="/voorraad/op-voorraad/rapport">
            Rapport
          </Link>
          <button type="button" className="btn btn-primary" onClick={() => setQrOpen(true)}>
            Op voorraad zetten
          </button>
        </div>
      </div>

      <div className="stat-row">
        <div className="card stat-card">
          <div className="label">Aantal artikelen</div>
          <div className="value">{aantalArtikelen === null ? '…' : formatNumber(aantalArtikelen)}</div>
        </div>
        <div className="card stat-card">
          <div className="label">Laag in voorraad</div>
          <div className="value" style={{ color: laagAantal > 0 ? 'var(--color-warning)' : undefined }}>
            {laagAantal}
          </div>
        </div>
        {!isMagazijn && (
          <div className="card stat-card">
            <div className="label">Voorraadwaarde (inkoop)</div>
            <div className="value">
              {voorraadWaarde.toLocaleString('nl-NL', { style: 'currency', currency: 'EUR' })}
            </div>
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-pad" style={{ paddingBottom: 0 }}>
          <div className="data-table-toolbar">
            <input
              className="search-input"
              type="text"
              placeholder="Zoek op artikelnummer, naam of zoeknaam…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={alleenLaag}
                onChange={(e) => setAlleenLaag(e.target.checked)}
                style={{ width: 'auto' }}
              />
              Alleen lage voorraad
            </label>
            {zoeken && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={ookZonder}
                  onChange={(e) => setOokZonder(e.target.checked)}
                  style={{ width: 'auto' }}
                />
                Ook artikelen zonder voorraad
              </label>
            )}
          </div>
        </div>

        {loadingArtikelen ? (
          <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            {zoeken
              ? ookZonder
                ? 'Geen artikelen gevonden.'
                : 'Geen artikelen met voorraad gevonden. Vink "Ook artikelen zonder voorraad" aan om een eerste mutatie te boeken.'
              : 'Nog geen artikelen met voorraad. Zoek hierboven een artikel om een mutatie te boeken.'}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Artikelnummer</th>
                  <th>Naam</th>
                  <th>Locaties</th>
                  <th className="num">Totale voorraad</th>
                  <th className="num">Min. voorraad</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => {
                  const totaal = totalenPerArtikel[a.id] || 0
                  const standen = standenPerArtikel[a.id] || []
                  const isLaag = Number(a.minVoorraad) > 0 && totaal <= Number(a.minVoorraad)
                  return (
                    <tr key={a.id}>
                      <td>{a.artikelnummer}</td>
                      <td>{a.naam}</td>
                      <td>
                        {standen.length === 0
                          ? '-'
                          : standen.map((s) => `${s.locatieCode}: ${formatNumber(s.aantal)}`).join(', ')}
                      </td>
                      <td className="num">
                        {formatNumber(totaal)} {a.eenheid}
                        {isLaag && (
                          <span className="badge badge-warning" style={{ marginLeft: 8 }}>
                            laag
                          </span>
                        )}
                      </td>
                      <td className="num">{formatNumber(a.minVoorraad || 0)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="btn btn-secondary btn-sm" onClick={() => setMutatieVoor(a)}>
                          Mutatie boeken
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-pad" style={{ paddingBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <h2>Recente mutaties</h2>
            <Link to="/voorraad/mutaties">Alle mutaties, zoeken en exporteren →</Link>
          </div>
        </div>
        {loadingMutaties ? (
          <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
        ) : mutaties.length === 0 ? (
          <div className="empty-state">Nog geen mutaties geboekt.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Artikel</th>
                  <th>Locatie</th>
                  <th>Type</th>
                  <th className="num">Van</th>
                  <th className="num">Naar</th>
                  <th>Herkomst</th>
                  <th>Reden</th>
                  <th>Door</th>
                </tr>
              </thead>
              <tbody>
                {mutaties.map((m) => (
                  <tr key={m.id} style={{ cursor: 'default' }}>
                    <td>{formatDateTime(m.datum)}</td>
                    <td>
                      {m.artikelnummer} — {m.artikelnaam}
                    </td>
                    <td>{m.locatieCode || '-'}</td>
                    <td>
                      <span className={'badge ' + (TYPE_BADGE[m.type] || 'badge-neutral')}>
                        {TYPE_LABEL[m.type] || m.type}
                      </span>
                    </td>
                    <td className="num">{formatNumber(m.voorraadVoor)}</td>
                    <td className="num">{formatNumber(m.voorraadNa)}</td>
                    <td>
                      {BRON_LABEL[bronVan(m)]}
                      {m.bronNummer && ` ${m.bronNummer}`}
                    </td>
                    <td>{m.reden || '-'}</td>
                    <td>{m.gebruiker || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {qrOpen && (
        <Modal title="Op voorraad zetten" onClose={() => setQrOpen(false)} width={440}>
          <TelefoonQr
            pad="/voorraad/op-voorraad"
            tekst="Scan de code met de telefoon. De pagina om artikelen op voorraad te zetten opent dan."
            alt="QR-code om op voorraad te zetten"
          />
          <p style={{ marginTop: 12 }}>
            <Link to="/voorraad/op-voorraad">Open op dit apparaat</Link>
          </p>
        </Modal>
      )}

      {mutatieVoor && (
        <Modal title="Voorraadmutatie boeken" onClose={() => setMutatieVoor(null)}>
          <MutatieForm
            artikel={mutatieVoor}
            standen={standenPerArtikel[mutatieVoor.id] || []}
            onDone={() => setMutatieVoor(null)}
          />
        </Modal>
      )}
    </div>
  )
}
