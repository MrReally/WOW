# Replacement candidate handoff 31 Dec

Baseline: 276c1fbff17b1c07c2a93ff82efd449e0681c11f (unreleased allocation candidate).
Scope: existing open repair only; one planning-owned serialized model, exactly one booking, no reserve/kit/installed/external/ambiguous units. No operation for a healthy old serial; open repair first. No live EJE data was changed by this isolate.

Verified:
- Guarded disposable PostgreSQL 127.0.0.1:55479/sever_test with matching PGDATA, network mocked, migrations run; 14/14 tests (13 planner, 1 real route and transaction). Actual transaction checks one 002→006, open repair retained and old project association cleared, journal explicit departure (no fictitious stock return), new issue document, immutable historical old marks, model/quantity/invoice unchanged, other marks unchanged, scope denial, retry/CAS conflict, injected rollback and stale old return blocked. Final PostgreSQL test file and stale guard timestamps before test start; server stopped. No production connection.
- UI React isolated DOM fixture: 16/16 (12 picker, 4 replacement component; viewport hints 390 and 1440, exact request only with confirmation, cancellation and permission denial).
- The same page renders in legacy mobile and Backoffice V2 (including event stage); authored Playwright synthetic route spec verifies both real entry URLs. No actual browser execution because independent isolation gate was not verified. No claim of physical browser/mobile acceptance.
- API and web TypeScript passed.
- Follow-up guarded PostgreSQL run 16/16 (replacement extended real route/transaction + planner 13 + unrelated existing document revision and draft tests). Retired original issue document IDs now recorded immutably, including matching drafts. Actual same-project repaired serial reissue with a NEW issue document: historical reverse/revise and in-lock stale document guard rejected, original history intact, fresh issue reversal succeeded. Before-swap reversing the currently repairing issued serial fails. Availability projection ran after commit and retried on same request: injected stale conflict resolved both times; injected transaction failure left projection unchanged. Server stopped.

Release blockers:
1. Actual guarded browser route run at both viewports, including picker, portal layout, and all READ/POST routes mocked; make sure no external traffic. Do not bypass isolation gate.
2. Add exact EJE-style prep rollback PG regression, repeated swaps beyond tested same-project reissue, concurrent competitor and stage/close-repair interleave. Stale historical issue reversal/revision after reissue was independently tested, including newly issued document reversal.
3. Check all downstream operation report/history consumers for new replacement_detached action and event table; normal availability/problem projection refresh and document-ID-aware stale reversal were tested. No stock quantity/finance mutation.
4. Full API/web checks and controlled staged release only with independently confirmed protected backup/snapshot and rollback. No production release in this session.
5. Keep isolated PGDATA files separate from source patch; do not commit them.

Operator interaction: contextual “Replace device” only appears on assigned in-repair serial with active physical project linkage. Operator selects free same-model serial, reason from existing repair (editable), and explicitly confirms actual steps. It preserves stage and other serials. UI never claims steps by copying old marks. No extra controls visible in ordinary projects.

1 Jan: added same real PG route and transactional regression parameterized for delivery and EJE-style rollback to prep, preserving actual issue and repair history; guarded disposable loopback test cluster 55479 confirmed 15/15 (2 PG and 13 planner). The cluster was stopped. No production connection.

1 Jan: concurrent duplicate requests replayed idempotently; two overlapping projects raced for the same replacement serial, exactly one committed and other retained original open repair and booking. Guarded synthetic PG and planner 16/16 passed, cluster stopped. Real browser synthetic 390/1440 passed in CI run 53153745004. No production connection.

1 Jan: extended guarded PG race assertions to concurrent stage transition and repair close; no partial replacement on stale failure, and successful detach remains correctly associated with the replacement. 16/16 passed again on disposable cluster; stopped. No production connection.
