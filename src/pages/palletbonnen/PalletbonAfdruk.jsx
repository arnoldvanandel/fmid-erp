import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import DocumentKnoppen from '../../components/DocumentKnoppen'
import { laadPalletbon } from '../../lib/palletbonnen'
import PalletbonDocument from './PalletbonDocument'

// Printbare palletbon (A4 op briefpapier), zoals de pakbon.
export default function PalletbonAfdruk() {
  const { id } = useParams()
  const [bon, setBon] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let actief = true
    laadPalletbon(id)
      .then((b) => actief && setBon(b))
      .catch((err) => actief && setError(err.message))
    return () => {
      actief = false
    }
  }, [id])

  useEffect(() => {
    if (bon) document.title = `Palletbon ${bon.palletnummer}`
  }, [bon])

  if (error) {
    return (
      <div className="center-screen">
        <div className="banner banner-danger">{error}</div>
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

  return (
    <div className="afdruk-scherm">
      <div className="afdruk-toolbar" style={{ gap: 8 }}>
        <Link className="btn btn-ghost" to={`/palletbonnen/${id}`}>
          Terug naar palletbon
        </Link>
      </div>
      <DocumentKnoppen gegevens={{ bon }} Document={PalletbonDocument} bestandsnaam={`Palletbon ${bon.palletnummer}`} />
      <PalletbonDocument bon={bon} />
    </div>
  )
}
