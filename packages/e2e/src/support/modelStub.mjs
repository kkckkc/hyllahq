// A stand-in for an OpenAI-compatible model, so that AI suggestions can be tested without one. It
// answers every chat completion with the same value, streamed as the real API streams; asked to
// classify a record, it picks the first category offered, sure of it, and no family; asked to read
// a file, it gives a brand, asked to tag an image, one tag, asked for
// alt text, always the same one, asked to find contradictions, that a brand called
// 'E2E polyester' should be 'E2E cotton', and asked to design a data model, one
// for articles with a title, a colour and a note.
import { createServer } from 'node:http';

const port = Number(process.env.PORT);

const chunk = (delta, finishReason = null) =>
  `data: ${JSON.stringify({
    id: 'stub',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'stub-model',
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  })}\n\n`;

/** The text of a message, whose content is a string or a list of parts. */
const textOf = ({ content }) =>
  Array.isArray(content) ? content.map(part => part.text ?? '').join('\n') : String(content ?? '');

/** The answer to a request: to what it asks for, else a value. */
const answerTo = body => {
  let messages = [];
  try {
    messages = JSON.parse(body).messages ?? [];
  } catch {
    // Not JSON: answer with a value
  }
  const text = messages.map(textOf).join('\n');
  if (text.includes('You read values')) {
    return JSON.stringify({
      values: [{ code: 'brand', value: 'Extracted brand', evidence: 'Stub evidence' }]
    });
  }
  if (text.includes('You design data models')) {
    return JSON.stringify({
      entity_types: [
        { code: 'e2e_article', label: 'E2E article' },
        { code: 'e2e_maker', label: 'E2E maker', reference: true }
      ],
      groups: [{ code: 'e2e_facts', label: 'E2E facts', entity_type: 'e2e_article' }],
      attributes: [
        { code: 'e2e_title', label: 'E2E title', type: 'text', title: true, groups: ['e2e_facts'] },
        { code: 'e2e_colour', label: 'E2E colour', type: 'select', groups: ['e2e_facts'] },
        { code: 'e2e_note', label: 'E2E note', type: 'text', groups: ['e2e_facts'] }
      ],
      columns: [
        { column: 'c1', attribute: null },
        { column: 'c2', attribute: 'e2e_title' },
        { column: 'c3', attribute: 'e2e_colour' },
        { column: 'c4', attribute: 'e2e_note' }
      ],
      main: { entity_type: 'e2e_article', identifier_column: 'c1', identifier_system: 'e2e_erp' }
    });
  }
  if (text.includes('You find contradictions')) {
    const values = text
      .split('\n')
      .filter(line => line.startsWith('{"number"'))
      .map(line => JSON.parse(line));
    const flagged = values.findIndex(value => value.value === 'E2E polyester' && value.own);
    const related = [values[flagged - 1], values[flagged + 1]].find(value =>
      String(value?.value).startsWith('E2E cotton')
    );
    return JSON.stringify({
      contradictions:
        flagged === -1 || !related
          ? []
          : [
              {
                value: values[flagged].number,
                related: related.number,
                reason: 'The name says cotton',
                confidence: 0.95,
                fix: 'E2E cotton'
              }
            ]
    });
  }
  if (text.includes('You tag images')) return '{"tags": ["stub-tag"]}';
  if (text.includes('You write alt text')) return '{"alt": "Stub alt text"}';
  if (text.includes('You rank replacement categories')) {
    const replacement = text
      .split('\n')
      .find(line => /^c\d+\t/.test(line) && line.includes('Leg Protectors'));
    return JSON.stringify({ categories: replacement ? [replacement.split('\t')[0]] : [] });
  }
  if (!text.includes('You classify records')) return '{"value": "Stub value"}';
  const first = text.split('\n').find(line => /^c\d+\t/.test(line));
  return JSON.stringify({
    categories: first
      ? [{ id: first.split('\t')[0], confidence: 0.9, reason: 'The stub always picks it' }]
      : [],
    family: null
  });
};

createServer((request, response) => {
  if (request.method !== 'POST') return response.end('ok');
  let body = '';
  request.setEncoding('utf8');
  request.on('data', part => {
    body += part;
  });
  request.on('end', () => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(chunk({ role: 'assistant', content: answerTo(body) }));
    response.write(chunk({}, 'stop'));
    response.end('data: [DONE]\n\n');
  });
}).listen(port, '127.0.0.1');
