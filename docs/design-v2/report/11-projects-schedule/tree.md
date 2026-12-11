# 11-projects-schedule

- shell and sidebar with Projects expanded;
- schedule toolbar with status filters, date window/navigation, search and project actions;
- left project labels with venue, right timeline grid with weekday/date columns;
- project bars use status colours and preserve long names with ellipsis;
- empty, loading and API-error states remain in the schedule block.

Demo result: 1440×900 `mismatchPct=3.60`, `pass=false`. The current implementation keeps the owner decision to omit duplicated horizontal project tabs. Fixture coverage is incomplete for the reference week, so missing weekday/project texts are recorded rather than hidden.
