import {
  ArrowRightLeft, FileText, LayoutDashboard, LogOut, Menu, ScrollText, ShieldAlert, Smartphone, UserRound, Users, Workflow, X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { APPROVER_ROLES, ROLES } from '../format.js';
import { useSession } from '../session.jsx';
import { Logo } from './Logo.jsx';
import { ThemeSwitch } from './ThemeSwitch.jsx';

const item = (to, label, icon) => ({ to, label, icon });

function navigationFor(role) {
  if (role === 'admin') {
    return [
      item('/security', 'Security', ShieldAlert), item('/requests', 'Requests', FileText), item('/audit', 'Audit trail', ScrollText),
      item('/policies', 'Policies', Workflow), item('/users', 'People', Users), item('/delegations', 'Delegations', ArrowRightLeft),
    ];
  }
  return [
    item('/overview', 'Overview', LayoutDashboard), item('/requests', 'Requests', FileText),
    ...(APPROVER_ROLES.includes(role) ? [item('/delegations', 'Delegations', ArrowRightLeft)] : []),
    item('/policies', 'Policies', Workflow),
  ];
}

export function Layout() {
  const { user, config, signOut } = useSession();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [pathname]);

  const link = ({ to, label, icon: Icon }) => (
    <NavLink key={to} to={to} className="nav-link"><Icon size={18} aria-hidden="true" />{label}</NavLink>
  );
  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <Logo />
        <button type="button" className="icon-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="sidebar" aria-label={open ? 'Close menu' : 'Open menu'}>
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </header>
      <aside id="sidebar" className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="sidebar-logo"><Logo /></div>
        <nav aria-label="Main">{navigationFor(user.role).map(link)}</nav>
        <div className="sidebar-foot">
          {config.demoMode && <a className="nav-link" href="/demo/authenticator" target="_blank" rel="noreferrer"><Smartphone size={18} aria-hidden="true" />Demo authenticator</a>}
          {link(item('/account', 'My account', UserRound))}
          <ThemeSwitch />
          <div className="who">
            <div><strong>{user.name}</strong><span>{user.title || ROLES[user.role]}</span></div>
            <button type="button" className="icon-button" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut size={18} /></button>
          </div>
        </div>
      </aside>
      <main id="main" className="content"><Outlet /></main>
    </div>
  );
}
