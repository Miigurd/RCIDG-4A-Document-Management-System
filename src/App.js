import AccountCredentials from './components/AccountCredentials';
import { useState, useMemo, useEffect, useRef } from 'react';
import './App.css';

import { SECTION_LABELS, MC_NAV_ITEMS, VIEWER_NAV_ITEMS, DEFAULT_FROM, RECEIVED_BY, parseSections } from './constants';
import { useToast } from './hooks/useToast';
import { useAuth } from './hooks/useAuth';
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

function App() {
  const [view, setView] = useState(() => {
    // Restore session: if a non-expired token is already in localStorage, skip login screen
    try {
      const token = localStorage.getItem('dms_auth_token');
      if (!token) return 'login';
      const payload = JSON.parse(atob(token.split('.')[1]));
      if (payload.exp && payload.exp * 1000 < Date.now()) return 'login';
      return 'dashboard';
    } catch {
      return 'login';
    }
  });
  const [activeSection, setActiveSection] = useState(() => {
    try {
      const raw = localStorage.getItem('dms_auth_user');
      if (!raw) return 'MC Master List';
      const user = JSON.parse(raw);
      if (user.role === 'SECTION' && user.section) {
        const sections = parseSections(user.section);
        return SECTION_LABELS[sections[0]] || 'MC Master List';
      }
      return 'MC Master List';
    } catch {
      return 'MC Master List';
    }
  });
  const [isTableExpanded, setIsTableExpanded] = useState(false);
  const [isSignatoriesModalOpen, setIsSignatoriesModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const sessionRestoredRef = useRef(false);

  // ── Hooks ──────────────────────────────────────────────────────────────────
  const { toasts, showToast, dismissToast } = useToast();

  const {
    authToken,
    username, setUsername,
    loginPassword, setLoginPassword, totpCode, setTotpCode,
    apiError,
    isLoading,
    currentUser,
    isMc,
    login,
    logout,
  } = useAuth();

  const isViewer = currentUser?.role === 'VIEWER';

  const {
    records,
    isSaving,
    isLoadingRecords,
    recordForm, setRecordForm,
    formErrors, setFormErrors,
    formErrorMessage,
    editModal, setEditModal,
    editForm,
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
  } = useRecords({ authToken, currentUser, isMc, showToast });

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

  // Apply form defaults once when a SECTION user session is restored from localStorage
  useEffect(() => {
    if (sessionRestoredRef.current) return;
    sessionRestoredRef.current = true;
    if (!currentUser || currentUser.role !== 'SECTION' || !currentUser.section) return;
    const sections = parseSections(currentUser.section);
    const sec = sections[0];
    if (!sec) return;
    setRecordForm((prev) => ({
      ...prev,
      section: sec,
      fromValue: DEFAULT_FROM[sec] || prev.fromValue,
      concernedUnits: DEFAULT_FROM[sec] || prev.concernedUnits,
      receivedBy: RECEIVED_BY[sec]?.[0] || '',
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  // ── Auth handlers ──────────────────────────────────────────────────────────
  const handleLogin = () =>
    login((token, user, sectionDefaults) => {
      setView('dashboard');
      if (sectionDefaults?.activeSection) {
        setActiveSection(sectionDefaults.activeSection);
        setRecordForm((prev) => ({
          ...prev,
          section: sectionDefaults.section,
          fromValue: sectionDefaults.fromValue,
          concernedUnits: sectionDefaults.concernedUnits,
          receivedBy: sectionDefaults.receivedBy,
        }));
      }
    });

  const handleLogout = () => {
    logout();
    setView('login');
    setActiveSection('MC Master List');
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
          username={username}
          setUsername={setUsername}
          loginPassword={loginPassword}
          setLoginPassword={setLoginPassword}
          totpCode={totpCode}
          setTotpCode={setTotpCode}
          handleLogin={handleLogin}
          isLoading={isLoading}
          apiError={apiError}
        />
      ) : (
        <section className="dashboard" aria-label="Dashboard">
          <Sidebar
            navItems={navItems}
            activeSection={activeSection}
            setActiveSection={setActiveSection}
            isMc={isMc}
            currentUser={currentUser}
            handleLogout={handleLogout}
          />

          <main className="content">
            <details className="account-settings"><summary>My account</summary>
              <AccountCredentials token={authToken} onChanged={handleLogout} />
            </details>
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
              onOpenSignatoriesModal={() => setIsSignatoriesModalOpen(true)}
              handleExportCsv={handleExportCsv}
              handleExportExcel={handleExportExcel}
              refreshRecords={refreshRecords}
              isLoadingRecords={isLoadingRecords}
              onNewRecord={() => setDrawerOpen(true)}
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

                  <RecordForm
                    isOpen={drawerOpen}
                    onClose={() => setDrawerOpen(false)}
                    isMc={isMc}
                    recordForm={recordForm}
                    setRecordForm={setRecordForm}
                    formErrors={formErrors}
                    setFormErrors={setFormErrors}
                    formErrorMessage={formErrorMessage}
                    handleFieldChange={handleFieldChange}
                    handleSaveRecord={(cb) => handleSaveRecord(cb)}
                    previewCtrlNumbers={previewCtrlNumbers}
                    isSaving={isSaving}
                  />
                </>
              )}
            </div>
          </main>
        </section>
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
