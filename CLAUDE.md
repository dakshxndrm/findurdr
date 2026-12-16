# FindUrDr Project Guidelines

1. Follow `DATA_PLAN.md` ground rules (no scraping of Practo/Justdial/Lybrate/1mg/Apollo247; respect `robots.txt` and 2s rate limits; never fabricate doctor facts or quotes).
2. **Always update `PROGRESS_LOG.md`** at the end of every response with accurate counts of completed (`[x]`) vs. remaining (`[ ]`) tasks.
3. Run `.\collector\.venv\Scripts\python.exe -m pytest collector\tests`, `.\collector\.venv\Scripts\pyright.exe`, `npm test`, `npm run lint`, and `npm run build` after code changes.
