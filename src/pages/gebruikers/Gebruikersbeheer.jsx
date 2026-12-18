import { useEffect, useState } from 'react'
import { doc, updateDoc } from 'firebase/firestore'
import { useInstellingen, wijzigInstellingen } from '../../hooks/useInstellingen'
import { useCollection } from '../../hooks/useCollection'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import { formatDate } from '../../lib/format'
import {
  MONTAGE_DIAMETERS,
  MONTAGE_MARGE_GRAM_STANDAARD,
  MONTAGE_MARGE_PER_DIAMETER_STANDAARD,
  leesMontageMargeTabel,
} from '../../lib/montage'
import { ROL_LABELS } from '../../lib/rollen'
import { XML_PROFIELEN } from '../../lib/factuurXml'

const ROL_BADGES = {
  wachtend: 'badge-warning',
  leverancier: 'badge-neutral',
  magazijn: 'badge-neutral',
  invoer: 'badge-neutral',
  admin: 'badge-success',
}

const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function parseTestAdressen(tekst) {
  return String(tekst || '')
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter(Boolean)
}

// Testfase: zolang aan, gaat alle mail (bevestigingen, pakbonnen, facturen)
// alleen naar de testadressen; inkooporders, stickerbestellingen en aanbiedingen gaan wel echt.
// Wordt afgedwongen in de Cloud Function.
function TestfaseInstelling() {
  const { profile } = useAuth()
  const { instellingen, loading, testfase } = useInstellingen()
  const [adres, setAdres] = useState('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)

  useEffect(() => {
    if (!loading) setAdres(instellingen.testEmail || profile?.email || '')
  }, [loading, instellingen.testEmail, profile?.email])

  async function zet(aan) {
    setFout(null)
    const adressen = parseTestAdressen(adres)
    if (aan) {
      if (adressen.length === 0) {
        setFout('Vul minimaal één testadres in.')
        return
      }
      const ongeldig = adressen.filter((e) => !EMAIL_REGEX.test(e))
      if (ongeldig.length) {
        setFout(`Geen geldig e-mailadres: ${ongeldig.join(', ')}`)
        return
      }
    }
    if (!aan && !confirm('Testfase uitzetten? Vanaf nu gaan mails weer echt naar klanten en leveranciers.')) return
    setBezig(true)
    try {
      await wijzigInstellingen(
        { testfase: aan, testEmail: adressen.join(', ') },
        profile?.naam || profile?.email
      )
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
    }
  }

  return (
    <div className="card card-pad" style={{ marginBottom: 20 }}>
      <h2 style={{ marginTop: 0 }}>Testfase</h2>
      {fout && <div className="banner banner-danger">{fout}</div>}
      <div className={'banner ' + (testfase ? 'banner-warning' : 'banner-info')}>
        {testfase
          ? `De testfase staat aan: mail gaat alleen naar ${instellingen.testEmail}, met [TEST] in het onderwerp. Uitzondering: inkooporders, stickerbestellingen bij Bonfix en aanbiedingen gaan wel direct naar de leverancier of klant.`
          : 'De testfase staat uit: mail gaat naar de echte ontvangers (klanten en leveranciers).'}
      </div>
      <div className="field-row" style={{ alignItems: 'flex-end' }}>
        <div className="field" style={{ maxWidth: 420 }}>
          <label>Testadres</label>
          <input
            type="text"
            value={adres}
            onChange={(e) => setAdres(e.target.value)}
            disabled={bezig}
            placeholder="ava@fmid.nl, wva@fmid.nl"
          />
          <div className="hint">Meerdere adressen scheiden met een komma.</div>
        </div>
        <div className="field" style={{ flex: 0, whiteSpace: 'nowrap' }}>
          {testfase ? (
            <div style={{ display: 'flex', gap: 8 }}>
              {parseTestAdressen(adres).join(', ') !==
                parseTestAdressen(instellingen.testEmail).join(', ') && (
                <button type="button" className="btn btn-secondary" onClick={() => zet(true)} disabled={bezig}>
                  Adres opslaan
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => zet(false)} disabled={bezig}>
                Testfase uitzetten
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => zet(true)} disabled={bezig}>
              Testfase aanzetten
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// Soort XML-bestand bij een factuur: NLCIUS (standaard) of Peppol BIS Billing 3.0.
function FactuurXmlInstelling() {
  const { profile } = useAuth()
  const { instellingen, loading } = useInstellingen()
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)
  const profiel = instellingen.factuurXmlProfiel === 'peppol' ? 'peppol' : 'nlcius'

  async function wijzig(nieuw) {
    setFout(null)
    setBezig(true)
    try {
      await wijzigInstellingen({ factuurXmlProfiel: nieuw }, profile?.naam || profile?.email)
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
    }
  }

  return (
    <div className="card card-pad" style={{ marginBottom: 20 }}>
      <h2 style={{ marginTop: 0 }}>E-factuur (XML)</h2>
      {fout && <div className="banner banner-danger">{fout}</div>}
      <div className="field" style={{ maxWidth: 420 }}>
        <label htmlFor="factuur-xml-profiel">Soort XML-bestand bij een factuur</label>
        <select
          id="factuur-xml-profiel"
          value={profiel}
          onChange={(e) => wijzig(e.target.value)}
          disabled={bezig || loading}
        >
          {Object.entries(XML_PROFIELEN).map(([code, naam]) => (
            <option key={code} value={code}>
              {naam}
            </option>
          ))}
        </select>
        <div className="hint">
          Geldt voor elk XML-bestand dat vanaf nu wordt gemaild, ook bij eerder gemaakte facturen.
        </div>
      </div>
    </div>
  )
}

function leesGramVeld(waarde) {
  const n = Number(String(waarde ?? '').trim().replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

function MontageMargeInstelling() {
  const { profile } = useAuth()
  const { instellingen, loading } = useInstellingen()
  const [standaard, setStandaard] = useState(String(MONTAGE_MARGE_GRAM_STANDAARD))
  const [perDiameter, setPerDiameter] = useState(() =>
    Object.fromEntries(MONTAGE_DIAMETERS.map((d) => [d, String(MONTAGE_MARGE_PER_DIAMETER_STANDAARD[d])]))
  )
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState(null)
  const [melding, setMelding] = useState(null)

  useEffect(() => {
    if (loading) return
    const tabel = leesMontageMargeTabel(instellingen)
    setStandaard(String(tabel.standaardGram))
    setPerDiameter(Object.fromEntries(MONTAGE_DIAMETERS.map((d) => [d, String(tabel.perDiameter[d])])))
  }, [loading, instellingen])

  async function opslaan(e) {
    e?.preventDefault()
    setFout(null)
    setMelding(null)
    const standaardGram = leesGramVeld(standaard)
    if (!(standaardGram > 0) || standaardGram > 200) {
      setFout('Vul een standaardfoutmarge in tussen 0,1 en 200 gram.')
      return
    }
    const opgeslagen = {}
    for (const d of MONTAGE_DIAMETERS) {
      const n = leesGramVeld(perDiameter[d])
      if (!(n > 0) || n > 200) {
        setFout(`Vul voor diameter ${d} een foutmarge in tussen 0,1 en 200 gram.`)
        return
      }
      opgeslagen[d] = Math.round(n * 10) / 10
    }
    setBezig(true)
    try {
      const standaardAfgerond = Math.round(standaardGram * 10) / 10
      await wijzigInstellingen(
        {
          montageMargeStandaardGram: standaardAfgerond,
          montageMargePerDiameter: opgeslagen,
        },
        profile?.naam || profile?.email
      )
      setStandaard(String(standaardAfgerond))
      setPerDiameter(Object.fromEntries(MONTAGE_DIAMETERS.map((d) => [d, String(opgeslagen[d])])))
      setMelding('Foutmarges opgeslagen. Montage gebruikt ze meteen.')
    } catch (err) {
      setFout(err.message)
    } finally {
      setBezig(false)
    }
  }

  return (
    <div className="card card-pad" style={{ marginBottom: 20 }}>
      <h2 style={{ marginTop: 0 }}>Montage foutmarge per diameter</h2>
      <p className="hint" style={{ marginTop: 0 }}>
        Montage leest de diameter (15, 22, 28, 35 of 54) uit de omschrijving, het artikelnummer of de
        afmetingen. Is die niet te herleiden, dan geldt de standaardmarge.
      </p>
      {fout && <div className="banner banner-danger">{fout}</div>}
      {melding && <div className="banner banner-info">{melding}</div>}
      <form onSubmit={opslaan}>
        <div className="field-row" style={{ flexWrap: 'wrap', gap: 12 }}>
          {MONTAGE_DIAMETERS.map((d) => (
            <div className="field" key={d} style={{ maxWidth: 120 }}>
              <label htmlFor={`montage-marge-${d}`}>Ø {d} mm (g)</label>
              <input
                id={`montage-marge-${d}`}
                type="text"
                inputMode="decimal"
                value={perDiameter[d] ?? ''}
                onChange={(e) => setPerDiameter((oud) => ({ ...oud, [d]: e.target.value }))}
                disabled={bezig || loading}
              />
            </div>
          ))}
          <div className="field" style={{ maxWidth: 140 }}>
            <label htmlFor="montage-marge-standaard">Standaard (g)</label>
            <input
              id="montage-marge-standaard"
              type="text"
              inputMode="decimal"
              value={standaard}
              onChange={(e) => setStandaard(e.target.value)}
              disabled={bezig || loading}
            />
          </div>
        </div>
        <button type="submit" className="btn btn-primary" disabled={bezig || loading}>
          {bezig ? 'Opslaan…' : 'Opslaan'}
        </button>
      </form>
    </div>
  )
}

export default function Gebruikersbeheer() {
  const { data: users, loading } = useCollection('users', { orderByField: 'email' })
  const { user: currentUser } = useAuth()
  const { data: leveranciers } = useCollection('leveranciers', { orderByField: 'naam' })

  // Wachtende gebruikers bovenaan, zodat een admin ze meteen ziet.
  const gesorteerd = [...users].sort(
    (a, b) => (a.role === 'wachtend' ? 0 : 1) - (b.role === 'wachtend' ? 0 : 1)
  )
  const aantalWachtend = users.filter((u) => u.role === 'wachtend').length

  async function wijzigRol(u, nieuweRol) {
    if (nieuweRol === u.role) return
    if (
      u.id === currentUser.uid &&
      nieuweRol !== 'admin' &&
      !confirm('Weet je zeker dat je jezelf de beheerdersrol wilt afnemen?')
    ) {
      return
    }
    await updateDoc(doc(db, 'users', u.id), { role: nieuweRol })
  }

  // Rol "leverancier": bij welke leverancier hoort deze login. Zonder keuze
  // geven de functies in functions/leverancier.js niets terug.
  async function wijzigLeverancier(u, leverancierId) {
    const lev = leveranciers.find((l) => l.id === leverancierId)
    await updateDoc(doc(db, 'users', u.id), {
      leverancierId: leverancierId || '',
      leverancierNaam: lev?.naam || '',
    })
  }

  // De naam staat o.a. in de zijbalk, bij "Besteld door" en op documenten.
  async function wijzigNaam(u, naam) {
    const nieuw = naam.trim()
    if (nieuw === (u.naam || '')) return
    await updateDoc(doc(db, 'users', u.id), { naam: nieuw })
  }

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Administratie</h1>
          <div className="page-header-sub">Gebruikers, testfase, e-factuur en montage-instellingen</div>
        </div>
      </div>

      <TestfaseInstelling />
      <FactuurXmlInstelling />
      <MontageMargeInstelling />

      <div className="banner banner-info">
        Nieuwe collega's toevoegen doe je in de Firebase Console onder Authentication → Add user. Zodra
        iemand voor het eerst inlogt, verschijnt diegene hier als "Wacht op goedkeuring" en heeft nog
        geen toegang. Geef de rol "Magazijn", "Invoer" of "Beheerder" om toegang te verlenen. Het magazijn
        ziet alleen picken, pallets, voorraad, ontvangst, verpakken, labels en locaties, zonder prijzen.
        Een login voor een toeleverancier (bijv. Avres) krijgt de rol "Leverancier": kies dan ook de
        leverancier. Die ziet alleen de eigen open inkooporders (gereed melden) en de stickers daarvan.
      </div>

      {aantalWachtend > 0 && (
        <div className="banner banner-warning">
          {aantalWachtend === 1
            ? '1 gebruiker wacht op goedkeuring.'
            : `${aantalWachtend} gebruikers wachten op goedkeuring.`}{' '}
          Ken je iemand niet? Verwijder het account dan in de Firebase Console.
        </div>
      )}

      <div className="card">
        {loading ? (
          <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Naam</th>
                  <th>E-mail</th>
                  <th>Rol</th>
                  <th>Sinds</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {gesorteerd.map((u) => (
                  <tr key={u.id} style={{ cursor: 'default' }}>
                    <td>
                      <input
                        type="text"
                        defaultValue={u.naam || ''}
                        placeholder="Naam"
                        aria-label={`Naam van ${u.email}`}
                        onBlur={(e) => wijzigNaam(u, e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                        style={{ minWidth: 160 }}
                      />
                    </td>
                    <td>{u.email}</td>
                    <td>
                      <span className={'badge ' + (ROL_BADGES[u.role] || 'badge-neutral')}>
                        {ROL_LABELS[u.role] || u.role}
                      </span>
                      {u.role === 'leverancier' && (
                        <div style={{ marginTop: 6 }}>
                          <select
                            value={u.leverancierId || ''}
                            onChange={(e) => wijzigLeverancier(u, e.target.value)}
                            aria-label={`Leverancier van ${u.email}`}
                            style={{ width: 'auto', maxWidth: 260 }}
                          >
                            <option value="">Kies de leverancier</option>
                            {u.leverancierId && !leveranciers.some((l) => l.id === u.leverancierId) && (
                              <option value={u.leverancierId}>{u.leverancierNaam || u.leverancierId}</option>
                            )}
                            {leveranciers.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.naam}
                                {l.leverancierscode ? ` (${l.leverancierscode})` : ''}
                              </option>
                            ))}
                          </select>
                          {!u.leverancierId && <div className="hint" style={{ color: 'var(--color-danger)' }}>Nog geen leverancier gekozen</div>}
                        </div>
                      )}
                    </td>
                    <td>{formatDate(u.createdAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <select
                        value={u.role}
                        onChange={(e) => wijzigRol(u, e.target.value)}
                        aria-label={`Rol van ${u.email}`}
                        style={{ width: 'auto' }}
                      >
                        {Object.entries(ROL_LABELS).map(([rol, label]) => (
                          <option key={rol} value={rol}>
                            {label}
                          </option>
                        ))}
                      </select>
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
