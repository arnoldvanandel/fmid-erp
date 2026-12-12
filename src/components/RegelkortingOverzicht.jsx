import { Link } from 'react-router-dom'
import { useCollection } from '../hooks/useCollection'
import { formatDate, formatNumber } from '../lib/format'
import { CODES } from '../lib/regelkortingen'

function zelfde(a, b) {
  return String(a ?? '').trim().toUpperCase() === String(b ?? '').trim().toUpperCase()
}

function geldtVoorKlant(k, klant) {
  if (k.rekeningcode === 'alle') return true
  if (k.rekeningcode === 'tabel') return zelfde(k.rekening, klant.klantcode)
  return Boolean(klant.regelkortingGroep) && zelfde(k.rekening, klant.regelkortingGroep)
}

function geldtVoorArtikel(k, artikel) {
  if (k.artikelcode === 'alle') return true
  if (k.artikelcode === 'tabel') return zelfde(k.artikel, artikel.artikelnummer)
  return Boolean(artikel.regelkortingGroep) && zelfde(k.artikel, artikel.regelkortingGroep)
}

// Regelkortingen (handelsovereenkomsten) die gelden voor één klant of één
// artikel, zoals "Handelsovereenkomsten" vanuit de klant of het artikel in Axapta.
export default function RegelkortingOverzicht({ klant, artikel }) {
  const { data: kortingen, loading } = useCollection('regelkortingen')
  const lijst = kortingen
    .filter((k) => (k.soort || 'verkoop') === 'verkoop')
    .filter((k) => (klant ? geldtVoorKlant(k, klant) : geldtVoorArtikel(k, artikel)))
    .sort(
      (a, b) =>
        String(a.rekening || '~').localeCompare(String(b.rekening || '~'), 'nl', { numeric: true }) ||
        String(a.artikel || '~').localeCompare(String(b.artikel || '~'), 'nl', { numeric: true }) ||
        (Number(a.vanafAantal) || 0) - (Number(b.vanafAantal) || 0)
    )
  const zoek = klant ? klant.klantcode : artikel.regelkortingGroep || artikel.artikelnummer

  return (
    <div>
      {loading ? (
        <p className="hint">Laden…</p>
      ) : lijst.length === 0 ? (
        <p className="hint">Geen regelkortingen voor {klant ? 'deze klant' : 'dit artikel'}.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{klant ? 'Artikelcode' : 'Rekeningcode'}</th>
                <th>{klant ? 'Artikel / groep' : 'Klant / groep'}</th>
                <th className="num">Vanaf</th>
                <th>Periode</th>
                <th className="num">Korting %</th>
                <th>Volgende zoeken</th>
              </tr>
            </thead>
            <tbody>
              {lijst.map((k) => (
                <tr key={k.id}>
                  <td>{klant ? CODES[k.artikelcode] : CODES[k.rekeningcode]}</td>
                  <td>
                    {klant
                      ? k.artikelcode === 'alle' ? 'Alle artikelen' : k.artikel
                      : k.rekeningcode === 'alle' ? 'Alle klanten' : k.rekening}
                  </td>
                  <td className="num">{formatNumber(Number(k.vanafAantal) || 0)}</td>
                  <td>
                    {k.vanaf || k.tot ? `${k.vanaf ? formatDate(k.vanaf) : '…'} – ${k.tot ? formatDate(k.tot) : '…'}` : '-'}
                  </td>
                  <td className="num">
                    {formatNumber(Number(k.percentage1) || 0, 2)}
                    {Number(k.percentage2) > 0 && ` + ${formatNumber(Number(k.percentage2), 2)}`}
                  </td>
                  <td>{k.volgendeZoeken ? 'Ja' : 'Nee'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint" style={{ marginTop: 8 }}>
        <Link to={`/handelsovereenkomsten?zoek=${encodeURIComponent(zoek || '')}`}>
          Wijzigen of toevoegen in Handelsovereenkomsten
        </Link>
      </p>
    </div>
  )
}
