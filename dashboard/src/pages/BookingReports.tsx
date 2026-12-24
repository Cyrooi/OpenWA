import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Mail, RefreshCw } from 'lucide-react';
import { bookingExtractorApi, type BookingExtractorRow } from '../services/api';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../hooks/useToast';
import './BookingReports.css';

function todayIso(): string {
  return new Date().toLocaleDateString('en-CA');
}

export function BookingReports() {
  const [date, setDate] = useState(todayIso);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'attended'>('all');
  const [search, setSearch] = useState('');
  const [sending, setSending] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const toast = useToast();

  const statusQuery = useQuery({
    queryKey: ['booking-extractor-status'],
    queryFn: bookingExtractorApi.getStatus,
    refetchInterval: 30_000,
  });

  const rowsQuery = useQuery({
    queryKey: ['booking-extractor-rows', date],
    queryFn: () => bookingExtractorApi.getRows(date),
    refetchInterval: 30_000,
  });

  const allRows: BookingExtractorRow[] = rowsQuery.data?.rows ?? [];
  const pendingCount = allRows.filter(r => r.status === 'Pending').length;
  const attendedCount = allRows.length - pendingCount;

  const filtered = allRows.filter(r => {
    if (statusFilter === 'pending' && r.status !== 'Pending') return false;
    if (statusFilter === 'attended' && r.status === 'Pending') return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        r.groupName.toLowerCase().includes(q) ||
        r.querySentBy.toLowerCase().includes(q) ||
        r.route.toLowerCase().includes(q) ||
        r.clientContact.toLowerCase().includes(q) ||
        r.queryDetails.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const blob = await bookingExtractorApi.downloadReport(date);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Roundtrip-Booking-Report-${date}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Excel report downloaded');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await bookingExtractorApi.sendReport(date);
      toast.success(`Emailed ${res.rows} rows for ${res.dateIso}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Email send failed');
    } finally {
      setSending(false);
    }
  };

  const st = statusQuery.data;

  return (
    <div className="booking-reports-page">
      <PageHeader
        title="Booking Reports"
        subtitle="Extracted WhatsApp booking queries, attendance tracking, and daily Excel reports"
      />

      <div className="booking-summary-grid">
        <div className="booking-summary-card">
          <span className="booking-summary-label">Queries ({date})</span>
          <span className="booking-summary-value">{allRows.length}</span>
          <span className="booking-summary-sub">
            {st ? (st.enabled ? 'Extractor active' : 'Extractor disabled') : 'Loading...'}
          </span>
        </div>
        <div className="booking-summary-card">
          <span className="booking-summary-label">Pending</span>
          <span className="booking-summary-value">{pendingCount}</span>
          <span className="booking-summary-sub">Awaiting reply</span>
        </div>
        <div className="booking-summary-card">
          <span className="booking-summary-label">Attended</span>
          <span className="booking-summary-value">{attendedCount}</span>
          <span className="booking-summary-sub">OK / Spoken / Fare / Ticket</span>
        </div>
        <div className="booking-summary-card">
          <span className="booking-summary-label">Daily Schedule</span>
          <span className="booking-summary-value">{st?.reportTime || '22:00'}</span>
          <span className="booking-summary-sub">
            {st?.timeZone || 'Asia/Kolkata'} · {st?.excludedChats?.length ?? 0} excluded
          </span>
        </div>
      </div>

      <div className="booking-toolbar">
        <div className="booking-toolbar-group">
          <input
            type="date"
            className="booking-input"
            value={date}
            onChange={e => setDate(e.target.value)}
            aria-label="Report date"
          />
          <select
            className="booking-input"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as 'all' | 'pending' | 'attended')}
            aria-label="Filter by status"
          >
            <option value="all">All ({allRows.length})</option>
            <option value="pending">Pending ({pendingCount})</option>
            <option value="attended">Attended ({attendedCount})</option>
          </select>
          <input
            type="search"
            className="booking-input"
            placeholder="Search group, route, contact..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <div className="booking-toolbar-group">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void rowsQuery.refetch()}
            disabled={rowsQuery.isFetching}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleDownload} disabled={downloading}>
            <Download size={15} />
            {downloading ? 'Downloading...' : 'Download Excel'}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSend} disabled={sending}>
            <Mail size={15} />
            {sending ? 'Sending...' : 'Send Email Now'}
          </button>
        </div>
      </div>

      <div className="booking-table-wrap">
        {filtered.length === 0 ? (
          <div className="booking-empty">No booking queries found for {date}.</div>
        ) : (
          <table className="booking-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Group</th>
                <th>Sent By</th>
                <th>Route</th>
                <th>Travel Date</th>
                <th>Pax</th>
                <th>Group Query</th>
                <th>Team</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Attended By</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(r => (
                <tr key={r.id}>
                  <td>{new Date(r.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{r.groupName || r.chatId}</td>
                  <td>{r.querySentBy}</td>
                  <td>{r.route || '—'}</td>
                  <td>
                    {r.travelDate || '—'}
                    {r.returnDate ? ` → ${r.returnDate}` : ''}
                  </td>
                  <td>{r.pax ?? '—'}</td>
                  <td>{r.pax !== null && r.pax > 10 ? 'Yes' : 'No'}</td>
                  <td>{r.teamTag || '—'}</td>
                  <td>{r.clientContact || '—'}</td>
                  <td>
                    <span className={`booking-status-badge ${r.status === 'Pending' ? 'pending' : 'attended'}`}>
                      {r.status}
                    </span>
                  </td>
                  <td>{r.attendedBy || '—'}</td>
                  <td className="booking-details-cell">{r.queryDetails || r.ocrText || r.attachment || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
