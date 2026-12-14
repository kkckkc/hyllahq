// A stand-in for an OpenAI-compatible model, so that AI suggestions can be tested without one. It
// answers every chat completion with the same value, streamed as the real API streams.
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

createServer((request, response) => {
  if (request.method !== 'POST') return response.end('ok');
  request.resume();
  request.on('end', () => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(chunk({ role: 'assistant', content: '{"value": "Stub value"}' }));
    response.write(chunk({}, 'stop'));
    response.end('data: [DONE]\n\n');
  });
}).listen(port, '127.0.0.1');
