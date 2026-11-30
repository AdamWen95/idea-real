import test from 'node:test';
import assert from 'node:assert/strict';
import { qualityResponse } from '../server/quality/protocol.js';

function response(content: string, responses = false, finished = true) {
  return responses
    ? { status: finished ? 'completed' : 'incomplete', output: [{ type: 'message', status: 'completed', content: [{ type: 'output_text', text: content }] }] }
    : { choices: [{ finish_reason: finished ? 'stop' : 'length', message: { content } }] };
}

for (const responses of [false, true]) {
  test(`${responses ? 'Responses' : 'Chat'} quality accepts one complete JSON code fence without changing findings`, () => {
    const finding = { summary: '检查结果', issues: [{ message: '标题遮挡正文', severity: 'judgment' }] };
    const json = JSON.stringify(finding);
    assert.deepEqual(qualityResponse(response(json, responses), responses), finding);
    assert.deepEqual(qualityResponse(response('  ```json\n' + json + '\n```  ', responses), responses), finding);
    assert.deepEqual(qualityResponse(response('```JSON\r\n' + json + '\r\n```', responses), responses), finding);
    const repair = { source: 'export function render(){ /* ```json is text */ }' };
    assert.deepEqual(qualityResponse(response('```json\n' + JSON.stringify(repair) + '\n```', responses), responses), repair);
  });
}

test('quality envelope handling rejects extra prose, multiple documents, malformed JSON and truncated responses', () => {
  const json = '{"summary":"检查结果","issues":[]}';
  const fence = '```json\n' + json + '\n```';
  for (const content of [
    '说明：\n' + fence, fence + '\n额外说明', fence + '\n' + fence,
    '```javascript\n' + json + '\n```', '```json\n{invalid}\n```',
    '```json\n' + json, json + json,
  ]) assert.throws(() => qualityResponse(response(content), false), /不是有效 JSON/);
  for (const responses of [false, true])
    assert.throws(() => qualityResponse(response(fence, responses, false), responses), /截断|未完成|协议无效/);
});
