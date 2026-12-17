import { SaxesParser } from 'saxes';
import { checkId, type ParsedTaxonomy, parentsFirst, TaxonomyFileError } from './parsedTaxonomy';

type Node = { id: string; name: string; path: string };

const FIELDS: Record<string, keyof Node> = {
  browseNodeId: 'id',
  browseNodeName: 'name',
  browsePathById: 'path'
};

const CHUNK = 64 * 1024;

/**
 * Reads Amazon's browse tree report (`GET_XML_BROWSE_TREE_DATA`): a `Node` element per browse
 * node, with its id, name and the comma separated ids from the root down to it.
 */
export const parseAmazonTaxonomy = (text: string): ParsedTaxonomy => {
  const nodes = new Map<string, Node>();
  let duplicates = 0;
  const open: string[] = [];
  let node: Node | null = null;
  let content = '';

  const parser = new SaxesParser();
  parser.on('error', error => {
    throw new TaxonomyFileError(`The file is not valid XML: ${error.message}`);
  });
  parser.on('opentag', tag => {
    open.push(tag.name);
    content = '';
    if (tag.name === 'Node') node = { id: '', name: '', path: '' };
  });
  const collect = (value: string) => {
    content += value;
  };
  parser.on('text', collect);
  parser.on('cdata', collect);
  parser.on('closetag', tag => {
    open.pop();
    // Only the node's own elements: refinements hold elements of the same names
    const field = open.at(-1) === 'Node' ? FIELDS[tag.name] : undefined;
    if (node && field) node[field] = content.trim();
    if (node && tag.name === 'Node') {
      const id = checkId(node.id);
      if (node.name === '') throw new TaxonomyFileError(`Browse node ${id} has no name`);
      if (nodes.has(id)) duplicates++;
      else nodes.set(id, node);
      node = null;
    }
    content = '';
  });
  for (let start = 0; start < text.length; start += CHUNK) {
    parser.write(text.slice(start, start + CHUNK));
  }
  parser.close();

  if (nodes.size === 0) {
    throw new TaxonomyFileError(
      "The file holds no browse nodes. Use Amazon's browse tree report (XML)."
    );
  }
  const categories = [...nodes.values()].map(({ id, name, path }) => ({
    externalId: id,
    // The nearest ancestor the report holds: a report of a subtree starts below the root
    parentId:
      path
        .split(',')
        .map(part => part.trim())
        .filter(part => part !== id)
        .findLast(part => nodes.has(part)) ?? null,
    label: name.slice(0, 200)
  }));
  return { version: null, categories: parentsFirst(categories), duplicates };
};
