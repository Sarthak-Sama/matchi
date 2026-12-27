-- What a crawl needs to judge itself once every page is read, even after the worker died halfway.
-- 0055 to 0058 belong to other tasks.
ALTER TABLE public.source_pages
  -- Rows the checks dropped, and free rooms the page counts but does not show.
  ADD COLUMN IF NOT EXISTS rows_failed int,
  -- The page shows every room of its home, so a stored room it leaves out is gone.
  ADD COLUMN IF NOT EXISTS shows_all boolean;
