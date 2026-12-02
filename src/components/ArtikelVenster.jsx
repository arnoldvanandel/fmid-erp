import { useEffect, useState } from 'react'
import { doc, getDoc } from 'firebase/firestore'
import { db } from '../firebase'
import Modal from './Modal'
import ArtikelForm from '../pages/artikelen/ArtikelForm'

// "Ga naar hoofdtabel" zoals in Axapta: opent het artikel uit het
// artikelbestand in een venster bovenop het huidige scherm.
export default function ArtikelVenster({ artikelId, artikelnummer, onClose }) {
  const [artikel, setArtikel] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let actief = true
    getDoc(doc(db, 'artikelen', artikelId))
      .then((snap) => {
        if (!actief) return
        if (snap.exists()) setArtikel({ id: snap.id, ...snap.data() })
        else setError(`Artikel ${artikelnummer || ''} staat niet (meer) in het artikelbestand.`)
      })
      .catch((err) => actief && setError(err.message))
    return () => {
      actief = false
    }
  }, [artikelId, artikelnummer])

  return (
    <Modal title={`Artikel ${artikel?.artikelnummer || artikelnummer || ''}`} onClose={onClose} width={720}>
      {error ? (
        <div className="banner banner-danger">{error}</div>
      ) : !artikel ? (
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto' }} />
        </div>
      ) : (
        <ArtikelForm artikel={artikel} onDone={onClose} />
      )}
    </Modal>
  )
}
