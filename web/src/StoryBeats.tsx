import { StoryBeats as BeatsSchema, bindStoryBeats, cameraLabels, storyboardAdvice, type StoryBeatValue } from "../../shared/storyboard.js";
import { splitSpeech } from "../../shared/domain.js";
import "./story-beats.css";

export function StoryBeatsSummary({ beats }: { beats?: StoryBeatValue[] }) {
  if (!beats?.length) return <p className="muted hint">尚未安排画面动作，可在工作台补充。</p>;
  return <div className="story-beats-summary">
    <strong>画面怎样讲解</strong>
    <ol>{beats.map(beat => <li key={beat.id}>
      <span><b>{beat.object}</b> · {beat.action}</span>
      <small>讲到“{beat.narrationAnchor}”时 · {cameraLabels[beat.camera]}{beat.text ? ` · 画面文字：${beat.text}` : ""}</small>
    </li>)}</ol>
  </div>;
}

export function StoryBeatsEditor({ beats, narration, onChange }: {
  beats?: StoryBeatValue[];
  narration: string;
  onChange: (beats: StoryBeatValue[] | undefined) => void;
}) {
  const values = beats ?? [];
  const parsed = values.length ? BeatsSchema.safeParse(values) : undefined;
  const bindings = bindStoryBeats(values, splitSpeech(narration).map((text, i) => ({ id: String(i), text })));
  const positions = values.map(beat => narration.indexOf(beat.narrationAnchor));
  const wrongOrder = bindings.every(b => b.status === "bound") && positions.some((p, i) => i > 0 && p < positions[i - 1]);
  const patch = (index: number, change: Partial<StoryBeatValue>) => onChange(values.map((b, i) => i === index ? { ...b, ...change } : b));
  const move = (index: number, step: number) => {
    const next = [...values];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    onChange(next);
  };
  return <section className="story-beats-editor" aria-label="画面动作计划">
    <h3>画面怎样讲解</h3>
    <p className="muted hint">写清主体怎样变化，以及讲到哪句话时发生。建议每页2至5个动作；修改后需要保存并重新确认分镜。</p>
    {values.map((beat, i) => <div className="story-beat" key={beat.id}>
      <div className="story-beat-heading">
        <strong>动作 {i + 1}</strong>
        <div>
          <button type="button" aria-label={`上移动作 ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
          <button type="button" aria-label={`下移动作 ${i + 1}`} disabled={i === values.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button type="button" aria-label={`删除动作 ${i + 1}`} onClick={() => onChange(values.length === 1 ? undefined : values.filter((_, j) => j !== i))}>删除</button>
        </div>
      </div>
      <label>主体<input value={beat.object} maxLength={60} placeholder="例如：任务本" onChange={e => patch(i, { object: e.target.value })} /></label>
      <label>发生什么变化<textarea aria-label="发生什么变化" rows={2} value={beat.action} maxLength={120} placeholder="例如：笔尖划过任务，在完成框里画勾" onChange={e => patch(i, { action: e.target.value })} /></label>
      <label>对应的旁白短语<input value={beat.narrationAnchor} maxLength={40} placeholder="从一句旁白中选取，仅出现一次" onChange={e => patch(i, { narrationAnchor: e.target.value })} /></label>
      <label>镜头<select aria-label="镜头" value={beat.camera} onChange={e => patch(i, { camera: e.target.value as StoryBeatValue["camera"] })}>
        {Object.entries(cameraLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>画面短文字（可选）<input value={beat.text} maxLength={40} onChange={e => patch(i, { text: e.target.value })} /></label>
      {narration.trim() && beat.narrationAnchor.length >= 2 && bindings[i].status !== "bound" && <p className="warning" role="status">
        {bindings[i].status === "missing" ? "这段短语尚未出现在某一句旁白中，请同步调整。" : "短语重复出现，请选择更明确的一段话。"}
      </p>}
    </div>)}
    <button type="button" disabled={values.length >= 8} onClick={() => onChange([...values, {
      id: `beat-${crypto.randomUUID().slice(0, 8)}`, object: "", action: "", narrationAnchor: "", camera: "fixed", text: "",
    }])}>添加画面动作{values.length ? `（${values.length}/8）` : ""}</button>
    {parsed && !parsed.success && <p className="warning" role="status">请填写每个动作的主体、变化和至少两个字的旁白短语，再保存项目。</p>}
    {wrongOrder && <p className="warning" role="status">动作顺序与旁白不一致，请用上移、下移调整。</p>}
    {values.length > 0 && storyboardAdvice(values).map(advice => <p className="muted hint" key={advice}>{advice}</p>)}
  </section>;
}
