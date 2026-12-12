import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore'
import { db } from '../../firebase'
import { useAuth } from '../../contexts/AuthContext'
import { useCollection } from '../../hooks/useCollection'
import { useVoorraadTotals } from '../../hooks/useVoorraadTotals'
import { useOpenInkoopVoorArtikel } from '../../hooks/useOpenInkoopVoorArtikel'
import { useOpenVerkoopVoorArtikel } from '../../hooks/useOpenVerkoopVoorArtikel'
import { BRON_LABEL, bronVan, useMutaties } from '../../hooks/useMutaties'
import { formatBytes, formatCurrency, formatDate, formatDateTime, formatNumber } from '../../lib/format'
import { uploadArtikelDocument, verwijderArtikelDocument } from '../../lib/documenten'
import {
  verwijderStuklijstRegel,
  voegStuklijstRegelToe,
  wijzigStuklijstRegelAantal,
} from '../../lib/stuklijst'
import { verwijderRouteRegel, voegRouteRegelToe, wijzigRouteRegel } from '../../lib/route'
import { barcodeCodesVan, useArtikelenOpId, zoekTermen } from '../../lib/artikelZoeken'
import { verpakkingVan } from '../../lib/labels'
import { STAFFEL_SOORTEN, staffelRegels } from '../../lib/staffel'
import { bonfixCode, isBonArtikel } from '../../lib/stickers'
import { STATUS_LABEL as INKOOP_STATUS_LABEL } from '../../lib/inkooporders'
import { STATUS_BADGE as VERKOOP_STATUS_BADGE, STATUS_LABEL as VERKOOP_STATUS_LABEL } from '../../lib/verkooporders'
import { tekeningHref } from '../../lib/tekeningen'
import Modal from '../../components/Modal'
import ArtikelKiezer from '../../components/ArtikelKiezer'
import RegelkortingOverzicht from '../../components/RegelkortingOverzicht'
import MutatieForm from '../voorraad/MutatieForm'
import InkooporderForm from '../inkooporders/InkooporderForm'
import VerkooporderForm from '../verkooporders/VerkooporderForm'

const INKOOP_STATUS_BADGE = {
  'deels ontvangen': 'badge-warning',
  concept: 'badge-neutral',
  besteld: 'badge-warning',
  ontvangen: 'badge-success',
  afgerond: 'badge-neutral',
  geannuleerd: 'badge-danger',
}

const EENHEDEN = ['Stuks', 'Meter', 'Kg', 'Liter', 'm²', 'Doos', 'Rol', 'Set']

function optioneelAantal(waarde) {
  if (waarde === '' || waarde == null) return null
  const n = Number(waarde)
  return Number.isFinite(n) && n > 0 ? n : null
}

// Overgenomen uit de Axapta-tabellen inventtable (artikeltype) en
// InventTableModule (TaxItemGroupId) — zo sluiten nieuwe artikelen aan bij
// de waarden die in de bestaande Axapta-export voorkomen.
const ARTIKELTYPEN = ['Artikel', 'Stuklijst', 'Dienst']
const BTW_GROEPEN = ['Hoog', 'Laag', 'Nul', 'Vrijgesteld']

const TYPE_LABEL = { in: 'In', uit: 'Uit', correctie: 'Correctie' }
const TYPE_BADGE = { in: 'badge-success', uit: 'badge-danger', correctie: 'badge-neutral' }

export default function ArtikelForm({ artikel, onDone }) {
  const { isAdmin } = useAuth()
  const isNew = !artikel?.id
  const openInkoop = useOpenInkoopVoorArtikel(artikel?.id)
  const openVerkoop = useOpenVerkoopVoorArtikel(artikel?.id)
  const aantalOpen = openInkoop.regels.length + openVerkoop.regels.length
  const { data: kortingsgroepen } = useCollection('kortingsgroepen')
  const [form, setForm] = useState({
    artikelnummer: artikel?.artikelnummer || '',
    naam: artikel?.naam || '',
    bonfixNummer: artikel?.bonfixNummer || '',
    eenheid: artikel?.eenheid || 'Stuks',
    barcodeDoos: artikel?.barcodeDoos || '',
    barcodeZak: artikel?.barcodeZak || '',
    stuksPerDoos: artikel?.stuksPerDoos ?? '',
    stuksPerZak: artikel?.stuksPerZak ?? '',
    soortZak: artikel?.soortZak === 'groot' || artikel?.soortZak === 'klein' ? artikel.soortZak : '',
    inkoopprijs: artikel?.inkoopprijs ?? '',
    inkoopprijsHoeveelheid: artikel?.inkoopprijsHoeveelheid ?? 1,
    inkoopprijsDatum: artikel?.inkoopprijsDatum || '',
    inkoopkorting: artikel?.inkoopkorting ?? 0,
    inkoopStaffelSoort: artikel?.inkoopStaffel?.soort || 'eenheid',
    inkoopStaffelRegels: (artikel?.inkoopStaffel?.regels || []).map((r) => ({ tot: r.tot, prijs: r.prijs })),
    verkoopprijs: artikel?.verkoopprijs ?? '',
    verkoopprijsHoeveelheid: artikel?.verkoopprijsHoeveelheid ?? 1,
    verkoopprijsDatum: artikel?.verkoopprijsDatum || '',
    verkoopkorting: artikel?.verkoopkorting ?? 0,
    regelkortingGroep: artikel?.regelkortingGroep || '',
    minVoorraad: artikel?.minVoorraad ?? 0,
    artikeltype: artikel?.artikeltype || 'Artikel',
    btwGroep: artikel?.btwGroep || 'Hoog',
    levertijd: artikel?.levertijd ?? 0,
    geblokkeerd: artikel?.geblokkeerd || false,
    gewicht: artikel?.gewicht ?? '',
    hoogte: artikel?.hoogte ?? '',
    breedte: artikel?.breedte ?? '',
    diepte: artikel?.diepte ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Tabbladen: bij een nieuw artikel is er nog geen voorraad om te tonen, dus
  // die tab laten we dan weg. De rest van de gegevens splitsen we op zodat het
  // formulier overzichtelijk blijft ondanks alle Axapta-velden.
  const TABS = useMemo(
    () => [
      { id: 'algemeen', label: 'Algemeen' },
      { id: 'prijzen', label: 'Prijzen' },
      { id: 'afmetingen', label: 'Afmetingen' },
      ...(isNew
        ? []
        : [
            { id: 'voorraad', label: 'Voorraad' },
            { id: 'orders', label: 'Openstaande orders' },
            { id: 'documenten', label: 'Documenten' },
            ...(form.artikeltype === 'Stuklijst'
              ? [
                  { id: 'stuklijst', label: 'Stuklijst' },
                  { id: 'route', label: 'Route' },
                ]
              : []),
          ]),
    ],
    [isNew, form.artikeltype]
  )
  const [activeTab, setActiveTab] = useState('algemeen')

  useEffect(() => {
    if (!TABS.some((t) => t.id === activeTab)) setActiveTab('algemeen')
  }, [TABS, activeTab])

  // Artikel-kortingsgroepen uit Axapta; een groep die het artikel al heeft maar
  // niet (meer) in de lijst staat, blijft kiesbaar.
  const artikelKortingsgroepen = useMemo(() => {
    const lijst = kortingsgroepen.filter((g) => g.soort === 'artikel' && g.code)
    const huidig = artikel?.regelkortingGroep
    if (huidig && !lijst.some((g) => g.code === huidig)) lijst.push({ code: huidig, naam: '' })
    return lijst.sort((a, b) => a.code.localeCompare(b.code, 'nl', { numeric: true }))
  }, [kortingsgroepen, artikel?.regelkortingGroep])

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }))
  }

  function setStaffelRegel(index, veld, value) {
    setForm((f) => ({
      ...f,
      inkoopStaffelRegels: f.inkoopStaffelRegels.map((r, i) => (i === index ? { ...r, [veld]: value } : r)),
    }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)

    if (!form.artikelnummer.trim() || !form.naam.trim()) {
      setError('Artikelnummer en naam zijn verplicht.')
      setActiveTab('algemeen')
      return
    }

    const payload = {
      artikelnummer: form.artikelnummer.trim(),
      naam: form.naam.trim(),
      eenheid: form.eenheid,
      barcodeDoos: form.barcodeDoos.trim(),
      barcodeZak: form.barcodeZak.trim(),
      barcode: form.barcodeDoos.trim() || form.barcodeZak.trim(),
      barcodeCodes: barcodeCodesVan({ barcodeDoos: form.barcodeDoos, barcodeZak: form.barcodeZak }),
      stuksPerDoos: optioneelAantal(form.stuksPerDoos),
      stuksPerZak: optioneelAantal(form.stuksPerZak),
      soortZak: form.soortZak === 'klein' || form.soortZak === 'groot' ? form.soortZak : '',
      inkoopprijs: Number(form.inkoopprijs) || 0,
      inkoopprijsHoeveelheid: Number(form.inkoopprijsHoeveelheid) || 1,
      inkoopprijsDatum: form.inkoopprijsDatum || '',
      inkoopkorting: Number(form.inkoopkorting) || 0,
      inkoopStaffel: {
        soort: form.inkoopStaffelSoort,
        regels: staffelRegels({ regels: form.inkoopStaffelRegels }),
      },
      verkoopprijs: Number(form.verkoopprijs) || 0,
      verkoopprijsHoeveelheid: Number(form.verkoopprijsHoeveelheid) || 1,
      verkoopprijsDatum: form.verkoopprijsDatum || '',
      verkoopkorting: Number(form.verkoopkorting) || 0,
      regelkortingGroep: form.regelkortingGroep.trim(),
      minVoorraad: Number(form.minVoorraad) || 0,
      artikeltype: form.artikeltype,
      btwGroep: form.btwGroep,
      levertijd: Number(form.levertijd) || 0,
      geblokkeerd: !!form.geblokkeerd,
      gewicht: form.gewicht === '' ? null : Number(form.gewicht) || 0,
      hoogte: form.hoogte === '' ? null : Number(form.hoogte) || 0,
      breedte: form.breedte === '' ? null : Number(form.breedte) || 0,
      diepte: form.diepte === '' ? null : Number(form.diepte) || 0,
    }
    // Bonfix-nummer alleen bij BON-artikelen (voor het bestellen van stickers).
    if (isBonArtikel(payload.artikelnummer)) payload.bonfixNummer = form.bonfixNummer.trim()
    payload.zoek = zoekTermen({ ...payload, zoeknaam: artikel?.zoeknaam, labels: artikel?.labels })

    setSaving(true)
    try {
      if (isNew) {
        payload.createdAt = serverTimestamp()
        await addDoc(collection(db, 'artikelen'), payload)
      } else {
        await updateDoc(doc(db, 'artikelen', artikel.id), payload)
      }
      onDone?.()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!confirm(`Artikel ${artikel.artikelnummer} verwijderen?`)) return
    setSaving(true)
    try {
      await deleteDoc(doc(db, 'artikelen', artikel.id))
      onDone?.()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      {error && <div className="banner banner-danger">{error}</div>}

      <div className="tab-row">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={'tab-btn' + (activeTab === t.id ? ' active' : '')}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!isNew && (
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontSize: 13.5, flexWrap: 'wrap' }}
        >
          <span>
            Nog te leveren op verkooporders:{' '}
            <strong>{openVerkoop.loading ? '…' : formatNumber(openVerkoop.totaal)}</strong>
            {artikel.eenheid ? ` ${artikel.eenheid}` : ''}
            {' · '}
            Nog te ontvangen op inkooporders:{' '}
            <strong>{openInkoop.loading ? '…' : formatNumber(openInkoop.totaal)}</strong>
            {artikel.eenheid ? ` ${artikel.eenheid}` : ''}
          </span>
          {aantalOpen > 0 && activeTab !== 'orders' && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveTab('orders')}>
              Openstaande orders ({aantalOpen})
            </button>
          )}
        </div>
      )}

      {activeTab === 'algemeen' && (
        <div>
          <div className="field-row">
            <div className="field">
              <label>Artikelnummer</label>
              <input
                type="text"
                value={form.artikelnummer}
                onChange={(e) => set('artikelnummer', e.target.value)}
                placeholder="bijv. ACS60-004-277"
              />
            </div>
            <div className="field">
              <label>Eenheid</label>
              <select value={form.eenheid} onChange={(e) => set('eenheid', e.target.value)}>
                {EENHEDEN.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label>Naam</label>
            <input type="text" value={form.naam} onChange={(e) => set('naam', e.target.value)} />
          </div>

          <div className="field-row">
            <div className="field">
              <label>Barcode doos</label>
              <input
                type="text"
                value={form.barcodeDoos}
                onChange={(e) => set('barcodeDoos', e.target.value)}
                placeholder="Streepjescode op de doos"
                autoComplete="off"
              />
            </div>
            <div className="field">
              <label>Barcode zakje</label>
              <input
                type="text"
                value={form.barcodeZak}
                onChange={(e) => set('barcodeZak', e.target.value)}
                placeholder="Streepjescode op het zakje"
                autoComplete="off"
              />
            </div>
          </div>
          <span className="hint">
            Komt uit Axapta (streepjescodesetup DOOS en ZAK). Op voorraad zetten herkent beide codes.
          </span>

          <div className="field-row">
            <div className="field">
              <label>Stuks per doos</label>
              <input
                type="number"
                min="0"
                step="any"
                value={form.stuksPerDoos}
                onChange={(e) => set('stuksPerDoos', e.target.value)}
              />
              <span className="hint">Leeg laten als dit artikel niet per doos binnenkomt.</span>
            </div>
            <div className="field">
              <label>Stuks per zakje</label>
              <input
                type="number"
                min="0"
                step="any"
                value={form.stuksPerZak}
                onChange={(e) => set('stuksPerZak', e.target.value)}
              />
              <span className="hint">Leeg laten als dit artikel niet per zakje binnenkomt.</span>
            </div>
            <div className="field">
              <label htmlFor="art-soort-zak">Soort zakje</label>
              <select
                id="art-soort-zak"
                value={form.soortZak}
                onChange={(e) => set('soortZak', e.target.value)}
              >
                <option value="">—</option>
                <option value="klein">Klein zakje</option>
                <option value="groot">Groot zakje</option>
              </select>
              <span className="hint">Voor montage: welk zakje er gebruikt moet worden.</span>
            </div>
          </div>

          {!isNew && artikel?.labels?.length > 0 && (
            <div className="field">
              <label>Labels</label>
              <ul className="hint" style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
                {artikel.labels.map((label) => (
                  <li key={`${label.id}-${label.barcode}`}>
                    {verpakkingVan(label)} · {label.soort} · {label.aantal} stuks
                    {label.barcode ? ` · ${label.barcode}` : ''}
                  </li>
                ))}
              </ul>
              <Link to={`/labels?artikel=${artikel.id}`} className="btn btn-secondary btn-sm">
                Label afdrukken
              </Link>
            </div>
          )}

          {isBonArtikel(form.artikelnummer) && (
            <div className="field">
              <label>Bonfix-nummer</label>
              <input
                type="text"
                value={form.bonfixNummer}
                onChange={(e) => set('bonfixNummer', e.target.value)}
                placeholder="bijv. 53505"
                style={{ maxWidth: 200 }}
              />
              <span className="hint">
                Voor het bestellen van stickers bij Bonfix (code bij Bonfix: {bonfixCode(form.artikelnummer)})
              </span>
            </div>
          )}

          <div className="field-row">
            <div className="field">
              <label>Artikeltype</label>
              <select value={form.artikeltype} onChange={(e) => set('artikeltype', e.target.value)}>
                {ARTIKELTYPEN.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>BTW-groep</label>
              <select value={form.btwGroep} onChange={(e) => set('btwGroep', e.target.value)}>
                {BTW_GROEPEN.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0 }}>
                <input
                  type="checkbox"
                  checked={form.geblokkeerd}
                  onChange={(e) => set('geblokkeerd', e.target.checked)}
                />
                Geblokkeerd
              </label>
              <span className="hint">Niet meer in-/verkopen</span>
            </div>
          </div>

          <div className="field">
            <label>Minimale voorraad (totaal, alle locaties samen)</label>
            <input
              type="number"
              value={form.minVoorraad}
              onChange={(e) => set('minVoorraad', e.target.value)}
              style={{ maxWidth: 200 }}
            />
            <span className="hint">Onder dit aantal wordt het artikel als "laag" gemarkeerd.</span>
          </div>
        </div>
      )}

      {activeTab === 'prijzen' && (
        <div>
          <div className="price-columns">
          <div className="price-panel">
            <h4 className="price-panel-title">Inkooporder</h4>
            <div className="price-row">
              <label>Prijs</label>
              <input
                type="number"
                step="0.01"
                value={form.inkoopprijs}
                onChange={(e) => set('inkoopprijs', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Korting (%)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={form.inkoopkorting}
                onChange={(e) => set('inkoopkorting', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Prijshoeveelheid</label>
              <input
                type="number"
                step="1"
                min="1"
                value={form.inkoopprijsHoeveelheid}
                onChange={(e) => set('inkoopprijsHoeveelheid', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Datum van prijs</label>
              <input
                type="date"
                value={form.inkoopprijsDatum}
                onChange={(e) => set('inkoopprijsDatum', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Levertijd (dagen)</label>
              <input
                type="number"
                step="1"
                min="0"
                value={form.levertijd}
                onChange={(e) => set('levertijd', e.target.value)}
              />
            </div>
            <p className="hint" style={{ marginTop: 4 }}>
              Prijs geldt per Prijshoeveelheid {form.eenheid.toLowerCase()}
              {Number(form.inkoopkorting) > 0 &&
                ` — netto ${formatCurrency(
                  (Number(form.inkoopprijs) || 0) * (1 - Number(form.inkoopkorting) / 100)
                )}`}
            </p>
          </div>

          <div className="price-panel">
            <h4 className="price-panel-title">Verkooporder</h4>
            <div className="price-row">
              <label>Prijs</label>
              <input
                type="number"
                step="0.01"
                value={form.verkoopprijs}
                onChange={(e) => set('verkoopprijs', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Korting (%)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                value={form.verkoopkorting}
                onChange={(e) => set('verkoopkorting', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Regelkortingsgroep</label>
              <select
                value={form.regelkortingGroep}
                onChange={(e) => set('regelkortingGroep', e.target.value)}
                title="Kortingsgroep voor de handelsovereenkomsten (artikelcode Groep)"
              >
                <option value="">Geen</option>
                {artikelKortingsgroepen.map((g) => (
                  <option key={g.code} value={g.code}>
                    {g.naam && g.naam !== g.code ? `${g.code} — ${g.naam}` : g.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="price-row">
              <label>Prijshoeveelheid</label>
              <input
                type="number"
                step="1"
                min="1"
                value={form.verkoopprijsHoeveelheid}
                onChange={(e) => set('verkoopprijsHoeveelheid', e.target.value)}
              />
            </div>
            <div className="price-row">
              <label>Datum van prijs</label>
              <input
                type="date"
                value={form.verkoopprijsDatum}
                onChange={(e) => set('verkoopprijsDatum', e.target.value)}
              />
            </div>
            <p className="hint" style={{ marginTop: 4 }}>
              Prijs geldt per Prijshoeveelheid {form.eenheid.toLowerCase()}
              {Number(form.verkoopkorting) > 0 &&
                ` — netto ${formatCurrency(
                  (Number(form.verkoopprijs) || 0) * (1 - Number(form.verkoopkorting) / 100)
                )}`}
            </p>
          </div>
          </div>

          {!isNew && (
            <div className="price-panel" style={{ marginTop: 18 }}>
              <h4 className="price-panel-title">
                Regelkorting verkoop — groep {form.regelkortingGroep.trim() || 'geen'}
              </h4>
              <RegelkortingOverzicht
                artikel={{ artikelnummer: form.artikelnummer.trim(), regelkortingGroep: form.regelkortingGroep.trim() }}
              />
            </div>
          )}

          <div className="price-panel" style={{ marginTop: 18 }}>
            <h4 className="price-panel-title">Inkoopstaffel</h4>
            <div className="field" style={{ maxWidth: 260 }}>
              <label>Soort staffel</label>
              <select value={form.inkoopStaffelSoort} onChange={(e) => set('inkoopStaffelSoort', e.target.value)}>
                {Object.entries(STAFFEL_SOORTEN).map(([waarde, label]) => (
                  <option key={waarde} value={waarde}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {form.inkoopStaffelRegels.length > 0 && (
              <table className="data-table" style={{ maxWidth: 480 }}>
                <thead>
                  <tr>
                    <th className="num">T/m hoeveelheid ({form.eenheid.toLowerCase()})</th>
                    <th className="num">
                      {form.inkoopStaffelSoort === 'zending' ? 'Bedrag per zending' : `Prijs per ${form.eenheid.toLowerCase()}`}
                    </th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {form.inkoopStaffelRegels.map((r, i) => (
                    <tr key={i}>
                      <td className="num">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={r.tot}
                          onChange={(e) => setStaffelRegel(i, 'tot', e.target.value)}
                          style={{ textAlign: 'right' }}
                        />
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={r.prijs}
                          onChange={(e) => setStaffelRegel(i, 'prijs', e.target.value)}
                          style={{ textAlign: 'right' }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            set(
                              'inkoopStaffelRegels',
                              form.inkoopStaffelRegels.filter((_, j) => j !== i)
                            )
                          }
                        >
                          Verwijderen
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: 8 }}
              onClick={() => set('inkoopStaffelRegels', [...form.inkoopStaffelRegels, { tot: '', prijs: '' }])}
            >
              Staffelregel toevoegen
            </button>
            <p className="hint" style={{ marginTop: 8 }}>
              Op de inkooporder geldt de eerste regel waar de hoeveelheid onder of op valt
              {form.inkoopStaffelSoort === 'zending' && '; het bedrag wordt omgerekend naar een prijs per eenheid'}.
              Boven de hoogste regel geldt de gewone inkoopprijs hierboven.
            </p>
          </div>
        </div>
      )}

      {activeTab === 'afmetingen' && (
        <div>
          <h3 style={{ marginTop: 4 }}>Afmetingen &amp; gewicht</h3>
          <div className="field-row">
            <div className="field">
              <label>Hoogte (mm)</label>
              <input type="number" step="0.1" value={form.hoogte} onChange={(e) => set('hoogte', e.target.value)} />
            </div>
            <div className="field">
              <label>Breedte (mm)</label>
              <input type="number" step="0.1" value={form.breedte} onChange={(e) => set('breedte', e.target.value)} />
            </div>
            <div className="field">
              <label>Diepte (mm)</label>
              <input type="number" step="0.1" value={form.diepte} onChange={(e) => set('diepte', e.target.value)} />
            </div>
            <div className="field">
              <label>Gewicht (gram)</label>
              <input type="number" step="0.1" value={form.gewicht} onChange={(e) => set('gewicht', e.target.value)} />
            </div>
          </div>
        </div>
      )}

      {activeTab === 'voorraad' && !isNew && <VoorraadTab artikel={artikel} />}

      {activeTab === 'orders' && !isNew && (
        <OpenOrdersTab artikel={artikel} openVerkoop={openVerkoop} openInkoop={openInkoop} />
      )}

      {activeTab === 'documenten' && !isNew && <DocumentenTab artikel={artikel} />}

      {activeTab === 'stuklijst' && !isNew && form.artikeltype === 'Stuklijst' && (
        <StuklijstTab artikel={artikel} />
      )}

      {activeTab === 'route' && !isNew && form.artikeltype === 'Stuklijst' && (
        <RouteTab artikel={artikel} />
      )}

      {isNew && activeTab === 'algemeen' && (
        <div className="banner banner-info">
          Voorraad stel je hierna in via de Voorraad-pagina (of het tabblad "Voorraad" zodra dit
          artikel is opgeslagen): daar boek je per locatie een "in"-mutatie, zodat er altijd een
          boeking van blijft staan.
        </div>
      )}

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

// Alleen-lezen overzicht van de actuele voorraad per locatie + recente
// mutaties van dit ene artikel, met een snelkoppeling om direct een mutatie
// te boeken zonder terug te hoeven naar de Voorraad-pagina.
function VoorraadTab({ artikel }) {
  const { standenPerArtikel, totalenPerArtikel, loading: loadingStanden } = useVoorraadTotals()
  const { mutaties: mutatiesVoorArtikel, loading: loadingMutaties } = useMutaties({ artikelId: artikel.id, max: 10 })
  const [mutatieBoeken, setMutatieBoeken] = useState(false)

  const standen = standenPerArtikel[artikel.id] || []
  const totaal = totalenPerArtikel[artikel.id] || 0
  const laag = totaal <= Number(artikel.minVoorraad || 0)

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div>
          Totale voorraad: <strong>{formatNumber(totaal)}</strong> {artikel.eenheid}
          {laag && (
            <span className="badge badge-warning" style={{ marginLeft: 8 }}>
              laag
            </span>
          )}
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMutatieBoeken(true)}>
          Mutatie boeken
        </button>
      </div>

      {loadingStanden ? (
        <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
      ) : standen.length === 0 ? (
        <div className="empty-state">Nog geen voorraad geboekt op een locatie.</div>
      ) : (
        <table className="data-table" style={{ marginBottom: 18 }}>
          <thead>
            <tr>
              <th>Locatie</th>
              <th className="num">Voorraad</th>
            </tr>
          </thead>
          <tbody>
            {standen.map((s) => (
              <tr key={s.locatieId} style={{ cursor: 'default' }}>
                <td>{s.locatieCode}</td>
                <td className="num">
                  {formatNumber(s.aantal)} {artikel.eenheid}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h3>Recente mutaties</h3>
        <a href={`/voorraad/mutaties?artikel=${encodeURIComponent(artikel.artikelnummer)}`} className="hint">
          Alle mutaties van dit artikel →
        </a>
      </div>
      {loadingMutaties ? (
        <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
      ) : mutatiesVoorArtikel.length === 0 ? (
        <div className="empty-state">Nog geen mutaties voor dit artikel.</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Datum</th>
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
              {mutatiesVoorArtikel.map((m) => (
                <tr key={m.id} style={{ cursor: 'default' }}>
                  <td>{formatDateTime(m.datum)}</td>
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

      {mutatieBoeken && (
        <Modal title="Voorraadmutatie boeken" onClose={() => setMutatieBoeken(false)}>
          <MutatieForm artikel={artikel} standen={standen} onDone={() => setMutatieBoeken(false)} />
        </Modal>
      )}

    </div>
  )
}

// Wat er van dit artikel openstaat: nog te leveren aan klanten en nog te
// ontvangen van leveranciers. Klik op een regel om de order te openen.
function OpenOrdersTab({ artikel, openVerkoop, openInkoop }) {
  const [verkooporder, setVerkooporder] = useState(null)
  const [inkooporder, setInkooporder] = useState(null)
  const eenheid = artikel.eenheid ? ` ${artikel.eenheid}` : ''

  function blok(titel, data, kolomNaam, rij, leeg) {
    return (
      <>
        <h3>
          {titel}: {data.loading ? '…' : formatNumber(data.totaal)}
          {eenheid}
        </h3>
        {data.error && <div className="banner banner-danger">{data.error}</div>}
        {data.loading ? (
          <p className="page-header-sub" style={{ margin: '0 0 18px' }}>
            Laden…
          </p>
        ) : data.regels.length === 0 ? (
          <p className="page-header-sub" style={{ margin: '0 0 18px' }}>
            {leeg}
          </p>
        ) : (
          <div style={{ overflowX: 'auto', marginBottom: 18 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>{kolomNaam}</th>
                  <th className="num">Besteld</th>
                  <th className="num">Open</th>
                  <th>Leverdatum</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>{data.regels.map(rij)}</tbody>
            </table>
          </div>
        )}
      </>
    )
  }

  return (
    <div>
      {blok(
        'Te leveren aan klanten',
        openVerkoop,
        'Klant',
        (r) => (
          <tr key={r.id} onClick={() => setVerkooporder(r.order)} title="Verkooporder openen">
            <td>{r.ordernummer}</td>
            <td>
              {r.klantcode}
              {r.klantNaam ? ` — ${r.klantNaam}` : ''}
            </td>
            <td className="num">{formatNumber(r.besteld)}</td>
            <td className="num">
              {formatNumber(r.open)}
              {eenheid}
            </td>
            <td>{r.leverdatum ? formatDate(r.leverdatum) : '-'}</td>
            <td>
              <span className={'badge ' + (VERKOOP_STATUS_BADGE[r.status] || 'badge-neutral')}>
                {VERKOOP_STATUS_LABEL[r.status] || r.status}
              </span>
            </td>
          </tr>
        ),
        'Niets open op een verkooporder.'
      )}

      {blok(
        'Nog te ontvangen van leveranciers',
        openInkoop,
        'Leverancier',
        (r) => (
          <tr key={r.id} onClick={() => setInkooporder(r.order)} title="Inkooporder openen">
            <td>{r.ordernummer}</td>
            <td>
              {r.leverancierscode}
              {r.leverancierNaam ? ` — ${r.leverancierNaam}` : ''}
            </td>
            <td className="num">{formatNumber(r.besteld)}</td>
            <td className="num">
              {formatNumber(r.open)}
              {eenheid}
            </td>
            <td>{r.leverdatum ? formatDate(r.leverdatum) : '-'}</td>
            <td>
              <span className={'badge ' + (INKOOP_STATUS_BADGE[r.status] || 'badge-neutral')}>
                {INKOOP_STATUS_LABEL[r.status] || r.status}
              </span>
            </td>
          </tr>
        ),
        'Niets open op een inkooporder.'
      )}

      {verkooporder && (
        <Modal title={`Verkooporder ${verkooporder.ordernummer}`} onClose={() => setVerkooporder(null)} width={1120}>
          <VerkooporderForm verkooporder={verkooporder} onDone={() => setVerkooporder(null)} />
        </Modal>
      )}

      {inkooporder && (
        <Modal title={`Inkooporder ${inkooporder.ordernummer}`} onClose={() => setInkooporder(null)} width={1120}>
          <InkooporderForm inkooporder={inkooporder} onDone={() => setInkooporder(null)} />
        </Modal>
      )}
    </div>
  )
}

// PDF-documenten gekoppeld aan dit artikel (bijv. datasheets, certificaten).
// Bestand gaat naar Storage, de metadata (naam/grootte/link) naar Firestore —
// zie lib/documenten.js.
export function DocumentenTab({ artikel, titel = 'Documenten' }) {
  const { profile, isAdmin } = useAuth()
  const { data: documenten, loading } = useCollection('artikeldocumenten', {
    orderByField: 'datum',
    orderDirection: 'desc',
  })
  const fileInputRef = useRef(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)

  const documentenVoorArtikel = useMemo(
    () => documenten.filter((d) => d.artikelId === artikel.id),
    [documenten, artikel.id]
  )
  const tekeningen = Array.isArray(artikel.tekeningen) ? artikel.tekeningen : []

  // Een of meer PDF's uploaden, gekozen via de knop of hierheen gesleept.
  async function uploadBestanden(bestanden) {
    const lijst = [...bestanden]
    if (lijst.length === 0 || uploading) return
    setError(null)
    setUploading(true)
    const fouten = []
    for (const file of lijst) {
      try {
        await uploadArtikelDocument({
          artikel,
          file,
          gebruiker: profile?.naam || profile?.email,
        })
      } catch (err) {
        fouten.push(lijst.length > 1 ? `${file.name}: ${err.message}` : err.message)
      }
    }
    if (fouten.length) setError(fouten.join(' '))
    setUploading(false)
  }

  function handleFileChange(e) {
    const bestanden = [...(e.target.files || [])]
    e.target.value = ''
    uploadBestanden(bestanden)
  }

  // Slepen vanuit de Verkenner of Outlook. De teller voorkomt knipperen als
  // de muis over onderdelen binnen het vak gaat.
  const [slepen, setSlepen] = useState(false)
  const sleepTeller = useRef(0)
  const sleeptBestanden = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
  const sleepProps = {
    onDragEnter: (e) => {
      if (!sleeptBestanden(e)) return
      e.preventDefault()
      sleepTeller.current += 1
      setSlepen(true)
    },
    onDragOver: (e) => {
      if (!sleeptBestanden(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (e) => {
      if (!sleeptBestanden(e)) return
      sleepTeller.current = Math.max(0, sleepTeller.current - 1)
      if (sleepTeller.current === 0) setSlepen(false)
    },
    onDrop: (e) => {
      if (!sleeptBestanden(e)) return
      e.preventDefault()
      sleepTeller.current = 0
      setSlepen(false)
      uploadBestanden(e.dataTransfer.files)
    },
  }

  async function handleDelete(documentItem) {
    if (!confirm(`"${documentItem.bestandsnaam}" verwijderen?`)) return
    setError(null)
    try {
      await verwijderArtikelDocument(documentItem)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div className={'sleepvak' + (slepen ? ' sleepvak-actief' : '')} {...sleepProps}>
      {slepen && <div className="sleepvak-melding">Laat los om de PDF toe te voegen</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>{titel}</h3>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
        >
          {uploading ? 'Uploaden…' : '+ PDF toevoegen'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf"
          multiple
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />
      </div>

      {error && <div className="banner banner-danger">{error}</div>}

      {loading ? (
        <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
      ) : documentenVoorArtikel.length === 0 && tekeningen.length === 0 ? (
        <div className="empty-state">
          Nog geen documenten gekoppeld aan dit artikel. Sleep een PDF hierheen of kies “+ PDF toevoegen”.
        </div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Bestand</th>
              <th className="num">Grootte</th>
              <th>Datum</th>
              <th>Door</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {tekeningen.map((t) => (
              <tr key={t.pad} style={{ cursor: 'default' }}>
                <td>
                  <a href={tekeningHref(t)} target="_blank" rel="noopener noreferrer">
                    {t.bestand || t.naam}
                  </a>
                </td>
                <td className="num">-</td>
                <td>-</td>
                <td>Axapta</td>
                <td></td>
              </tr>
            ))}
            {documentenVoorArtikel.map((d) => (
              <tr key={d.id} style={{ cursor: 'default' }}>
                <td>
                  <a href={d.url} target="_blank" rel="noopener noreferrer">
                    {d.bestandsnaam}
                  </a>
                </td>
                <td className="num">{formatBytes(d.grootte)}</td>
                <td>{formatDateTime(d.datum)}</td>
                <td>{d.geuploadDoor || '-'}</td>
                <td style={{ textAlign: 'right' }}>
                  {isAdmin && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleDelete(d)}
                    >
                      Verwijderen
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {documentenVoorArtikel.length + tekeningen.length > 0 && (
        <p className="hint" style={{ marginTop: 8 }}>Sleep een PDF hierheen om hem toe te voegen.</p>
      )}
    </div>
  )
}

// Componenten (+ aantal) van een artikel met artikeltype "Stuklijst". Platte
// collectie `stuklijstregels`, client-side gefilterd op stuklijstArtikelId —
// zelfde patroon als Voorraad/Documenten hierboven.
function StuklijstTab({ artikel }) {
  const { isAdmin } = useAuth()
  const { data: regels, loading } = useCollection('stuklijstregels')
  const [componentTekst, setComponentTekst] = useState('')
  const [componentArtikel, setComponentArtikel] = useState(null)
  const [aantal, setAantal] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const regelsVoorStuklijst = useMemo(
    () => regels.filter((r) => r.stuklijstArtikelId === artikel.id),
    [regels, artikel.id]
  )

  // Alleen de componenten van deze stuklijst ophalen, voor de kostprijs.
  const artikelenById = useArtikelenOpId(regelsVoorStuklijst.map((r) => r.componentArtikelId))

  const kostprijs = regelsVoorStuklijst.reduce((sum, r) => {
    const component = artikelenById[r.componentArtikelId]
    // Inkoopprijs geldt per inkoopprijsHoeveelheid (bijv. per 100 stuks).
    const prijs = (Number(component?.inkoopprijs) || 0) / (Number(component?.inkoopprijsHoeveelheid) || 1)
    const korting = Number(component?.inkoopkorting) || 0
    return sum + prijs * (1 - korting / 100) * (Number(r.aantal) || 0)
  }, 0)

  async function handleToevoegen(e) {
    e.preventDefault()
    setError(null)
    if (!componentArtikel) {
      setError(componentTekst.trim() ? `Artikel "${componentTekst.trim()}" bestaat niet.` : 'Kies een component.')
      return
    }
    setSaving(true)
    try {
      await voegStuklijstRegelToe({ stuklijstArtikel: artikel, componentArtikel, aantal })
      setComponentTekst('')
      setComponentArtikel(null)
      setAantal('')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleAantalChange(regel, value) {
    if (value === '' || Number(value) === regel.aantal) return
    try {
      await wijzigStuklijstRegelAantal(regel.id, value)
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleVerwijderen(regel) {
    if (!confirm(`Component ${regel.componentArtikelnummer} verwijderen uit deze stuklijst?`)) return
    try {
      await verwijderStuklijstRegel(regel.id)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div>
      <h3 style={{ marginTop: 4 }}>Componenten</h3>

      {error && <div className="banner banner-danger">{error}</div>}

      <div className="field-row" style={{ alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: 2 }}>
          <label>Component</label>
          <ArtikelKiezer
            value={componentTekst}
            onChange={setComponentTekst}
            onKies={setComponentArtikel}
            filter={(a) => a.id !== artikel.id}
            placeholder="Typ artikelnummer of naam…"
          />
          {componentArtikel && <span className="hint">{componentArtikel.naam}</span>}
        </div>
        <div className="field">
          <label>Aantal</label>
          <input
            type="number"
            min="0"
            step="0.01"
            value={aantal}
            onChange={(e) => setAantal(e.target.value)}
            style={{ maxWidth: 120 }}
          />
        </div>
        <div className="field" style={{ flex: 'none' }}>
          <button type="button" className="btn btn-secondary" onClick={handleToevoegen} disabled={saving}>
            {saving ? 'Toevoegen…' : '+ Toevoegen'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
      ) : regelsVoorStuklijst.length === 0 ? (
        <div className="empty-state">Nog geen componenten in deze stuklijst.</div>
      ) : (
        <>
          <table className="data-table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>Artikelnummer</th>
                <th>Naam</th>
                <th className="num">Aantal</th>
                <th>Eenheid</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {regelsVoorStuklijst.map((r) => (
                <tr key={r.id} style={{ cursor: 'default' }}>
                  <td>{r.componentArtikelnummer}</td>
                  <td>{r.componentNaam}</td>
                  <td className="num">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      defaultValue={r.aantal}
                      onBlur={(e) => handleAantalChange(r, e.target.value)}
                      style={{ maxWidth: 90, textAlign: 'right' }}
                    />
                  </td>
                  <td>{r.componentEenheid}</td>
                  <td style={{ textAlign: 'right' }}>
                    {isAdmin && (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => handleVerwijderen(r)}
                    >
                      Verwijderen
                    </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint" style={{ marginTop: 10 }}>
            Kostprijs op basis van huidige inkoopprijzen van de componenten:{' '}
            <strong>{formatCurrency(kostprijs)}</strong>
          </p>
        </>
      )}
    </div>
  )
}

// Route (bewerkingen) van een artikel met artikeltype "Stuklijst": de
// volgorde van bewerkingscentra waar dit artikel doorheen gaat om te worden
// geproduceerd, incl. tijd per stuk. Zelfde platte-collectie-patroon als
// Stuklijst hierboven, maar op volgnummer gesorteerd zodat de bewerkingen in
// de juiste volgorde staan.
function RouteTab({ artikel }) {
  const { isAdmin } = useAuth()
  const { data: regels, loading } = useCollection('routeregels')
  const regelsVoorRoute = useMemo(
    () =>
      regels
        .filter((r) => r.artikelId === artikel.id)
        .sort((a, b) => (Number(a.volgnummer) || 0) - (Number(b.volgnummer) || 0)),
    [regels, artikel.id]
  )

  const [volgnummer, setVolgnummer] = useState('10')
  const [bewerking, setBewerking] = useState('')
  const [bewerkingscentrum, setBewerkingscentrum] = useState('')
  const [insteltijd, setInsteltijd] = useState('')
  const [tijd, setTijd] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const totaleInsteltijd = regelsVoorRoute.reduce((sum, r) => sum + (Number(r.insteltijd) || 0), 0)
  const totaleTijd = regelsVoorRoute.reduce((sum, r) => sum + (Number(r.tijd) || 0), 0)

  async function handleToevoegen(e) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      await voegRouteRegelToe({ artikel, volgnummer, bewerking, bewerkingscentrum, insteltijd, tijd })
      const volgend = (Number(volgnummer) || 0) + 10
      setVolgnummer(String(volgend))
      setBewerking('')
      setBewerkingscentrum('')
      setInsteltijd('')
      setTijd('')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleVeldChange(regel, veld, value) {
    if (value === '' || value === String(regel[veld])) return
    try {
      await wijzigRouteRegel(regel.id, { [veld]: value })
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleVerwijderen(regel) {
    if (!confirm(`Bewerking ${regel.volgnummer} (${regel.bewerkingscentrum}) verwijderen uit deze route?`)) return
    try {
      await verwijderRouteRegel(regel.id)
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <div>
      <h3 style={{ marginTop: 4 }}>Bewerkingen</h3>

      {error && <div className="banner banner-danger">{error}</div>}

      <div className="field-row" style={{ alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: 'none' }}>
          <label>Volgnr.</label>
          <input
            type="number"
            min="1"
            step="10"
            value={volgnummer}
            onChange={(e) => setVolgnummer(e.target.value)}
            style={{ maxWidth: 80 }}
          />
        </div>
        <div className="field" style={{ flex: 2 }}>
          <label>Bewerking</label>
          <input
            type="text"
            value={bewerking}
            onChange={(e) => setBewerking(e.target.value)}
            placeholder="bijv. Draaien, Frezen, Lassen"
          />
        </div>
        <div className="field" style={{ flex: 2 }}>
          <label>Bewerkingscentrum</label>
          <input
            type="text"
            value={bewerkingscentrum}
            onChange={(e) => setBewerkingscentrum(e.target.value)}
            placeholder="bijv. DRAAI01"
          />
        </div>
        <div className="field">
          <label>Insteltijd (min)</label>
          <input
            type="number"
            min="0"
            step="0.1"
            value={insteltijd}
            onChange={(e) => setInsteltijd(e.target.value)}
            style={{ maxWidth: 120 }}
          />
        </div>
        <div className="field">
          <label>Tijd (min/stuk)</label>
          <input
            type="number"
            min="0"
            step="0.1"
            value={tijd}
            onChange={(e) => setTijd(e.target.value)}
            style={{ maxWidth: 120 }}
          />
        </div>
        <div className="field" style={{ flex: 'none' }}>
          <button type="button" className="btn btn-secondary" onClick={handleToevoegen} disabled={saving}>
            {saving ? 'Toevoegen…' : '+ Toevoegen'}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state"><div className="spinner" style={{ margin: '0 auto' }} /></div>
      ) : regelsVoorRoute.length === 0 ? (
        <div className="empty-state">Nog geen bewerkingen in deze route.</div>
      ) : (
        <>
          <table className="data-table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th className="num">Volgnr.</th>
                <th>Bewerking</th>
                <th>Bewerkingscentrum</th>
                <th className="num">Insteltijd (min)</th>
                <th className="num">Tijd (min/stuk)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {regelsVoorRoute.map((r) => (
                <tr key={r.id} style={{ cursor: 'default' }}>
                  <td className="num">
                    <input
                      type="number"
                      min="1"
                      step="10"
                      defaultValue={r.volgnummer}
                      onBlur={(e) => handleVeldChange(r, 'volgnummer', e.target.value)}
                      style={{ maxWidth: 70, textAlign: 'right' }}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      defaultValue={r.bewerking}
                      onBlur={(e) => handleVeldChange(r, 'bewerking', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      defaultValue={r.bewerkingscentrum}
                      onBlur={(e) => handleVeldChange(r, 'bewerkingscentrum', e.target.value)}
                    />
                  </td>
                  <td className="num">
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      defaultValue={r.insteltijd}
                      onBlur={(e) => handleVeldChange(r, 'insteltijd', e.target.value)}
                      style={{ maxWidth: 90, textAlign: 'right' }}
                    />
                  </td>
                  <td className="num">
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      defaultValue={r.tijd}
                      onBlur={(e) => handleVeldChange(r, 'tijd', e.target.value)}
                      style={{ maxWidth: 90, textAlign: 'right' }}
                    />
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {isAdmin && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleVerwijderen(r)}
                      >
                        Verwijderen
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint" style={{ marginTop: 10 }}>
            Totale insteltijd: <strong>{formatNumber(totaleInsteltijd, 1)} min</strong> · Totale
            bewerkingstijd per stuk: <strong>{formatNumber(totaleTijd, 1)} min</strong>
          </p>
        </>
      )}
    </div>
  )
}
