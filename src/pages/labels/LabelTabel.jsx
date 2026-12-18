import { memo } from 'react'
import { verpakkingVan } from '../../lib/labels'

// De labellijst zelf: één regel per label (doos en zak apart). Klik kiest het label.
// memo: de lijst telt ruim 1400 regels en hoeft niet mee te tekenen met de rest.
export const LabelTabel = memo(function LabelTabel({ regels, gekozen, metKlant, onKies }) {
  return (
    <div className="label-tabel">
      <table className="data-table">
        <thead>
          <tr>
            <th>Artikelnummer</th>
            <th>Omschrijving</th>
            <th>Afmeting</th>
            <th>Verpakking</th>
            <th className="num">Stuks</th>
            <th>Barcode</th>
            {metKlant && <th>Klant</th>}
          </tr>
        </thead>
        <tbody>
          {regels.map((regel) => {
            const { label } = regel
            const verpakking = verpakkingVan(label)
            const actief = regel.sleutel === gekozen
            return (
              <tr
                key={regel.key}
                className={actief ? 'geselecteerd' : undefined}
                aria-selected={actief}
                tabIndex={0}
                onClick={() => onKies(regel)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return
                  e.preventDefault()
                  onKies(regel)
                }}
              >
                <td className="label-tabel-nummer">{regel.artikel.artikelnummer}</td>
                <td>{label.nl1 || regel.artikel.naam || '—'}</td>
                <td>{label.nl2 || '—'}</td>
                <td>{verpakking === 'Verpakking' ? '—' : verpakking}</td>
                <td className="num">{label.aantal || '—'}</td>
                <td>{label.barcode || '—'}</td>
                {metKlant && <td>{regel.klant}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
})
