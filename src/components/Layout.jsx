import { useEffect, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useInstellingen } from '../hooks/useInstellingen'
import { magScherm, ROL_LABELS } from '../lib/rollen'

const navItems = [
  // Alleen voor de rol leverancier (zie src/lib/rollen.js).
  { to: '/gereed-melden', label: 'Gereed melden' },
  // Uitklapbare groep: `groep` is de sleutel waaronder open/dicht bewaard wordt.
  {
    groep: 'inkoop',
    label: 'Inkoop',
    items: [
      { to: '/leveranciers', label: 'Leveranciers' },
      { to: '/inkooporders', label: 'Inkooporders', end: true },
      { to: '/inkooporders/openstaand', label: 'Openstaande inkoop' },
      { to: '/inkooporders/stickers', label: 'Stickers aanvragen' },
      { to: '/inkooporders/ontvangst', label: 'Goederen ontvangen', end: true },
      { to: '/inkooporders/ontvangst/rapporten', label: 'Ontvangstrapporten' },
      { to: '/inkoopsjablonen', label: 'Inkoopsjablonen' },
    ],
  },
  { to: '/artikelen', label: 'Artikelen' },
  { to: '/gereedschappen', label: 'Gereedschappen' },
  { to: '/labels', label: 'Labels' },
  { to: '/klanten', label: 'Klanten' },
  { to: '/handelsovereenkomsten', label: 'Handelsovereenkomsten' },
  { to: '/postnl', label: 'PostNL-labels' },
  { to: '/aanbiedingen', label: 'Aanbiedingen' },
  { to: '/verkooporders', label: 'Verkooporders', end: true },
  { to: '/verkooporders/openstaand', label: 'Openstaande orders' },
  { to: '/verkoopmail', label: 'Verkoopmail' },
  { to: '/picklijsten', label: 'Picklijsten', end: true },
  { to: '/picklijsten/rapporten', label: 'Pickrapporten' },
  { to: '/picklijsten/inpakrapporten', label: 'Inpakrapporten' },
  { to: '/palletbonnen', label: 'Palletbonnen' },
  { to: '/facturen', label: 'Facturen' },
  { to: '/voorraad', label: 'Voorraad', end: true },
  { to: '/voorraad/inboeken', label: 'Inboeken' },
  { to: '/voorraad/mutaties', label: 'Voorraadmutaties' },
  { to: '/voorraad/op-voorraad/rapport', label: 'Op voorraad gezet' },
  { to: '/productieorders', label: 'Productieorders' },
  {
    groep: 'avres-verpakken',
    label: 'Avres verpakken',
    items: [
      { to: '/montage', label: 'Montage', end: true },
      { to: '/montage/sessies', label: 'Montage sessies' },
      { to: '/montage/materiaal', label: 'Verpakkingsmateriaal' },
      { to: '/montage/handleiding', label: 'Handleiding' },
      { to: '/verpakken/weegschaal', label: 'Weegschaal test', end: true },
    ],
  },
  { to: '/verpakken', label: 'Verpakken doos', end: true },
  { to: '/verpakken/voorschriften', label: 'Verpakkingsvoorschriften', end: true },
  { to: '/verpakken/voorschriften/nieuw', label: 'Voorschrift toevoegen' },
  { to: '/locaties', label: 'Locaties' },
  { to: '/looproute', label: 'Looproute' },
]

const adminNavItems = [{ to: '/gebruikers', label: 'Administratie' }]

const GROEPEN_SLEUTEL = 'fmid-erp:menugroepen'

function leesOpenGroepen() {
  try {
    return JSON.parse(localStorage.getItem(GROEPEN_SLEUTEL)) || {}
  } catch {
    return {}
  }
}

// Zelfde regel als NavLink: met `end` alleen exact, anders ook onderliggende paden.
function padActief(pad, item) {
  if (pad === item.to) return true
  return !item.end && pad.startsWith(item.to + '/')
}

// Alleen de menu-items die deze rol mag openen; lege groepen vallen weg.
function menuVoorRol(rol) {
  return navItems
    .map((item) => (item.groep ? { ...item, items: item.items.filter((sub) => magScherm(rol, sub.to)) } : item))
    .filter((item) => (item.groep ? item.items.length > 0 : magScherm(rol, item.to)))
}

function MenuLink({ item }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) => 'sidebar-link' + (isActive ? ' active' : '')}
    >
      {item.label}
    </NavLink>
  )
}

function MenuGroep({ groep, open, actief, onWissel }) {
  return (
    <div className={'sidebar-groep' + (open ? ' open' : '')}>
      <button
        type="button"
        className={'sidebar-link sidebar-groep-kop' + (actief && !open ? ' bevat-actief' : '')}
        aria-expanded={open}
        onClick={() => onWissel(!open)}
      >
        <span>{groep.label}</span>
        <span className="sidebar-groep-pijl" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="sidebar-groep-items">
          {groep.items.map((item) => (
            <MenuLink key={item.to} item={item} />
          ))}
        </div>
      )}
    </div>
  )
}

export default function Layout({ children }) {
  const { profile, logout, isAdmin } = useAuth()
  const { testfase, testEmail } = useInstellingen()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [openGroepen, setOpenGroepen] = useState(leesOpenGroepen)

  function zetGroep(sleutel, open) {
    setOpenGroepen((oud) => {
      if (Boolean(oud[sleutel]) === open) return oud
      const nieuw = { ...oud, [sleutel]: open }
      localStorage.setItem(GROEPEN_SLEUTEL, JSON.stringify(nieuw))
      return nieuw
    })
  }

  const menu = menuVoorRol(profile?.role)
  const actieveGroep = menu.find((item) => item.groep && item.items.some((sub) => padActief(pathname, sub)))?.groep

  // Kom je op een pagina uit een groep, dan klapt die groep open. Daarna kun
  // je hem gewoon weer dichtklappen.
  useEffect(() => {
    if (actieveGroep) zetGroep(actieveGroep, true)
  }, [actieveGroep, pathname])

  async function handleLogout() {
    await logout()
    navigate('/login')
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-logo">
            <img src="/fmid-logo.png" alt="FMID" />
          </div>
          <small>ERP · Machinefabriek Van Andel</small>
        </div>
        <nav className="sidebar-nav">
          {menu.map((item) =>
            item.groep ? (
              <MenuGroep
                key={item.groep}
                groep={item}
                open={Boolean(openGroepen[item.groep])}
                actief={actieveGroep === item.groep}
                onWissel={(open) => zetGroep(item.groep, open)}
              />
            ) : (
              <MenuLink key={item.to} item={item} />
            )
          )}
          {isAdmin &&
            adminNavItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => 'sidebar-link' + (isActive ? ' active' : '')}
              >
                {item.label}
              </NavLink>
            ))}
        </nav>
        <div className="sidebar-footer">
          {testfase && (
            <div className="sidebar-testfase" title="Mail gaat alleen naar de testadressen, behalve inkooporders, stickerbestellingen, aanbiedingen en het verkoopmailrapport">
              Testfase · mail alleen naar {testEmail}
            </div>
          )}
          <div className="sidebar-user">
            <strong>{profile?.naam || profile?.email}</strong>
            {ROL_LABELS[profile?.role] || 'Invoer'}
          </div>
          <button className="btn btn-secondary btn-sm sidebar-logout" onClick={handleLogout}>
            Uitloggen
          </button>
          <div className="sidebar-versie">Versie {__APP_VERSIE__}</div>
        </div>
      </aside>
      <div className="main">{children}</div>
    </div>
  )
}
