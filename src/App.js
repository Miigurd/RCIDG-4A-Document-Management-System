import { useState, useMemo, useEffect, useRef } from 'react';
import './App.css';

import { API_BASE, SECTION_LABELS, MC_NAV_ITEMS, VIEWER_NAV_ITEMS, DEFAULT_FROM, RECEIVED_BY, parseSections } from './constants';
import { useToast } from './hooks/useToast';
import { useAuth, tabSession } from './hooks/useAuth';
import { useRecords } from './hooks/useRecords';
import { useFilters } from './hooks/useFilters';
import { useActivityLog } from './hooks/useActivityLog';
import { useUsers } from './hooks/useUsers';

import LoginPage from './components/LoginPage';
import Sidebar from './components/Sidebar';
import Toolbar from './components/Toolbar';
import RecordTable from './components/RecordTable';
import RecordForm from './components/RecordForm';
import EditModal from './components/EditModal';
import ActivityLog from './components/ActivityLog';
import ExpandedTableModal from './components/ExpandedTableModal';
import ToastContainer from './components/ToastContainer';
import UserManagement from './components/UserManagement';
import ExportSignatoriesModal from './components/ExportSignatoriesModal';

const PASSWORD_SAVED_NOTICE = 'Password saved. Sign in with your new password.';

function App() {
  const [office, setOffice] = useState(null);
  const officeName = office?.displayName || 'DMS';
  useEffect(() => {
    const controller = new AbortController();
    fetch(API_BASE + '/config/office', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(office => {
        if (typeof office?.displayName === 'string' && office.displayName) setOffice(office);
      })
      .catch(() => {}); // Stay neutral until the host supplies a profile.
    return () => controller.abort();
  }, []);

  const [view, setView] = useState(() => tabSession.token ? 'dashboard' : 'login');
  const [activeSection, setActiveSection] = useState(() => {
    const user = tabSession.user;
    const section = user?.role === 'SECTION' && parseSections(user.section).find((key) => Object.hasOwn(SECTION_LABELS, key));
    return SECTION_LABELS[section] || 'MC Master List';
  });
  const [isTableExpanded, setIsTableExpanded] = useState(false);
  const [isSignatoriesModalOpen, setIsSignatoriesModalOpen] = useState(false);
  const [newRecordOpen, setNewRecordOpen] = useState(false);
  const [signInNotice, setSignInNotice] = useState('');
  const sessionRestoredRef = useRef(false);

  // ── Hooks ──────────────────────────────────────────────────────────────────
  const { toasts, showToast, dismissToast } = useToast();

  const {
    authToken,
    username, setUsername,
    loginPassword, setLoginPassword, totpCode, setTotpCode,
    apiError, setApiError,
    isLoading,
    currentUser,
    isMc,
    startLogin,
    login,
    logout,
  } = useAuth();

  const isViewer = currentUser?.role === 'VIEWER';

  const {
    records,
    isSaving,
    isLoadingRecords,
    recordForm, setRecordForm, recordDefaults, resetRecordForm,
    formErrors, setFormErrors,
    formErrorMessage,
    editModal, setEditModal,
    editForm, setEditForm,
    editBaseline, setEditBaseline,
    editFormErrors, setEditFormErrors,
    editFormErrorMessage, setEditFormErrorMessage,
    handleFieldChange,
    handleEditFieldChange,
    previewCtrlNumbers,
    handleSaveRecord,
    handleOpenEdit,
    handleUpdateRecord,
    handleDeleteRecord,
    handleRemoveFile,
    handleExportPdf,
    handleExportCsv,
    handleExportExcel,
    refreshRecords,
  } = useRecords({ authToken, currentUser, isMc, showToast, office });

  const {
    search, setSearch,
    filterSection, setFilterSection,
    filterAction, setFilterAction,
    filterStatus, setFilterStatus,
    filterMonth, setFilterMonth,
    filterYear, setFilterYear,
    dateFrom, setDateFrom,
    dateTo, setDateTo,
    sortOrder, setSortOrder,
    clearFilters,
    isFiltered,
    displayRecords,
  } = useFilters({ records, currentUser, isMc, activeSection });

  const {
    filteredActivityLogs,
    activityLogSearch, setActivityLogSearch,
    activityLogActionFilter, setActivityLogActionFilter,
    normalizeAuditAction,
  } = useActivityLog({ authToken, activeSection, showToast });
  const { users, isLoading: usersLoading, loadUsers, createUser, updateUser: updateUserItem, deleteUser } =
    useUsers({ authToken, showToast });
  // ── Nav items ──────────────────────────────────────────────────────────────
  const navItems = useMemo(() => {
    if (isMc) return MC_NAV_ITEMS;
    if (isViewer) return VIEWER_NAV_ITEMS;
    const userSections = parseSections(currentUser?.section);
    const labels = userSections.map((s) => SECTION_LABELS[s]).filter(Boolean);
    return labels.length ? [...labels, 'Activity Log'] : [];
  }, [isMc, isViewer, currentUser]);

  // Apply form defaults once when a SECTION user session is already present in this tab
  useEffect(() => {
    if (sessionRestoredRef.current) return;
    sessionRestoredRef.current = true;
    if (!currentUser || currentUser.role !== 'SECTION' || !currentUser.section) return;
    const sec = parseSections(currentUser.section).find((key) => Object.hasOwn(SECTION_LABELS, key));
    if (!sec) return;
    setRecordForm((prev) => ({
      ...prev,
      section: sec,
      fromValue: DEFAULT_FROM[sec] || prev.fromValue,
      receivedBy: RECEIVED_BY[sec]?.[0] || '',
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  // ── Auth handlers ──────────────────────────────────────────────────────────
  const onSignedIn = (token, user, sectionDefaults) => {
    setSignInNotice('');
    setView('dashboard');
    if (sectionDefaults?.activeSection) {
      setActiveSection(sectionDefaults.activeSection);
      setRecordForm((prev) => ({
        ...prev,
        section: sectionDefaults.section,
        fromValue: sectionDefaults.fromValue,
        receivedBy: sectionDefaults.receivedBy,
      }));
    }
  };

  const handleLogout = () => {
    logout();
    setView('login');
    setActiveSection('MC Master List');
  };

  const handlePasswordChanged = () => {
    setSignInNotice(PASSWORD_SAVED_NOTICE);
    handleLogout();
  };

  useEffect(() => {
    const expire = (event) => {
      if (event.detail === authToken && authToken) {
        logout();
        setView('login');
        setActiveSection('MC Master List');
      }
    };
    window.addEventListener('dms-session-expired', expire);
    return () => window.removeEventListener('dms-session-expired', expire);
  }, [authToken, logout]);

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="app-shell">
      {view === 'login' ? (
        <LoginPage
          officeName={officeName}
          username={username}
          setUsername={setUsername}
          loginPassword={loginPassword}
          setLoginPassword={setLoginPassword}
          totpCode={totpCode}
          setTotpCode={setTotpCode}
          startLogin={() => startLogin(onSignedIn)}
          handleLogin={(challenge) => login(challenge, onSignedIn)}
          isLoading={isLoading}
          signInNotice={signInNotice}
          onAccountComplete={(mode, authenticatorEnabled) => {
            if (mode === 'reset') setSignInNotice(PASSWORD_SAVED_NOTICE);
            else if (mode === 'replace-authenticator')
              setSignInNotice('Authenticator updated. Sign in with a fresh code from your new authenticator.');
            else setSignInNotice(authenticatorEnabled
              ? 'Account activated. Sign in with your new password and a fresh authenticator code.'
              : 'Account activated. Sign in with your new password.');
          }}
          apiError={apiError}
          setApiError={setApiError}
        />
      ) : (
        <section className="dashboard" aria-label="Dashboard">
          <Sidebar
            officeName={officeName}
            navItems={navItems}
            activeSection={activeSection}
            setActiveSection={setActiveSection}
            isMc={isMc}
            currentUser={currentUser}
            authToken={authToken}
            handleLogout={handleLogout}
            onPasswordChanged={handlePasswordChanged}
            onAuthenticatorChanged={(enabled) => {
              setSignInNotice(enabled
                ? 'Authenticator turned on. Sign in with a fresh authenticator code.'
                : 'Authenticator turned off. Sign in with your password.');
              handleLogout();
            }}
          />

          <main className="content">
            <Toolbar
              activeSection={activeSection}
              isMc={isMc}
              isViewer={isViewer}
              apiError={apiError}
              search={search} setSearch={setSearch}
              filterSection={filterSection} setFilterSection={setFilterSection}
              filterAction={filterAction} setFilterAction={setFilterAction}
              filterStatus={filterStatus} setFilterStatus={setFilterStatus}
              filterMonth={filterMonth} setFilterMonth={setFilterMonth}
              totalRecords={records.length}
              filterYear={filterYear} setFilterYear={setFilterYear}
              dateFrom={dateFrom} setDateFrom={setDateFrom}
              dateTo={dateTo} setDateTo={setDateTo}
              isFiltered={isFiltered}
              clearFilters={clearFilters}
              sortOrder={sortOrder}
              setSortOrder={setSortOrder}
              records={records}
              displayRecords={displayRecords}
              onOpenSignatoriesModal={office ? () => setIsSignatoriesModalOpen(true) : undefined}
              handleExportCsv={handleExportCsv}
              handleExportExcel={office?.features?.excelExport === true ? handleExportExcel : undefined}
              refreshRecords={refreshRecords}
              isLoadingRecords={isLoadingRecords}
              onNewRecord={() => setNewRecordOpen(true)}
              activityLogSearch={activityLogSearch}
              setActivityLogSearch={setActivityLogSearch}
              activityLogActionFilter={activityLogActionFilter}
              setActivityLogActionFilter={setActivityLogActionFilter}
            />

            <div className="content__body">
              {activeSection === 'User Management' ? (
                <UserManagement authToken={authToken}
                  users={users}
                  isLoading={usersLoading}
                  loadUsers={loadUsers}
                  createUser={createUser}
                  updateUser={updateUserItem}
                  deleteUser={deleteUser}
                  currentUser={currentUser}
                />
              ) : activeSection === 'Activity Log' ? (
                <ActivityLog
                  filteredActivityLogs={filteredActivityLogs}
                  activityLogSearch={activityLogSearch}
                  setActivityLogSearch={setActivityLogSearch}
                  activityLogActionFilter={activityLogActionFilter}
                  setActivityLogActionFilter={setActivityLogActionFilter}
                  normalizeAuditAction={normalizeAuditAction}
                />
              ) : (
                <>
                  <div className="tables">
                    <RecordTable
                      displayRecords={displayRecords}
                      activeSection={activeSection}
                      setIsTableExpanded={setIsTableExpanded}
                      handleOpenEdit={handleOpenEdit}
                      authToken={authToken}
                      isLoadingRecords={isLoadingRecords}
                    />
                  </div>
                </>
              )}
            </div>
          </main>
        </section>
      )}

      {view === 'dashboard' && activeSection !== 'User Management' && activeSection !== 'Activity Log' && (
        <RecordForm
          isOpen={newRecordOpen}
          onClose={() => setNewRecordOpen(false)}
          isMc={isMc}
          recordForm={recordForm}
          setRecordForm={setRecordForm}
          recordDefaults={recordDefaults}
          resetRecordForm={resetRecordForm}
          formErrors={formErrors}
          setFormErrors={setFormErrors}
          formErrorMessage={formErrorMessage}
          handleFieldChange={handleFieldChange}
          handleSaveRecord={(cb) => handleSaveRecord(cb)}
          previewCtrlNumbers={previewCtrlNumbers}
          isSaving={isSaving}
        />
      )}

      {isTableExpanded && (
        <ExpandedTableModal
          displayRecords={displayRecords}
          activeSection={activeSection}
          setIsTableExpanded={setIsTableExpanded}
          handleOpenEdit={handleOpenEdit}
          authToken={authToken}
        />
      )}

      <ExportSignatoriesModal
        isOpen={isSignatoriesModalOpen}
        onClose={() => setIsSignatoriesModalOpen(false)}
        onSubmit={(signatories) => {
          setIsSignatoriesModalOpen(false);
          handleExportPdf(displayRecords, activeSection, filterMonth, filterYear, signatories);
        }}
      />

      <EditModal
        isMc={isMc}
        isViewer={isViewer}
        editModal={editModal}
        setEditModal={setEditModal}
        editForm={editForm}
        setEditForm={setEditForm}
        editBaseline={editBaseline}
        setEditBaseline={setEditBaseline}
        editFormErrors={editFormErrors}
        setEditFormErrors={setEditFormErrors}
        editFormErrorMessage={editFormErrorMessage}
        setEditFormErrorMessage={setEditFormErrorMessage}
        handleEditFieldChange={handleEditFieldChange}
        handleUpdateRecord={handleUpdateRecord}
        handleDeleteRecord={handleDeleteRecord}
        handleRemoveFile={handleRemoveFile}
        isSaving={isSaving}
        authToken={authToken}
      />

      <ToastContainer toasts={toasts} dismissToast={dismissToast} />
    </div>
  );
}

export default App;
