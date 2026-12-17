// A stand-in for an OpenAI-compatible model, so that AI suggestions can be tested without one. It
// answers every chat completion with the same value, streamed as the real API streams; asked to
// classify a record, it picks the first category offered, sure of it, and no family; asked to read
// a file, it gives a brand, and asked to tag an image, one tag.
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
  if (text.includes('You tag images')) return '{"tags": ["stub-tag"]}';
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
