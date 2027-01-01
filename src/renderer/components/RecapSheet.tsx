import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { parseAnswer } from '@shared/companion/answer';
import type { Recap, RecapFile, RecapTests } from '@shared/recap/types';
import { t } from '../i18n/en';
import { tr } from '../i18n/recap';
import { useApp } from '../store';
import { clockTime } from '../connectors-view';
import { copyText } from '../clipboard';
import { openAskFor } from '../companion/actions';
import { relIn } from '../folder-rel';
import { resumeConversation } from '../history';
import { SheetFrame } from '../git/SheetFrame';
import { recapAsk } from '../recap-ask';
import { askDraft, fileRows, recapRanges, recapRows, recapTotals, testsView, type FileRow, type RangeId, type RecapRow, type RowState } from '../recap-view';
import { formatDuration } from '../work-view';
import { AnswerBody } from './companion/AnswerView';
import { Avatar } from './Avatar';
import { FileIcon } from './FileIcon';
import { Icon } from './Icon';
import { Segmented } from './Segmented';
import '../recap.css';

// Recap: what this window's sessions did since a moment, one request at a time. The requests on the left, the latest
// news first; on the right what the chosen one came to. It is read when it opens, when the range changes and when asked
// again: nothing moves by itself while it is being read. What was read stays, dimmed, until the next is there; that there
// was nothing is never said before knowing.

type Load = { phase: 'reading' } | { phase: 'read' } | { phase: 'failed' };

const close = () => useApp.getState().setRecapOpen(false);

/** A button about to go away leaves the keyboard to the sheet, which hands it to the list once there is one. */
const keepKeys = (button: HTMLElement) => button.closest<HTMLElement>('[role="dialog"]')?.focus();

/** The files shown before "Show N More". */
const FILES_SHOWN = 8;

const STATE_CLASS: Record<RowState, string> = { working: 'is-working', waiting: 'is-waiting', interrupted: 'is-dim', error: 'is-error', done: '' };

function State({ state }: { state: RowState }) {
  return state === 'done' ? null : <span className={`rcp-state ${STATE_CLASS[state]}`}>{tr.state[state]}</span>;
}

function TestsMark({ tests, short }: { tests: RecapTests; short?: boolean }) {
  const v = testsView(tests);
  return (
    <span className={`rcp-tests is-${v.tone}`} data-tip={v.tone === 'dim' ? tr.notShownTip : undefined}>
      {v.tone === 'dim' ? <i aria-hidden="true">?</i> : <Icon name={v.tone === 'ok' ? 'check' : 'x'} size={10} stroke={2.6} />}
      {short ? tr.tests : v.text}
    </span>
  );
}

function Row({ row, on, now, onPick }: { row: RecapRow; on: boolean; now: number; onPick: () => void }) {
  const { request: r } = row;
  return (
    <button type="button" role="option" aria-selected={on} tabIndex={on ? 0 : -1} data-key={row.key} className={`rcp-row${on ? ' is-on' : ''}`} onClick={onPick}>
      <span className="rcp-row-top">
        <Avatar title={row.title} color={row.terminal?.color ?? 'var(--text-3)'} size={18} dim={!row.terminal} />
        <span className="rcp-row-name">{row.title}</span>
        <State state={row.state} />
        <time className="rcp-time mono">{clockTime(r.end, now)}</time>
      </span>
      {/* A conversation with no name of its own goes by its first request: said once. */}
      {r.prompt !== row.title && <span className="rcp-row-ask">{r.prompt}</span>}
      {(r.files.length > 0 || r.commits.length > 0 || r.tests || r.left.length > 0) && (
        <span className="rcp-chips">
          {r.files.length > 0 && <span>{tr.chips.files(r.files.length)}</span>}
          {r.commits.length > 0 && <span>{tr.chips.commits(r.commits.length)}</span>}
          {r.tests && <TestsMark tests={r.tests} short />}
          {r.left.length > 0 && <span className="is-left">{tr.chips.left(r.left.length)}</span>}
        </span>
      )}
    </button>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="rcp-sec" aria-label={title}>
      <h4>{title}{count !== undefined && count > 1 && <span>{count}</span>}</h4>
      {children}
    </section>
  );
}

function File({ row }: { row: FileRow }) {
  const { file: f, name, dir, open } = row;
  const said = f.unsure ? { text: tr.unsure, tip: tr.unsureTip } : f.by ? { text: f.by === 'commit' ? tr.byCommit : tr.byCommand, tip: f.by === 'commit' ? tr.byCommitTip : tr.byCommandTip } : null;
  const body = (
    <>
      <FileIcon name={name} size={14} />
      <span className="rcp-file-name">{name}</span>
      <span className="rcp-file-dir mono">{dir}</span>
      {said && <span className="rcp-said" data-tip={said.tip}>{said.text}</span>}
      {f.added !== null || f.removed !== null
        ? <span className="rcp-delta mono"><b className="is-add">+{f.added ?? 0}</b> <b className="is-del">−{f.removed ?? 0}</b></span>
        : <span className="rcp-delta mono" data-tip={tr.noCount}>·</span>}
    </>
  );
  if (!open) return <li className="rcp-file is-out" data-tip={tr.outside}>{body}</li>;
  return (
    <li>
      <button type="button" className="rcp-file" title={open.rel} onClick={() => { close(); useApp.getState().openFile(open.path, open.rel, null, open.mode, { preview: true }); }}>{body}</button>
    </li>
  );
}

function Files({ files }: { files: readonly RecapFile[] }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button goes away with the click: the keyboard goes on from the first file it brought.
  useLayoutEffect(() => { if (all) list.current?.querySelectorAll('li')[FILES_SHOWN]?.querySelector('button')?.focus({ preventScroll: true }); }, [all]);
  const project = useApp((s) => s.project);
  const folders = useApp((s) => s.folders);
  const repos = useApp((s) => s.repos);
  const rows = useMemo(() => fileRows(files, (path) => (project ? relIn(project, folders, path) : null), repos), [files, project, folders, repos]);
  const more = rows.length - FILES_SHOWN;
  return (
    <>
      <ul ref={list} className="rcp-files">{(all || more <= 1 ? rows : rows.slice(0, FILES_SHOWN)).map((r) => <File key={r.file.path} row={r} />)}</ul>
      {!all && more > 1 && <button type="button" className="rcp-more" onClick={() => setAll(true)}>{tr.more(more)}</button>}
    </>
  );
}

function Detail({ row, now }: { row: RecapRow; now: number }) {
  const { request: r, session, terminal } = row;
  const reply = useMemo(() => (r.reply ? parseAnswer(r.reply) : []), [r.reply]);
  const go = () => { close(); if (terminal) useApp.getState().select(terminal.id); else void resumeConversation(session.sessionId, session.account); };
  const ask = () => {
    const st = useApp.getState();
    st.setAskDraft(session.sessionId, askDraft(r.prompt, st.askDrafts[session.sessionId]));
    close();
    openAskFor(terminal!.id);
  };
  const tests = r.tests && testsView(r.tests);
  return (
    <div className="rcp-detail">
      <header className="rcp-dhead">
        <Avatar title={row.title} color={terminal?.color ?? 'var(--text-3)'} size={22} dim={!terminal} />
        <h3 title={row.title}>{row.title}</h3>
        <State state={row.state} />
        <span className="grow" />
        {terminal && <button type="button" className="rcp-btn" data-tip={tr.askTip} onClick={ask}><Icon name="ask" size={13} stroke={1.8} />{tr.ask}</button>}
        <button type="button" className="rcp-btn is-main" data-kbd="↵" onClick={go}><Icon name={terminal ? 'terminal' : 'resume'} size={13} stroke={1.8} />{terminal ? tr.goTo : tr.resume}</button>
      </header>
      <p className="rcp-when">{tr.asked(clockTime(r.at, now))}{r.end - r.at >= 60_000 && ` · ${tr.took(formatDuration(r.end - r.at))}`}</p>
      <p className="rcp-prompt">{r.prompt}</p>
      {r.left.length > 0 && (
        <Section title={tr.left} count={r.left.length}><ul className="rcp-left">{r.left.map((x, i) => <li key={i}>{x}</li>)}</ul></Section>
      )}
      <Section title={tr.files} count={r.files.length}>{r.files.length > 0 ? <Files key={row.key} files={r.files} /> : <p className="rcp-none">{tr.noFiles}</p>}</Section>
      {r.commits.length > 0 && (
        <Section title={tr.commits} count={r.commits.length}>
          <ul className="rcp-commits">
            {r.commits.map((c) => (
              <li key={c.hash}>
                <button type="button" className="rcp-hash mono" aria-label={tr.copyHash(c.hash.slice(0, 7))} data-tip={tr.copyHash(c.hash.slice(0, 7))}
                  onClick={() => void copyText(c.hash).then((ok) => { if (ok) useApp.getState().showToast(tr.copied, undefined, 'info'); })}>{c.hash.slice(0, 7)}</button>
                <span title={c.subject}>{c.subject}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={tr.tests}>
        {r.tests && tests ? (
          <div className="rcp-run">
            <TestsMark tests={r.tests} />
            {tests.counts && <span>{tests.counts}</span>}
            <code title={r.tests.command}>{r.tests.command}</code>
            {r.tests.stale && <span className="rcp-stale">{tr.stale}</span>}
          </div>
        ) : <p className="rcp-none">{tr.noTests}</p>}
      </Section>
      <Section title={tr.reply}>
        {reply.length > 0
          // A file named in it opens behind the sheet: out of the way.
          ? <div className="ask-ans rcp-reply" onClick={(e) => { if ((e.target as HTMLElement).closest('.ask-fchip')) close(); }}><AnswerBody blocks={reply} cwd={session.cwd} folds={null} /></div>
          : <p className="rcp-none">{tr.noReply}</p>}
      </Section>
    </div>
  );
}

export function RecapSheet() {
  const [now, setNow] = useState(() => Date.now());
  // Opened from a session: on what it did last, since the person looked at it.
  const [on] = useState(recapAsk);
  const [ranges, setRanges] = useState(() => recapRanges(null, now));
  const [range, setRange] = useState<RangeId | null>(null);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [load, setLoad] = useState<Load>({ phase: 'reading' });
  const [picked, setPicked] = useState<string | null>(null);
  const terminals = useApp((s) => s.terminals);
  const list = useRef<HTMLDivElement>(null);
  const newest = useRef(0);

  // The range it opens on: since the person left, when they did.
  useEffect(() => {
    let alive = true;
    void window.atelier.claude.recapAway().catch(() => null).then((away) => {
      if (!alive) return;
      const all = recapRanges(on ? { from: on.since, to: now } : away, now);
      setRanges(all);
      setRange(all[0]!.id);
    });
    return () => { alive = false; };
  }, []);

  const since = ranges.find((r) => r.id === range)?.since ?? null;
  const read = useCallback(() => {
    if (since === null) return;
    const turn = ++newest.current;
    setLoad({ phase: 'reading' });
    window.atelier.claude.recap(since).then((r) => {
      if (turn !== newest.current) return;
      setNow(Date.now());
      setRecap(r);
      setLoad({ phase: 'read' });
    }, () => { if (turn === newest.current) { setRecap(null); setLoad({ phase: 'failed' }); } });
  }, [since]);
  useEffect(() => { read(); return () => { newest.current++; }; }, [read]);

  const rows = useMemo(() => (recap ? recapRows(recap, terminals) : []), [recap, terminals]);
  const row = rows.find((r) => r.key === picked) ?? rows.find((r) => r.terminal && r.terminal.id === on?.terminalId) ?? rows[0] ?? null;
  const totals = useMemo(() => (recap && rows.length > 0 ? recapTotals(recap) : null), [recap, rows.length]);

  // The list takes the keyboard once there is one, unless a control of the sheet has it.
  const filled = rows.length > 0;
  useLayoutEffect(() => {
    const first = filled ? list.current?.querySelector<HTMLElement>('[aria-selected="true"]') : null;
    first?.scrollIntoView({ block: 'nearest' });
    if (document.activeElement?.getAttribute('role') === 'dialog') first?.focus({ preventScroll: true });
  }, [filled]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = rows.findIndex((r) => r === row);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget.closest('.rcp-sheet')?.querySelector('.rcp-btn.is-main') as HTMLElement | null)?.click(); return; }
    if (to === null) return;
    e.preventDefault();
    const next = rows[Math.max(0, Math.min(rows.length - 1, to))]!;
    setPicked(next.key);
    const el = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(next.key)}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest' });
  };

  const reading = load.phase === 'reading';
  const aside = (
    <>
      {range && <Segmented label={tr.range} className="rcp-range" value={range} options={ranges.map((r) => ({ value: r.id, label: r.label, ...(r.tip ? { tip: r.tip } : {}) }))} onChange={setRange} />}
      <span className="rcp-totals" role="status">{reading && !recap ? tr.loading : totals ? tr.totals(totals.sessions, totals.files, totals.commits) : ''}</span>
      <button type="button" className="rcp-ibtn" aria-label={tr.refresh} aria-disabled={reading || undefined} data-tip={tr.refresh} onClick={() => { if (!reading) read(); }}><Icon name="restart" size={13} stroke={2} /></button>
      <button type="button" className="rcp-ibtn" aria-label={tr.close} data-tip={tr.close} data-kbd="Esc" onClick={close}><Icon name="x" size={12} stroke={2} /></button>
    </>
  );
  return (
    <SheetFrame title={t.recap.title} icon="clock" onClose={close} className="rcp-sheet" aside={aside}>
      {load.phase === 'failed' ? (
        <div className="rcp-blank" role="alert"><strong>{tr.failed}</strong><button type="button" className="rcp-btn" onClick={(e) => { keepKeys(e.currentTarget); read(); }}>{tr.tryAgain}</button></div>
      ) : recap && !row && !reading ? (
        <div className="rcp-blank">
          <strong>{tr.empty[range ?? 'today']}</strong>
          <p>{tr.emptyHint}</p>
          {range !== 'yesterday' && <button type="button" className="rcp-btn" onClick={(e) => { keepKeys(e.currentTarget); setRange('yesterday'); }}>{tr.wider}</button>}
        </div>
      ) : row ? (
        <div className={`rcp-body${reading ? ' is-reading' : ''}`} aria-busy={reading}>
          <div ref={list} className="rcp-list" role="listbox" aria-label={tr.list} onKeyDown={onKey}>
            {rows.map((r) => <Row key={r.key} row={r} on={r === row} now={now} onPick={() => setPicked(r.key)} />)}
          </div>
          <Detail key={row.key} row={row} now={now} />
        </div>
      ) : (
        <div className="rcp-body" aria-busy="true">
          <div className="rcp-list" aria-hidden="true">{[0, 1, 2, 3].map((i) => <i key={i} className="rcp-skel is-row" />)}</div>
          <div className="rcp-detail" aria-hidden="true">{[180, 420, 260].map((w) => <i key={w} className="rcp-skel" style={{ width: w }} />)}</div>
        </div>
      )}
      <footer className="rcp-foot"><Icon name="info" size={12} stroke={2} /><span>{recap?.partial ? tr.partial : tr.foot}</span></footer>
    </SheetFrame>
  );
}
