import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { formatDate, formatNumber } from '../../lib/format'
import { haalArtikelOpNummer } from '../../lib/artikelZoeken'
import { CODES, zoekRegelkorting } from '../../lib/regelkortingen'
import Modal from '../../components/Modal'

// Handelsovereenkomsten → Regelkorting verkoop, zoals in Axapta. Afspraken uit
// Axapta komen met de sync binnen (bron 'axapta'); eigen afspraken (bron 'fmid')
// blijven staan. Zie lib/regelkortingen.js voor de zoekvolgorde.

const LEEG = {
  rekeningcode: 'tabel',
  rekening: '',
  artikelcode: 'groep',
  artikel: '',
  valuta: 'EUR',
  vanafAantal: 0,
  vanaf: '',
  tot: '',
  percentage1: '',
  percentage2: 0,
  volgendeZoeken: false,
}

function procent(n) {
  return formatNumber(Number(n) || 0, 2)
}

function RegelkortingForm({ korting, klanten, groepen, onDone }) {
  const { isAdmin } = useAuth()
  const isNew = !korting?.id
  const [form, setForm] = useState(() => ({ ...LEEG, ...korting }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  function set(veld, waarde) {
    setForm((f) => ({ ...f, [veld]: waarde }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const p1 = Number(form.percentage1)
    const p2 = Number(form.percentage2) || 0
    if (form.rekeningcode !== 'alle' && !String(form.rekening).trim()) {
      setError(form.rekeningcode === 'tabel' ? 'Vul een klantnummer in.' : 'Vul een klant-kortingsgroep in.')
      return
    }
    if (form.artikelcode !== 'alle' && !String(form.artikel).trim()) {
      setError(form.artikelcode === 'tabel' ? 'Vul een artikelnummer in.' : 'Vul een artikel-kortingsgroep in.')
      return
    }
    if (!(p1 >= 0 && p1 <= 100) || !(p2 >= 0 && p2 <= 100) || String(form.percentage1).trim() === '') {
      setError('Kortingspercentages moeten tussen 0 en 100 liggen.')
      return
    }
    if (form.vanaf && form.tot && form.tot < form.vanaf) {
      setError('De einddatum ligt vóór de begindatum.')
      return
    }
    const payload = {
      soort: 'verkoop',
      rekeningcode: form.rekeningcode,
      rekening: form.rekeningcode === 'alle' ? '' : String(form.rekening).trim(),
      artikelcode: form.artikelcode,
      artikel: form.artikelcode === 'alle' ? '' : String(form.artikel).trim(),
      valuta: String(form.valuta || '').trim().toUpperCase(),
      vanafAantal: Number(form.vanafAantal) || 0,
      vanaf: form.vanaf || '',
      tot: form.tot || '',
      percentage1: p1,
      percentage2: p2,
      volgendeZoeken: !!form.volgendeZoeken,
    }
    setError(null)
    setSaving(true)
    try {
      if (isNew) {
        await addDoc(collection(db, 'regelkortingen'), { ...payload, bron: 'fmid', aangemaaktOp: serverTimestamp() })
      } else {
        await updateDoc(doc(db, 'regelkortingen', korting.id), payload)
      }
      onDone()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!confirm('Deze regelkorting verwijderen?')) return
    setSaving(true)
    try {
      await deleteDoc(doc(db, 'regelkortingen', korting.id))
      onDone()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  const klantGroepen = groepen.filter((g) => g.soort === 'klant')
  const artikelGroepen = groepen.filter((g) => g.soort === 'artikel')

  return (
    <form onSubmit={handleSubmit}>
      {error && <div className="banner banner-danger">{error}</div>}
      {korting?.bron === 'axapta' && (
        <div className="banner banner-warning">
          Deze afspraak komt uit Axapta. Een wijziging hier wordt bij de volgende sync overschreven; pas hem in
          Axapta aan zolang Axapta leidend is.
        </div>
      )}
      <div className="field-row">
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Rekeningcode</label>
          <select value={form.rekeningcode} onChange={(e) => set('rekeningcode', e.target.value)}>
            {Object.entries(CODES).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>{form.rekeningcode === 'groep' ? 'Klant-kortingsgroep' : 'Klant'}</label>
          <input
            type="text"
            list={form.rekeningcode === 'groep' ? 'klantgroepen' : 'klantcodes'}
            value={form.rekeningcode === 'alle' ? '' : form.rekening}
            onChange={(e) => set('rekening', e.target.value)}
            disabled={form.rekeningcode === 'alle'}
            placeholder={form.rekeningcode === 'alle' ? 'Alle klanten' : ''}
          />
          <datalist id="klantcodes">
            {klanten.map((k) => (
              <option key={k.id} value={k.klantcode}>
                {k.naam}
              </option>
            ))}
          </datalist>
          <datalist id="klantgroepen">
            {klantGroepen.map((g) => (
              <option key={g.id} value={g.code}>
                {g.naam}
              </option>
            ))}
          </datalist>
        </div>
      </div>
      <div className="field-row">
        <div className="field" style={{ maxWidth: 160 }}>
          <label>Artikelcode</label>
          <select value={form.artikelcode} onChange={(e) => set('artikelcode', e.target.value)}>
            {Object.entries(CODES).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>{form.artikelcode === 'groep' ? 'Artikel-kortingsgroep' : 'Artikelnummer'}</label>
          <input
            type="text"
            list={form.artikelcode === 'groep' ? 'artikelgroepen' : undefined}
            value={form.artikelcode === 'alle' ? '' : form.artikel}
            onChange={(e) => set('artikel', e.target.value)}
            disabled={form.artikelcode === 'alle'}
            placeholder={form.artikelcode === 'alle' ? 'Alle artikelen' : ''}
          />
          <datalist id="artikelgroepen">
            {artikelGroepen.map((g) => (
              <option key={g.id} value={g.code}>
                {g.naam}
              </option>
            ))}
          </datalist>
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Kortingspercentage 1</label>
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={form.percentage1}
            onChange={(e) => set('percentage1', e.target.value)}
          />
        </div>
        <div className="field">
          <label>Kortingspercentage 2</label>
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={form.percentage2}
            onChange={(e) => set('percentage2', e.target.value)}
          />
        </div>
        <div className="field">
          <label>Vanaf hoeveelheid</label>
          <input
            type="number"
            min="0"
            step="1"
            value={form.vanafAantal}
            onChange={(e) => set('vanafAantal', e.target.value)}
          />
        </div>
      </div>
      <div className="field-row">
        <div className="field" style={{ maxWidth: 120 }}>
          <label>Valuta</label>
          <input type="text" value={form.valuta} onChange={(e) => set('valuta', e.target.value)} />
        </div>
        <div className="field">
          <label>Begindatum</label>
          <input type="date" value={form.vanaf} onChange={(e) => set('vanaf', e.target.value)} />
        </div>
        <div className="field">
          <label>Einddatum</label>
          <input type="date" value={form.tot} onChange={(e) => set('tot', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            type="checkbox"
            checked={!!form.volgendeZoeken}
            onChange={(e) => set('volgendeZoeken', e.target.checked)}
          />
          Volgende zoeken
        </label>
        <p className="hint">
          Aan: na deze afspraak verder zoeken (artikel → artikelgroep → alle artikelen) en de kortingen optellen. Uit:
          deze afspraak is de korting.
        </p>
      </div>
      <div className="modal-actions" style={{ justifyContent: !isNew && isAdmin ? 'space-between' : 'flex-end' }}>
        {!isNew && isAdmin && (
          <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={saving}>
            Verwijderen
          </button>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onDone} disabled={saving}>
            Annuleren
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Opslaan…' : isNew ? 'Toevoegen' : 'Opslaan'}
          </button>
        </div>
      </div>
    </form>
  )
}

// Rekent de korting uit voor één klant en artikel, om afspraken te controleren.
function KortingOpzoeken({ kortingen, klanten }) {
  const [klantcode, setKlantcode] = useState('')
  const [artikelnummer, setArtikelnummer] = useState('')
  const [aantal, setAantal] = useState(1)
  const [uitkomst, setUitkomst] = useState(null)
  const [fout, setFout] = useState(null)

  async function handleZoek(e) {
    e.preventDefault()
    setFout(null)
    setUitkomst(null)
    const klant = klanten.find((k) => String(k.klantcode).trim() === klantcode.trim())
    if (!klant) {
      setFout(`Klant ${klantcode.trim() || '?'} niet gevonden.`)
      return
    }
    const artikel = await haalArtikelOpNummer(artikelnummer)
    if (!artikel) {
      setFout(`Artikel ${artikelnummer.trim() || '?'} niet gevonden.`)
      return
    }
    const datum = new Date().toISOString().slice(0, 10)
    setUitkomst({
      klant,
      artikel,
      ...zoekRegelkorting(kortingen, { klant, artikel, aantal, datum, valuta: klant.valuta || 'EUR' }),
    })
  }

  return (
    <div className="card card-pad" style={{ marginTop: 16 }}>
      <h3 style={{ marginTop: 0 }}>Korting opzoeken</h3>
      <form className="field-row" onSubmit={handleZoek} style={{ alignItems: 'flex-end' }}>
        <div className="field">
          <label>Klant</label>
          <input type="text" list="klantcodes-zoek" value={klantcode} onChange={(e) => setKlantcode(e.target.value)} />
          <datalist id="klantcodes-zoek">
            {klanten.map((k) => (
              <option key={k.id} value={k.klantcode}>
                {k.naam}
              </option>
            ))}
          </datalist>
        </div>
        <div className="field">
          <label>Artikelnummer</label>
          <input type="text" value={artikelnummer} onChange={(e) => setArtikelnummer(e.target.value)} />
        </div>
        <div className="field" style={{ maxWidth: 140 }}>
          <label>Hoeveelheid</label>
          <input type="number" min="0" value={aantal} onChange={(e) => setAantal(e.target.value)} />
        </div>
        <div className="field" style={{ flex: '0 0 auto' }}>
          <button type="submit" className="btn btn-secondary">
            Opzoeken
          </button>
        </div>
      </form>
      {fout && <div className="banner banner-danger">{fout}</div>}
      {uitkomst && (
        <p style={{ marginBottom: 0 }}>
          <strong>{procent(uitkomst.percentage)}% korting</strong> voor {uitkomst.klant.naam} op{' '}
          {uitkomst.artikel.artikelnummer}
          <span className="hint">
            {' '}
            (klant-kortingsgroep: {uitkomst.klant.regelkortingGroep || 'geen'}, artikel-kortingsgroep:{' '}
            {uitkomst.artikel.regelkortingGroep || 'geen'}
            {uitkomst.afspraken.length > 0 &&
              `; afspraak: ${uitkomst.afspraken
                .map((a) => `${CODES[a.rekeningcode]} ${a.rekening || ''} / ${CODES[a.artikelcode]} ${a.artikel || ''}`.replace(/\s+/g, ' '))
                .join(' + ')}`}
            )
          </span>
        </p>
      )}
    </div>
  )
}

export default function Regelkortingen() {
  const [params] = useSearchParams()
  const { data: kortingen, loading, error } = useCollection('regelkortingen')
  const { data: klanten } = useCollection('klanten', { orderByField: 'klantcode' })
  const { data: groepen } = useCollection('kortingsgroepen')
  const [zoek, setZoek] = useState(params.get('zoek') || params.get('klant') || '')
  const [bewerken, setBewerken] = useState(null)

  const klantNaam = useMemo(
    () => Object.fromEntries(klanten.map((k) => [String(k.klantcode).trim().toUpperCase(), k.naam])),
    [klanten]
  )
  const groepNaam = useMemo(
    () => Object.fromEntries(groepen.map((g) => [`${g.soort}|${String(g.code).toUpperCase()}`, g.naam])),
    [groepen]
  )

  function rekeningTekst(k) {
    if (k.rekeningcode === 'alle') return 'Alle klanten'
    const naam =
      k.rekeningcode === 'tabel'
        ? klantNaam[String(k.rekening).toUpperCase()]
        : groepNaam[`klant|${String(k.rekening).toUpperCase()}`]
    return naam ? `${k.rekening} — ${naam}` : k.rekening
  }

  function artikelTekst(k) {
    if (k.artikelcode === 'alle') return 'Alle artikelen'
    const naam = k.artikelcode === 'groep' ? groepNaam[`artikel|${String(k.artikel).toUpperCase()}`] : ''
    return naam ? `${k.artikel} — ${naam}` : k.artikel
  }

  const lijst = useMemo(() => {
    const q = zoek.trim().toLowerCase()
    return kortingen
      .filter((k) => k.soort === 'verkoop' || !k.soort)
      .filter(
        (k) =>
          !q ||
          String(k.rekening || '').toLowerCase().includes(q) ||
          String(k.artikel || '').toLowerCase().includes(q) ||
          String(klantNaam[String(k.rekening || '').toUpperCase()] || '').toLowerCase().includes(q)
      )
      .sort(
        (a, b) =>
          String(a.rekening || '~').localeCompare(String(b.rekening || '~'), 'nl', { numeric: true }) ||
          String(a.artikel || '~').localeCompare(String(b.artikel || '~'), 'nl', { numeric: true }) ||
          (Number(a.vanafAantal) || 0) - (Number(b.vanafAantal) || 0)
      )
  }, [kortingen, zoek, klantNaam])

  return (
    <div className="content">
      <div className="page-header">
        <div>
          <h1>Handelsovereenkomsten</h1>
          <div className="page-header-sub">Regelkorting verkoop · {kortingen.length} afspraken</div>
        </div>
        <button className="btn btn-primary" onClick={() => setBewerken({})}>
          + Nieuwe regelkorting
        </button>
      </div>

      <div className="banner banner-info">
        Afspraken met bron Axapta komen elke sync opnieuw uit Axapta (Handelsovereenkomsten → Regelkorting verkoop).
        De kortingsgroep van een klant of artikel staat bij de klant (tabblad Betaling) en het artikel.
      </div>

      <div className="card">
        <div className="card-pad" style={{ paddingBottom: 0 }}>
          <div className="data-table-toolbar">
            <input
              className="search-input"
              type="text"
              placeholder="Zoek op klant, kortingsgroep of artikel…"
              value={zoek}
              onChange={(e) => setZoek(e.target.value)}
            />
          </div>
        </div>

        {error && <div className="banner banner-danger" style={{ margin: '0 20px 16px' }}>{error}</div>}

        {loading ? (
          <div className="empty-state">
            <div className="spinner" style={{ margin: '0 auto' }} />
          </div>
        ) : lijst.length === 0 ? (
          <div className="empty-state">Geen regelkortingen gevonden.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rekeningcode</th>
                  <th>Klant / groep</th>
                  <th>Artikelcode</th>
                  <th>Artikel / groep</th>
                  <th>Valuta</th>
                  <th className="num">Vanaf hoeveelheid</th>
                  <th>Van</th>
                  <th>Tot</th>
                  <th className="num">Korting % 1</th>
                  <th className="num">Korting % 2</th>
                  <th>Volgende zoeken</th>
                  <th>Bron</th>
                </tr>
              </thead>
              <tbody>
                {lijst.map((k) => (
                  <tr key={k.id} onClick={() => setBewerken(k)}>
                    <td>{CODES[k.rekeningcode] || k.rekeningcode}</td>
                    <td>{rekeningTekst(k)}</td>
                    <td>{CODES[k.artikelcode] || k.artikelcode}</td>
                    <td>{artikelTekst(k)}</td>
                    <td>{k.valuta || '-'}</td>
                    <td className="num">{formatNumber(Number(k.vanafAantal) || 0)}</td>
                    <td>{k.vanaf ? formatDate(k.vanaf) : '-'}</td>
                    <td>{k.tot ? formatDate(k.tot) : '-'}</td>
                    <td className="num">{procent(k.percentage1)}</td>
                    <td className="num">{procent(k.percentage2)}</td>
                    <td>{k.volgendeZoeken ? 'Ja' : 'Nee'}</td>
                    <td>
                      <span className={`badge ${k.bron === 'axapta' ? 'badge-neutral' : 'badge-success'}`}>
                        {k.bron === 'axapta' ? 'Axapta' : 'FMID'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <KortingOpzoeken kortingen={kortingen} klanten={klanten} />

      {bewerken && (
        <Modal
          title={bewerken.id ? 'Regelkorting verkoop wijzigen' : 'Nieuwe regelkorting verkoop'}
          onClose={() => setBewerken(null)}
          width={640}
        >
          <RegelkortingForm korting={bewerken} klanten={klanten} groepen={groepen} onDone={() => setBewerken(null)} />
        </Modal>
      )}
    </div>
  )
}
