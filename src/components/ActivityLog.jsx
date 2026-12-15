import { displayTimestamp } from '../utils';
import { getLogSection, getLogSectionCtrlNo, getLogDetails } from '../hooks/useActivityLog';

export default function ActivityLog({
  loadingLogs, filteredActivityLogs,
  activityLogSearch, setActivityLogSearch,
  activityLogActionFilter, setActivityLogActionFilter,
  normalizeAuditAction,
}) {
  return (
    <div className="tables">
      <section className="table">
        <header className="table__header">
          <h3>Activity Log</h3>
        </header>
        <div className="activity-log-table-wrapper">
          <table className="activity-log-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Section</th>
                <th>Ctrl No.</th>
                <th>Action</th>
                <th>Details</th>
                <th>User</th>
              </tr>
            </thead>
            <tbody>
              {filteredActivityLogs.length === 0 ? (
                <tr>
                  <td className="activity-log-table__empty" colSpan={6}>
                    {loadingLogs ? 'Loading activity…' : 'No activity logs found.'}
                  </td>
                </tr>
              ) : (
                filteredActivityLogs.map((log, index) => (
                  <tr key={`${log.id || log.performedAt || index}-${index}`}>
                    <td>{log.performedAt ? displayTimestamp(log.performedAt) : '-'}</td>
                    <td>{getLogSection(log) || '-'}</td>
                    <td>{getLogSectionCtrlNo(log) || '-'}</td>
                    <td>
                      <span className={`activity-log-action-badge activity-log-action-badge--${(normalizeAuditAction(log.action) || 'other').toLowerCase()}`}>
                        {normalizeAuditAction(log.action) || '-'}
                      </span>
                    </td>
                    <td>
                      <span
                        className="activity-log-cell activity-log-cell--details"
                        title={getLogDetails(log)}
                      >
                        {getLogDetails(log)}
                      </span>
                    </td>
                    <td>{log.performedBy || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
