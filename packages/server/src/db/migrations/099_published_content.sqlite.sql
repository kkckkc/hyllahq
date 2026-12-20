-- Relations, category placements and scoped content published to another workspace (#407).

-- Which trees, channels and catalogs of the publisher are received into which here, as JSON.
ALTER TABLE workspace_publication ADD COLUMN mappings TEXT NOT NULL DEFAULT '{}';

-- What a version has content for, with the categories its records are placed in, as JSON.
ALTER TABLE workspace_publication_version ADD COLUMN offer TEXT;

-- The relations and placements made from what is published, as JSON.
ALTER TABLE received_record ADD COLUMN relations TEXT;
ALTER TABLE received_record ADD COLUMN placements TEXT;
