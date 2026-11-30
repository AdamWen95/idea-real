import test from "node:test";
import assert from "node:assert/strict";
import { semanticSentences, reconcileCueIds } from "../shared/narration.js";
test("semantic sentences preserve long clauses, decimals and quoted sentence endings", () => {
  const long =
    "这是一句超过三十个字的完整旁白，逗号保留在句子内部，字幕换行不能拆断它的动画锚点。";
  assert.deepEqual(
    semanticSentences(long + "下一句有3.14个测试单位！\n他说：“继续观察。”"),
    [long, "下一句有3.14个测试单位！", "他说：“继续观察。”"],
  );
  assert.deepEqual(semanticSentences("Node.js is useful. Next sentence."), [
    "Node.js is useful.",
    "Next sentence.",
  ]);
});
test("unchanged and explicitly replaced sentences retain IDs while inserts and deletes never rebind later sentences", () => {
  const old = reconcileCueIds([], ["输入信号。", "处理信息。", "显示结果。"]);
  const edited = reconcileCueIds(old, [
    "输入信号。",
    "认真处理已经接收的信息。",
    "显示结果。",
  ]);
  assert.deepEqual(
    edited.map((c) => c.id),
    old.map((c) => c.id),
  );
  const inserted = reconcileCueIds(edited, [
    "开始观察。",
    ...edited.map((c) => c.text),
  ]);
  assert.notEqual(inserted[0].id, old[0].id);
  assert.deepEqual(
    inserted.slice(1).map((c) => c.id),
    old.map((c) => c.id),
  );
  const removed = reconcileCueIds(inserted, [
    inserted[0].text,
    inserted[1].text,
    inserted[3].text,
  ]);
  assert.equal(removed[2].id, old[2].id);
  assert.ok(!removed.some((c) => c.id === old[1].id));
  const repeated = reconcileCueIds([], ["观察。", "观察。"]);
  assert.notEqual(repeated[0].id, repeated[1].id);
});
