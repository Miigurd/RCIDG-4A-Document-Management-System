import { useEffect, useRef, useState } from 'react';
import { parseSections } from '../constants';
import { makeApiFetch } from '../utils';
import './DmsAssistant.css';

const suggestions = ['How many records arrived today?', 'List pending records', 'Show overdue documents', 'How do I find a record?'];

function ChatIcon() {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z"/>
    <path d="M8 9h8M8 13h5"/>
  </svg>;
}

function Source({ reference, token }) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(false);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function toggle() {
    if (details) return setDetails(null);
    setLoading(true);
    const request = new AbortController();
    controller.current = request;
    try {
      const row = await makeApiFetch(token)('/records/' + reference.id, { signal: request.signal });
      setDetails({ section: row.section, control: row.sectionCtrlNo, subject: row.subjectText,
        received: row.dateReceived, status: row.status });
    } catch {
      if (!request.signal.aborted) setDetails({ error: true });
    } finally {
      setLoading(false);
    }
  }
  return <div className="dmsa-source">
    <button type="button" disabled={loading} aria-expanded={!!details} onClick={toggle}>
      <span>{reference.control}<small>{reference.section} · {reference.status}</small></span>
      <span aria-hidden="true">{loading ? '…' : details ? '−' : '+'}</span>
    </button>
    {details && (details.error ? <p>Record unavailable. Try a new search.</p> :
      <div className="dmsa-details">
        <strong>{details.subject || 'No subject text'}</strong>
        <small>{details.control} · {details.section}</small>
        <small>Received {details.received} · {details.status}</small>
      </div>)}
  </div>;
}

export default function DmsAssistant({ authToken, user }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [entries, setEntries] = useState([]);
  const [busy, setBusy] = useState(false);
  const turn = useRef();
  const request = useRef();
  const launcher = useRef();
  const input = useRef();
  const log = useRef();
  const seq = useRef(0);
  const scope = user.role === 'SECTION' ? parseSections(user.section).join(', ') : 'All sections';
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    const list = log.current;
    if (!open || !list || !entries.length) return;
    // Keep the answer and count above a long list of references in view.
    const latest = list.lastElementChild;
    list.scrollTop = busy ? list.scrollHeight :
      list.scrollTop + latest.getBoundingClientRect().top - list.getBoundingClientRect().top - 12;
  }, [entries, busy, open]);

  function clear() {
    request.current?.abort();
    request.current = null;
    turn.current = undefined;
    setBusy(false);
    setDraft('');
    setEntries([]);
    input.current?.focus();
  }
  function close() {
    setOpen(false);
    launcher.current?.focus();
  }
  async function ask(text) {
    const question = text.trim();
    if (!question || request.current) return;
    const pending = new AbortController();
    request.current = pending;
    const id = ++seq.current;
    setBusy(true);
    setDraft('');
    setEntries(prev => [...prev.slice(-19), {id, question}]);
    input.current?.focus();
    try {
      const reply = await makeApiFetch(authToken)('/assistant/ask', {
        method: 'POST', signal: pending.signal,
        body: JSON.stringify({ question, turn: turn.current }),
      });
      if (pending.signal.aborted) return;
      turn.current = reply.turn;
      setEntries(prev => prev.map(item => item.id === id ? {...item, reply} : item));
    } catch (error) {
      if (pending.signal.aborted) return;
      turn.current = undefined;
      setEntries(prev => prev.map(item => item.id === id ? {...item, error: error.message} : item));
    } finally {
      if (request.current === pending) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <aside className="dmsa" aria-label="DMS Assistant">
    <button className="dmsa-launch" ref={launcher} type="button" aria-expanded={open}
      aria-controls="dmsa-panel" onClick={() => open ? close() : setOpen(true)}>
      <ChatIcon/> DMS Assistant
    </button>
    {open && <section id="dmsa-panel" className="dmsa-panel" role="dialog" aria-label="Ask about records"
      onKeyDown={event => { if (event.key === 'Escape') close(); }}>
      <header>
        <ChatIcon/>
        <div><strong>DMS Assistant</strong><small>Read only · {scope}</small></div>
        <button type="button" onClick={clear}>Clear</button>
        <button type="button" aria-label="Minimize assistant" onClick={close}>−</button>
      </header>
      <div className="dmsa-log" role="log" aria-live="polite" ref={log}>
        {!entries.length && <div className="dmsa-start">
          <h2>Find a record or check a count</h2>
          <p>Ask in English, Filipino or Taglish. Paste an MC or section control number for a specific record.</p>
          {suggestions.map(q => <button type="button" key={q} onClick={() => ask(q)}>{q}<span aria-hidden="true">→</span></button>)}
        </div>}
        {entries.map(({id, question, reply, error}) => <div key={id}>
          <p className="dmsa-question">{question}</p>
          {error && <p role="alert">{error}</p>}
          {reply && <div className="dmsa-response">
            <p>{reply.message}</p>
            {reply.references?.length > 0 && <>
              <small>Open a record{reply.total > reply.references.length && ' · First ' + reply.references.length + ' of ' + reply.total}</small>
              {reply.references.map(ref => <Source key={ref.id} reference={ref} token={authToken}/>)}
            </>}
          </div>}
        </div>)}
        {busy && <p role="status">Checking your records…</p>}
      </div>
      <footer>
        <form onSubmit={e => { e.preventDefault(); ask(draft); }}>
          <input ref={input} aria-label="Ask DMS" placeholder="Ask about your records…" maxLength={300}
            autoComplete="off" value={draft} onChange={e => setDraft(e.target.value)}/>
          <button type="submit" disabled={busy || !draft.trim()}>Ask</button>
        </form>
        <small>Searches all accessible records, regardless of table filters.</small>
      </footer>
    </section>}
  </aside>;
}
