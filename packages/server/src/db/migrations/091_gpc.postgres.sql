-- GS1 GPC classification (#300): a GPC release is a category tree of source 'gpc'.

ALTER TABLE category_tree DROP CONSTRAINT category_tree_source_check;
ALTER TABLE category_tree ADD CONSTRAINT category_tree_source_check
  CHECK (source IN ('google', 'amazon', 'etim', 'gpc'));
