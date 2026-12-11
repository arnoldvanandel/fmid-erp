import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { magScherm } from '../lib/rollen'

export default function ProtectedRoute({ children, adminOnly = false }) {
  const { user, profile, loading, error, isActive, logout } = useAuth()
  const location = useLocation()

  // Vlak na het inloggen is het profiel er nog niet. Zonder rol weten we niet
  // welke schermen iemand mag zien, dus wachten we daarop.
  if (loading || (user && !profile && !error)) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  if (!profile) {
    return (
      <div className="center-screen">
        <div className="card card-pad" style={{ maxWidth: 420, textAlign: 'center' }}>
          <h2>Profiel niet geladen</h2>
          <p className="page-header-sub">{error}</p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Opnieuw proberen
          </button>
        </div>
      </div>
    )
  }

  // Nieuw account dat nog niet door een admin is goedgekeurd: de rules laten
  // dan toch geen data door, dus toon meteen een duidelijke melding.
  if (!isActive) {
    return (
      <div className="center-screen">
        <div className="card card-pad login-card" style={{ maxWidth: 420, textAlign: 'center' }}>
          <img src="/fmid-logo.png" alt="FMID" className="login-logo" style={{ marginBottom: 18 }} />
          <h2>Wacht op goedkeuring</h2>
          <p className="page-header-sub">
            Je account ({profile.email}) is aangemaakt, maar moet nog door een beheerder worden
            goedgekeurd. Probeer het later opnieuw.
          </p>
          <button className="btn btn-secondary" onClick={logout}>
            Uitloggen
          </button>
        </div>
      </div>
    )
  }

  if (adminOnly && profile?.role !== 'admin') {
    return (
      <div className="center-screen">
        <div className="card card-pad" style={{ maxWidth: 420, textAlign: 'center' }}>
          <h2>Geen toegang</h2>
          <p className="page-header-sub">
            Dit onderdeel is alleen beschikbaar voor beheerders.
          </p>
        </div>
      </div>
    )
  }

  if (!magScherm(profile.role, location.pathname)) {
    return (
      <div className="center-screen">
        <div className="card card-pad" style={{ maxWidth: 420, textAlign: 'center' }}>
          <h2>Geen toegang</h2>
          <p className="page-header-sub">Dit onderdeel is niet beschikbaar voor het magazijn.</p>
          <Link className="btn btn-primary" to="/">
            Naar het startscherm
          </Link>
        </div>
      </div>
    )
  }

  return children
}
