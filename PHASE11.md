# Phase 1.1 · Local DMS pilot

The rules-only assistant ran in a production React build served by the local DMS in test mode. All accounts and records used temporary storage. AI remained disabled throughout.

## What the browser showed

The ADM dashboard displayed 1,429 records out of 10,000. The pending shortcut returned 477 matches with ten record links. Initially the panel scrolled straight to the final link, hiding the answer. After rebuilding, the latest question, total and first links stayed visible even after a previous long answer.

Entering an ADM control number prompted for a field. Answering “Subject” returned “Training schedule”. Expanding the source showed the same subject, ADM control number, received date and pending status as the dashboard. An INVES control returned only a generic no-match message. Today's count was zero, consistent with the fixture. Clear, minimize, reopen and confirmed logout worked.

## Compatibility and permissions

- PostgreSQL 17.12 exposed mixed-case identifier errors during record creation. The counter and history queries now use the columns created by the DMS and preserve the API field names. Both global and per-record audit reads were checked after creating a record through the API.
- Concurrent SQLite audit writes initially failed with SQLITE_BUSY. SQLite security transactions now queue within the server process. Each still has its own connection and transaction. PostgreSQL continues to use its connection pool.
- The pilot compares totals and up to ten source references per reply with generated data. It uses MC, two viewers, an INVES user and an ADM/OPN user. It also checks a denied direct record read, hidden assistant results, an allowed multi-section read, a rejected follow-up from another account, a valid follow-up, a refused delete and 100 assistant audit events.

## Workload

The office-size assumption was 10,000 synthetic records split across seven sections, three statuses and dates from January through November 2026. One record went through the DMS creation flow and the rest were bulk inserted. No attachments were used.

After one warm-up per account, the pilot sent 20 sequential office-wide requests, 20 sequential section requests and ten batches of five simultaneous requests. Questions covered totals, pending, overdue, completed records received in November and subject matching. Times include local authenticated HTTP, parsing the response and server auditing. They exclude browser rendering and office network latency.

## Results on 16 December 2026

Both final runs passed all pilot assertions, including the 100 expected audit events per database. The databases ran consecutively on the same machine after the automated suites finished. All times are milliseconds.

| Database | Scope | Requests | Median | 95th percentile | Maximum |
|---|---|---:|---:|---:|---:|
| PostgreSQL 17.12 | Office | 20 | 108 | 128 | 128 |
| PostgreSQL 17.12 | One section | 20 | 20 | 24 | 25 |
| PostgreSQL 17.12 | Five users | 50 | 342 | 371 | 422 |
| SQLite | Office | 20 | 221 | 393 | 458 |
| SQLite | One section | 20 | 40 | 48 | 67 |
| SQLite | Five users | 50 | 661 | 790 | 799 |

Peak Node process memory was 217 MiB with PostgreSQL and 311 MiB with SQLite. This includes the test client and server in one process and excludes the browser and separate PostgreSQL processes. Five-user PostgreSQL p95 ranged from 337 to 378 ms across three runs. A busier SQLite run after the fix reached 1,075 ms p95.

The production build succeeded. All 92 frontend and 148 server tests passed on completed verification runs. Overlapping runs had an account activation failure and a stalled test listener, so the final server suite ran separately.

PostgreSQL is the better choice for this shared workload. These short local tests do not establish sustained capacity, larger database performance, compatibility with older imported schemas, or browser rendering latency. Before a wider rollout, repeat with the target office network, typical background activity and peak user count.

## Reproduction on Windows

With project and server dependencies installed, run from the repository root. Supply a PostgreSQL bin directory containing initdb and pg_ctl for a fresh local cluster. Omit the directory for SQLite.

~~~powershell
node scripts/pilot-assistant.cjs
node scripts/pilot-assistant.cjs "C:\Program Files\PostgreSQL\17\bin"
~~~

For visual checks run `npm run build` first and append `--visual` to the pilot command. Use the printed localhost address and temporary ADM login. Enter `stop` in the terminal after signing out. The visual session also stops automatically after 20 minutes. Temporary database files remain under the system temp directory. The pilot never needs an existing database or office credentials.
