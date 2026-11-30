import test from 'node:test';
import assert from 'node:assert/strict';
import { DirectorService } from '../server/agent/service.js';
import { buildDirectorRequest } from '../server/agent/protocol.js';
import { drawingGuide } from '../shared/drawing-api.js';
import { fixture, brief } from './helpers/director.js';

test('Chat director requests use one leading system message while preserving instructions and tool history', () => {
  const f = fixture();
  try {
    const service = new DirectorService(f.store);
    const run = service.create(f.project.id, {
      requestId: crypto.randomUUID(), revision: f.project.revision,
      brief, budget: { maxCalls: 1 },
    });
    run.phase = 'visuals';
    run.messages = [
      { role: 'system', content: 'Keep the approved storyboard.' },
      { role: 'user', content: 'Create the selected page.' },
      { role: 'system', content: 'Only edit this page.' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_material', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call-1', content: '{"text":"approved facts"}' },
      { role: 'user', content: 'Preserve the narration.' },
    ];
    const before = structuredClone(run.messages);
    const context = { selectedScene: 'fixture-scene' };
    const { body } = buildDirectorRequest(run, 'fixture', context);
    assert.ok('messages' in body);
    const messages = body.messages;
    assert.equal(messages[0].role, 'system');
    assert.equal(messages.filter(m => m.role === 'system').length, 1,
      'Provider template rejects any system message after the initial one.');
    assert.ok(messages[0].content?.startsWith('Keep the approved storyboard.\n\nOnly edit this page.'));
    assert.ok(messages[0].content?.includes(drawingGuide));
    assert.deepEqual(messages.slice(1), [
      before[1], before[3], before[4], before[5],
      { role: 'user', content: JSON.stringify({ current: context }) },
    ]);
    assert.deepEqual(run.messages, before, 'Request adaptation must not rewrite persisted history.');
  } finally { f.clean(); }
});

test('Chat narration constraints are included at the front without changing Responses message ordering', () => {
  const f = fixture();
  try {
    const run = new DirectorService(f.store).create(f.project.id, {
      requestId: crypto.randomUUID(), revision: f.project.revision,
      brief, budget: { maxCalls: 1 },
    });
    run.phase = 'narration';
    run.narrationGuide = { minUnits: 100, maxUnits: 200, totalUnits: 150 } as any;
    const chat = buildDirectorRequest(run, 'fixture', {}).body;
    assert.ok('messages' in chat);
    assert.equal(chat.messages.filter(m => m.role === 'system').length, 1);
    assert.match(chat.messages[0].content ?? '', /至少100、最多200/);
    run.roles.protocol = 'responses';
    const responses = buildDirectorRequest(run, 'fixture', {}).body;
    assert.ok('input' in responses);
    const input = responses.input as { role: string; content: string }[];
    assert.equal(input[0].content, run.messages[0].content);
    assert.equal(input[1].content, run.messages[1].content);
    assert.equal(input[2].role, 'system');
    assert.match(input[2].content, /至少100、最多200/);
  } finally { f.clean(); }
});
