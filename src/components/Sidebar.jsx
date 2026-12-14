import { useRef } from 'react';
import logo from '../assets/cidg-logo.svg';
import { SECTION_LABELS, parseSections } from '../constants';
import ChangePassword from './ChangePassword';
import AuthenticatorSettings from './AuthenticatorSettings';

export default function Sidebar({
  navItems, activeSection, setActiveSection, isMc, currentUser, authToken, handleLogout,
  onPasswordChanged, onAuthenticatorChanged, officeName = 'RCIDG 4A',
}) {
  const logoutDialog = useRef(null);
  const authenticatorEnabled = isMc || currentUser?.authenticatorEnabled !== false;
  return (
    <aside className="sidebar" aria-label="Dashboard Sidebar">
      <div className="sidebar__brand">
        <div className="seal-wrap">
          <img className="sidebar__seal" src={logo} alt="CIDG Seal" />
        </div>
        <div>
          <h2>{officeName}</h2>
          <span>Document Management System</span>
        </div>
      </div>

      <nav className="sidebar__nav">
        {navItems.map((item) => {
          const sectionKey = Object.keys(SECTION_LABELS).find((k) => SECTION_LABELS[k] === item);
          const allowed =
            (item === 'MC Master List' && isMc) ||
            (item === 'Activity Log') ||
            (item === 'User Management' && isMc) ||
            (sectionKey && (isMc || parseSections(currentUser?.section).includes(sectionKey)));

          return (
            <button
              key={item}
              type="button"
              disabled={!allowed}
              className={[
                'sidebar__link',
                activeSection === item ? 'sidebar__link--active' : '',
                !allowed ? 'sidebar__link--locked' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => allowed && setActiveSection(item)}
            >
              {item}
            </button>
          );
        })}
        <button type="button" className="sidebar__link sidebar__link--logout" aria-haspopup="dialog"
          onClick={() => logoutDialog.current.showModal()}>
          Logout
        </button>
      </nav>

      <dialog className="modal__card account-dialog" ref={logoutDialog} aria-labelledby="logout-title">
        <h3 id="logout-title">Log out?</h3>
        <div className="modal__actions">
          <button type="button" className="secondary" onClick={() => logoutDialog.current.close()}>
            Cancel
          </button>
          <button type="button" onClick={handleLogout}>Confirm Logout</button>
        </div>
      </dialog>

      <div className="sidebar__profile">
        <span className="sidebar__profile-name">{currentUser?.username}</span>
        <div className="sidebar__profile-actions">
          <ChangePassword token={authToken} onChanged={onPasswordChanged} authenticatorEnabled={authenticatorEnabled} />
          {!isMc && (
            <AuthenticatorSettings
              token={authToken}
              authenticatorEnabled={authenticatorEnabled}
              onChanged={onAuthenticatorChanged}
            />
          )}
        </div>
      </div>
    </aside>
  );
}
